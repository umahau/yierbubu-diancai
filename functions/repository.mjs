import { HttpError } from './common.mjs';
import { bytesToHex } from './crypto.mjs';

const pageSize = 20;

// 使用 D1 绑定执行查询，保留统一的业务错误提示。
async function query(operation) {
  try { return await operation(); }
  catch (cause) {
    const error = new HttpError(503, '服务暂时不可用，请稍后重试');
    error.cause = cause;
    throw error;
  }
}

// 表名由业务路由固定传入，记录内容和查询值通过 D1 参数绑定。
export async function readVersion(db, table, initial) {
  const data = await query(() => db.prepare(`SELECT data FROM ${table} ORDER BY revision DESC LIMIT 1`).first('data'));
  return data === null ? structuredClone(initial) : JSON.parse(data);
}

export async function saveVersion(db, table, value, conflictMessage) {
  const next = { ...value, revision: value.revision + 1 };
  const { meta } = await query(() => db.prepare(`INSERT INTO ${table} (revision, data) VALUES (?, ?) ON CONFLICT(revision) DO NOTHING`)
    .bind(next.revision, JSON.stringify(next)).run());
  if (!meta.changes) throw new HttpError(409, conflictMessage);
  return next;
}

export async function readOrder(db, id) {
  const data = await query(() => db.prepare('SELECT data FROM orders WHERE id = ?').bind(id).first('data'));
  return data === null ? null : JSON.parse(data);
}

// 订单编号唯一，只有写入订单的请求会进入首次通知流程。
export async function createOrder(db, order) {
  const { meta } = await query(() => db.prepare('INSERT INTO orders (id, created_at, data) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING')
    .bind(order.id, order.createdAt, JSON.stringify(order)).run());
  return meta.changes === 1;
}

export async function listOrders(db, page) {
  const offset = Math.min((page - 1) * pageSize, Number.MAX_SAFE_INTEGER);
  const [count, rows] = await query(() => db.batch([
    db.prepare('SELECT COUNT(*) AS total FROM orders'),
    db.prepare('SELECT data FROM orders ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?').bind(pageSize, offset)
  ]));
  return { total: count.results[0].total, orders: rows.results.map(row => JSON.parse(row.data)) };
}

// 一次查出订单各渠道的最新尝试，保留尚未开始推送的渠道。
export async function deliveryStates(db, order) {
  if (!order.targets.length) return [];
  const { results } = await query(() => db.prepare(`
    SELECT channel_id, data FROM deliveries
    WHERE order_id = ? AND (channel_id, attempt) IN (
      SELECT channel_id, MAX(attempt) FROM deliveries WHERE order_id = ? GROUP BY channel_id
    )
  `).bind(order.id, order.id).all());
  const states = new Map(results.map(row => [row.channel_id, JSON.parse(row.data)]));
  return order.targets.map(target => ({ ...target, ...(states.get(target.id) || { status: 'pending', attempt: 0 }) }));
}

export async function claimDelivery(db, orderId, channelId, delivery) {
  const { meta } = await query(() => db.prepare(`
    INSERT INTO deliveries (order_id, channel_id, attempt, data) VALUES (?, ?, ?, ?)
    ON CONFLICT(order_id, channel_id, attempt) DO NOTHING
  `).bind(orderId, channelId, delivery.attempt, JSON.stringify(delivery)).run());
  return meta.changes === 1;
}

export async function updateDelivery(db, orderId, channelId, delivery) {
  await query(() => db.prepare('UPDATE deliveries SET data = ? WHERE order_id = ? AND channel_id = ? AND attempt = ?')
    .bind(JSON.stringify(delivery), orderId, channelId, delivery.attempt).run());
}

// 每个来源保留一行，跨分钟重置；同一分钟达到上限后拒绝继续计数。
export async function consumeLoginAttempt(db, id, minute) {
  const { meta } = await query(() => db.prepare(`
    INSERT INTO login_attempts (id, minute, count) VALUES (?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET
      minute = excluded.minute,
      count = CASE WHEN login_attempts.minute = excluded.minute THEN login_attempts.count + 1 ELSE 1 END
    WHERE login_attempts.minute < excluded.minute
      OR (login_attempts.minute = excluded.minute AND login_attempts.count < 10)
  `).bind(id, minute).run());
  return meta.changes === 1;
}

// 首次运行时生成会话密钥，D1 主键保证并发请求最终读写同一个值。
export async function readOrCreateSessionSecret(db) {
  return query(async () => {
    const name = 'session_secret';
    const findSecret = () => db.prepare('SELECT value FROM runtime_secrets WHERE name = ?').bind(name).first('value');
    const existing = await findSecret();
    if (existing) return existing;
    const generated = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    await db.prepare('INSERT INTO runtime_secrets (name, value) VALUES (?, ?) ON CONFLICT(name) DO NOTHING')
      .bind(name, generated).run();
    const saved = await findSecret();
    if (!saved) throw new Error('自动生成的会话密钥未能保存');
    return saved;
  });
}
