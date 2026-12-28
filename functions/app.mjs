import { HttpError, requireValue } from './common.mjs';
import { sha256Hex } from './crypto.mjs';
import { checkConfiguration, checkPassword, requireAdmin, requireSameOrigin, sessionCookie } from './auth.mjs';
import { seedCatalog } from './menu-seed.mjs';
import { validateCatalog, priceOrder } from './catalog.mjs';
import { readVersion, saveVersion, readOrder, createOrder, listOrders, deliveryStates, consumeLoginAttempt, readOrCreateSessionSecret } from './repository.mjs';
import { initialSettings, providerDefinitions, effectiveChannels, publicChannels, validateSettings, sendNotifications } from './notifications/index.mjs';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fingerprint = body => sha256Hex(JSON.stringify({
  items: body.items, menuRevision: body.menuRevision, customer: body.customer, note: body.note
}));

async function parseBody(request) {
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, '提交内容必须是对象');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 256000) { await reader.cancel(); throw new HttpError(413, '提交内容过大'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch (error) { if (error.status) throw error; throw new HttpError(400, '提交内容不是有效的 JSON'); }
  requireValue(value && typeof value === 'object' && !Array.isArray(value), '提交内容必须是对象');
  return value;
}

const reply = (data, status = 200, headers = {}) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }
});

const automaticSecrets = new WeakMap();

// 未手动配置会话密钥时，每个 Worker 实例只读取一次 D1 中持久化的自动生成值。
async function resolveSessionSecret(db, env) {
  if (env.SESSION_SECRET) return env;
  if (!automaticSecrets.has(db)) {
    const pending = readOrCreateSessionSecret(db);
    automaticSecrets.set(db, pending);
    pending.catch(() => automaticSecrets.delete(db));
  }
  return { ...env, SESSION_SECRET: await automaticSecrets.get(db) };
}

// Worker 将同源的 /api 请求交给这里，D1 约束负责协调不同请求的写入。
export async function handleApi(request, env, fetchImpl = fetch) {
  const db = env.DB;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, '');
  const route = `${request.method} ${path}`;
  try {
    env = await resolveSessionSecret(db, env);
    requireSameOrigin(request, env);
    if (path.startsWith('/api/admin/') && route !== 'POST /api/admin/login') await requireAdmin(request, env);
    const catalog = () => readVersion(db, 'catalog_versions', seedCatalog);
    const settings = () => readVersion(db, 'settings_versions', initialSettings);
    if (route === 'POST /api/admin/login') {
      checkConfiguration(env);
      // Cloudflare 提供访问者 IP，D1 在一条语句中完成限流计数。
      const clientIp = request.headers.get('CF-Connecting-IP') || 'local';
      const attemptId = await sha256Hex(clientIp);
      requireValue(await consumeLoginAttempt(db, attemptId, Math.floor(Date.now() / 60000)), '尝试次数过多，请一分钟后重试', 429);
      await checkPassword((await parseBody(request)).password, env);
      return reply({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(request, env) });
    }
    if (route === 'GET /api/admin/session') return reply({ ok: true });
    if (route === 'POST /api/admin/logout') return reply({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(request, env, true) });
    if (route === 'GET /api/menu') {
      const data = await catalog();
      return reply({ ...data, dishes: data.dishes.filter(dish => dish.enabled) });
    }
    if (route === 'GET /api/admin/menu') return reply(await catalog());
    if (route === 'PUT /api/admin/menu') {
      const data = validateCatalog(await parseBody(request));
      requireValue(data.revision === (await catalog()).revision, '菜单已经更新，请刷新后再编辑', 409);
      return reply(await saveVersion(db, 'catalog_versions', data, '菜单已经更新，请刷新后再编辑'));
    }
    if (route === 'GET /api/admin/notifications') {
      const data = await settings();
      return reply({ revision: data.revision, channels: await publicChannels(await effectiveChannels(data, env), env), providers: providerDefinitions() });
    }
    if (route === 'PUT /api/admin/notifications') {
      const current = await settings();
      const data = await validateSettings(await parseBody(request), await effectiveChannels(current, env), env);
      requireValue(data.revision === current.revision, '推送配置已经更新，请刷新后再编辑', 409);
      const saved = await saveVersion(db, 'settings_versions', data, '推送配置已经更新，请刷新后再编辑');
      return reply({ revision: saved.revision, channels: await publicChannels(saved.channels, env), providers: providerDefinitions() });
    }
    if (route === 'POST /api/admin/notifications/test') {
      const body = await parseBody(request);
      const currentSettings = await settings();
      const channels = await effectiveChannels(currentSettings, env);
      let channel;
      if (body.channel && typeof body.channel === 'object') {
        // 草稿测试复用保存时的校验与加密逻辑，但不把测试配置写入 D1。
        const validated = await validateSettings({ revision: currentSettings.revision, channels: [body.channel] }, channels, env);
        channel = validated.channels[0];
        requireValue(channel.enabled, '请先启用该渠道');
      } else {
        channel = channels.find(channel => channel.id === body.channelId && channel.enabled);
        requireValue(channel, '请先保存并启用该渠道');
      }
      // 测试标题与真实订单区分，复用同一套图文发送及失败记录流程。
      const order = { id: crypto.randomUUID(), createdAt: Date.now(), isTest: true, customer: '后台推送测试', note: '这是一条测试消息，无需准备菜品',
        items: [{ name: '推送连接测试', qty: 1, priceCents: 0 }], count: 1, totalCents: 0, targets: [{ id: channel.id, type: channel.type, name: channel.name }] };
      const notifications = await sendNotifications(db, order, [channel], env, fetchImpl);
      return reply({ notifications });
    }
    if (route === 'POST /api/orders') {
      const body = await parseBody(request);
      requireValue(typeof body.id === 'string' && uuidPattern.test(body.id), '订单编号无效');
      const existing = await readOrder(db, body.id);
      const bodyFingerprint = await fingerprint(body);
      if (existing) {
        requireValue(existing.fingerprint === bodyFingerprint, '订单编号已用于其他订单', 409);
        return reply({ order: publicOrder(existing), notifications: publicDeliveries(await deliveryStates(db, existing)) });
      }
      const priced = priceOrder(body, await catalog());
      const channels = (await effectiveChannels(await settings(), env)).filter(channel => channel.enabled);
      const order = { ...priced, id: body.id, createdAt: Date.now(), fingerprint: bodyFingerprint,
        targets: channels.map(({ id, type, name }) => ({ id, type, name })) };
      if (!(await createOrder(db, order))) {
        const saved = await readOrder(db, body.id);
        requireValue(saved && saved.fingerprint === bodyFingerprint, '订单编号已用于其他订单', 409);
        return reply({ order: publicOrder(saved), notifications: publicDeliveries(await deliveryStates(db, saved)) });
      }
      // 先落盘，再等待推送完成；服务器异常时顾客可以用相同编号重试取得已保存订单。
      let notifications;
      try { notifications = await sendNotifications(db, order, channels, env, fetchImpl); }
      catch { notifications = order.targets.map(target => ({ ...target, status: 'pending' })); }
      return reply({ order: publicOrder(order), notifications: publicDeliveries(notifications) }, 201);
    }
    if (route === 'GET /api/admin/orders') {
      const requestedPage = Number(url.searchParams.get('page'));
      const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
      const { total, orders } = await listOrders(db, page);
      return reply({ total, page, orders: await Promise.all(orders.map(async order => ({
        ...publicOrder(order), notifications: await deliveryStates(db, order)
      }))) });
    }
    if (route === 'POST /api/admin/orders/retry') {
      const { id } = await parseBody(request);
      requireValue(typeof id === 'string' && uuidPattern.test(id), '订单编号无效');
      const order = await readOrder(db, id);
      requireValue(order, '订单不存在', 404);
      const notifications = await sendNotifications(db, order, await effectiveChannels(await settings(), env), env, fetchImpl);
      return reply({ notifications });
    }
    throw new HttpError(404, '接口不存在');
  } catch (error) {
    if (!error.status || error.status >= 500) console.error('接口处理失败：', error.cause?.name || error.name);
    return reply({ error: error.status ? error.message : '服务暂时不可用，请稍后重试' }, error.status || 500);
  }
}

function publicOrder({ fingerprint, targets, ...order }) { return order; }
function publicDeliveries(states) { return states.map(({ status }) => ({ status })); }
