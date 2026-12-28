import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { handleApi } from '../functions/app.mjs';
import { seedCatalog } from '../functions/menu-seed.mjs';
import { orderMarkdownParts, defaultThemeImageUrl } from '../functions/notifications/wecom.mjs';
import { providers } from '../functions/notifications/index.mjs';
import { encryptConfig } from '../functions/auth.mjs';
import { sha256Hex, byteLength } from '../functions/crypto.mjs';
import { createSqliteD1 } from './sqlite-d1.mjs';

const env = { ADMIN_PASSWORD: 'test-admin-password', SESSION_SECRET: 'test-session-secret-at-least-32-characters' };
const migrations = await Promise.all(['0001_init.sql', '0002_runtime_secrets.sql']
  .map(file => readFile(new URL(`../migrations/${file}`, import.meta.url), 'utf8')));

// 用相同迁移和 SQLite 的 D1 SQL 检查业务约束，不连接真实机器人。
async function fixture(fetchImpl = async () => Response.json({ errcode: 0 }), options = {}) {
  const requestEnv = { ...env, APP_ORIGIN: options.origin || 'https://restaurant.test', ...options.env };
  const db = createSqliteD1();
  for (const migration of migrations) db.exec(migration);
  let cookie = '';
  async function call(route, body, headers = {}) {
    const [method, path] = route.split(' ');
    const origin = options.urlOrigin || requestEnv.APP_ORIGIN;
    const request = new Request(`${origin}${path}`, { method,
      headers: { 'Content-Type': 'application/json', cookie, ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const response = await handleApi(request, { ...requestEnv, DB: db }, fetchImpl);
    if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
    return { status: response.status, data: await response.json(), response };
  }
  const login = () => call('POST /api/admin/login', { password: env.ADMIN_PASSWORD });
  const order = overrides => ({ id: crypto.randomUUID(), menuRevision: 0, items: [{ id: 1, qty: 2 }], customer: '一二', note: '少辣', ...overrides });
  const channel = (id = 'kitchen') => ({ id, name: '厨房接单群', type: 'wecom-webhook', enabled: true,
    config: { webhook: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=test-key', sendImage: false } });
  return { call, login, order, channel, db, close: () => db.close() };
}

test('后台登录、同源限制、会话退出与密码错误', async () => {
  const app = await fixture();
  try {
    assert.equal((await app.call('GET /api/admin/menu')).status, 401);
    assert.equal((await app.call('POST /api/admin/login', { password: 'wrong' })).status, 401);
    const login = await app.login(); assert.equal(login.status, 200);
    assert.match(login.response.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    assert.match(login.response.headers.get('set-cookie'), /Secure/);
    assert.equal((await app.call('GET /api/admin/menu')).status, 200);
    assert.equal((await app.call('PUT /api/admin/menu', seedCatalog, { origin: 'https://attacker.test' })).status, 403);
    await app.call('POST /api/admin/logout', {});
    assert.equal((await app.call('GET /api/admin/menu')).status, 401);
  } finally { await app.close(); }
});

test('密码最少8位，未配置会话密钥时自动生成并在后续请求中复用', async () => {
  const testPassword = ['test', 'admin', '123456'].join('-');
  const app = await fixture(undefined, { env: { ADMIN_PASSWORD: testPassword, SESSION_SECRET: '' } });
  try {
    const login = await app.call('POST /api/admin/login', { password: testPassword });
    assert.equal(login.status, 200);
    const saved = await app.db.prepare("SELECT value FROM runtime_secrets WHERE name = 'session_secret'").first('value');
    assert.match(saved, /^[0-9a-f]{64}$/);
    assert.equal((await app.call('PUT /api/admin/notifications', { revision: 0, channels: [app.channel()] })).status, 200);
    assert.equal((await app.call('GET /api/admin/notifications')).status, 200);
    assert.equal(await app.db.prepare("SELECT value FROM runtime_secrets WHERE name = 'session_secret'").first('value'), saved);
  } finally { await app.close(); }

  const shortPassword = await fixture(undefined, { env: { ADMIN_PASSWORD: '1234567', SESSION_SECRET: '' } });
  try {
    assert.equal((await shortPassword.call('POST /api/admin/login', { password: '1234567' })).status, 503);
  } finally { await shortPassword.close(); }
});

test('Worker 用公开网站地址签发会话并拒绝未配置的内部来源', async () => {
  const origin = 'https://public.restaurant.test';
  const app = await fixture(undefined, { origin, urlOrigin: 'http://functions.internal' });
  try {
    const login = await app.call('POST /api/admin/login', { password: env.ADMIN_PASSWORD }, { origin });
    assert.equal(login.status, 200);
    assert.match(login.response.headers.get('set-cookie'), /Secure/);
    assert.equal((await app.call('GET /api/admin/menu')).status, 200);
    assert.equal((await app.call('PUT /api/admin/menu', seedCatalog, { origin: 'https://attacker.test' })).status, 403);
    assert.equal((await app.call('PUT /api/admin/menu', seedCatalog, { origin: 'http://functions.internal' })).status, 403);
    assert.equal((await app.call('POST /api/orders', app.order(), { origin })).status, 201);
  } finally { await app.close(); }
});

test('D1 版本唯一约束并发保护菜单修改', async () => {
  const app = await fixture();
  try {
    await app.login();
    const catalog = structuredClone(seedCatalog);
    catalog.groups.push('今日推荐'); catalog.dishes[0].cat = '今日推荐'; catalog.dishes[0].priceCents = 3850;
    catalog.dishes[1].enabled = false;
    const results = await Promise.all([app.call('PUT /api/admin/menu', catalog), app.call('PUT /api/admin/menu', catalog)]);
    assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
    const menu = (await app.call('GET /api/menu')).data;
    assert.equal(menu.revision, 1); assert.equal(menu.dishes[0].priceCents, 3850);
    assert.ok(menu.groups.includes('今日推荐')); assert.ok(!menu.dishes.some(dish => dish.id === 2));
    const bad = structuredClone(menu); bad.dishes[0].priceCents = -1;
    assert.equal((await app.call('PUT /api/admin/menu', bad)).status, 400);
  } finally { await app.close(); }
});

test('服务端计价、旧版本拒绝、重复菜品及无效数量拒绝', async () => {
  const app = await fixture();
  try {
    const result = await app.call('POST /api/orders', app.order({ totalCents: 1 }));
    assert.equal(result.status, 201); assert.equal(result.data.order.totalCents, 7600);
    assert.equal((await app.call('POST /api/orders', app.order({ menuRevision: 999 }))).status, 409);
    assert.equal((await app.call('POST /api/orders', app.order({ items: [{ id: 1, qty: 0 }] }))).status, 400);
    assert.equal((await app.call('POST /api/orders', app.order({ items: [{ id: 1, qty: 1 }, { id: 1, qty: 2 }] }))).status, 400);
  } finally { await app.close(); }
});

test('订单先保存，推送失败仍成功，重试只发送失败渠道', async () => {
  let sends = 0, fail = true; const sentMessages = [];
  const app = await fixture(async (url, options) => {
    assert.equal(await app.db.prepare('SELECT COUNT(*) AS total FROM orders').first('total'), 1);
    sends++; sentMessages.push(JSON.parse(options.body));
    return Response.json({ errcode: fail && url.includes('test-key') ? 93000 : 0 });
  });
  try {
    await app.login();
    const first = app.channel('first'), second = app.channel('second'); second.config.webhook = second.config.webhook.replace('test-key', 'other-key');
    assert.equal((await app.call('PUT /api/admin/notifications', { revision: 0, channels: [first, second] })).status, 200);
    const body = app.order(); const placed = await app.call('POST /api/orders', body);
    assert.equal(placed.status, 201); assert.deepEqual(placed.data.notifications.map(state => state.status).sort(), ['failed', 'sent']);
    assert.equal(sentMessages[0].msgtype, 'markdown_v2');
    assert.match(sentMessages[0].markdown_v2.content, /红烧肉 × 2/); assert.match(sentMessages[0].markdown_v2.content, /少辣/);
    fail = false;
    const retried = await app.call('POST /api/admin/orders/retry', { id: body.id });
    assert.equal(sends, 3); assert.ok(retried.data.notifications.every(state => state.status === 'sent'));
    await app.call('POST /api/admin/orders/retry', { id: body.id }); assert.equal(sends, 3);
  } finally { await app.close(); }
});

test('订单去重并发保护，已保存的订单快照不随菜单更新变化', async () => {
  let sends = 0; const app = await fixture(async () => { sends++; return Response.json({ errcode: 0 }); });
  try {
    await app.login(); await app.call('PUT /api/admin/notifications', { revision: 0, channels: [app.channel()] });
    const body = app.order(); const results = await Promise.all([app.call('POST /api/orders', body), app.call('POST /api/orders', body)]);
    assert.ok(results.every(result => [200, 201].includes(result.status))); assert.equal(sends, 1);
    const catalog = structuredClone(seedCatalog); catalog.dishes[0].priceCents = 1;
    await app.call('PUT /api/admin/menu', catalog);
    assert.equal((await app.call('POST /api/orders', body)).data.order.totalCents, 7600);
    assert.equal((await app.call('POST /api/orders', { ...body, note: '另一笔订单' })).status, 409);
  } finally { await app.close(); }
});

test('推送配置在 D1 中加密，登录每分钟限流', async () => {
  const app = await fixture();
  try {
    await app.login();
    const saved = await app.call('PUT /api/admin/notifications', { revision: 0, channels: [app.channel()] });
    assert.equal(saved.data.channels[0].config.webhook, ''); assert.equal(saved.data.channels[0].config.webhookConfigured, true);
    const stored = await app.db.prepare('SELECT data FROM settings_versions').first('data');
    assert.ok(!stored.includes('test-key'));
    assert.equal((await app.call('PUT /api/admin/notifications', { revision: 1, channels: saved.data.channels })).status, 200);
    const invalid = app.channel(); invalid.config.webhook = 'http://127.0.0.1/private';
    assert.equal((await app.call('PUT /api/admin/notifications', { revision: 2, channels: [invalid] })).status, 400);
  } finally { await app.close(); }

  const limited = await fixture();
  try {
    for (let index = 0; index < 10; index++) assert.equal((await limited.call('POST /api/admin/login', { password: 'wrong' })).status, 401);
    assert.equal((await limited.call('POST /api/admin/login', { password: 'wrong' })).status, 429);
  } finally { await limited.close(); }
});

test('后台可直接发送未保存的推送渠道测试消息', async () => {
  let sends = 0, content = '';
  const app = await fixture(async (url, options) => {
    sends++; content = JSON.parse(options.body).markdown_v2.content;
    return Response.json({ errcode: 0 });
  });
  try {
    await app.login();
    const result = await app.call('POST /api/admin/notifications/test', { channel: app.channel('draft-channel') });
    assert.equal(result.status, 200);
    assert.equal(result.data.notifications[0].status, 'sent');
    assert.equal(sends, 1);
    assert.match(content, /推送连接测试/);
    assert.equal(await app.db.prepare('SELECT COUNT(*) AS total FROM settings_versions').first('total'), 0);

    const saved = await app.call('PUT /api/admin/notifications', { revision: 0, channels: [app.channel('saved-channel')] });
    const edited = { ...saved.data.channels[0], name: '修改后未保存的群名' };
    assert.equal((await app.call('POST /api/admin/notifications/test', { channel: edited })).status, 200);
    assert.equal(sends, 2);
  } finally { await app.close(); }
});

test('中文长订单图片只出现一次且保留完整分段', () => {
  const order = { id: crypto.randomUUID(), createdAt: 0, customer: '<@all>**一二**\n# 标题', note: '<@user>'.repeat(20),
    items: Array.from({ length: 100 }, (_, index) => ({ name: `菜${index}布布🐻${'美'.repeat(30)}`, qty: 99, priceCents: 1000000 })), count: 9900, totalCents: 9900000000 };
  const parts = orderMarkdownParts(order, defaultThemeImageUrl);
  assert.ok(parts.length > 1);
  assert.ok(parts.every(part => byteLength(part) <= 4096 && !part.includes('\uFFFD')));
  assert.ok(!parts.join('').includes('<@'));
  assert.equal(parts.filter(part => part.includes(`![一二和布布](${defaultThemeImageUrl})`)).length, 1);
});

test('推送渠道可扩展，D1 正确记录管理员重试进度', async () => {
  let called = false;
  providers.set('test-provider', { type: 'test-provider', label: '测试扩展渠道', fields: [], description: '仅用于扩展契约验证',
    validate: () => ({}), send: async ({ order, progress }) => { assert.equal(order.items[0].name, '红烧肉'); await progress(1); called = true; } });
  const app = await fixture();
  try {
    await app.login();
    const definitions = (await app.call('GET /api/admin/notifications')).data.providers;
    assert.ok(definitions.some(provider => provider.type === 'test-provider'));
    await app.call('PUT /api/admin/notifications', { revision: 0, channels: [{ id: 'extension', name: '扩展渠道', type: 'test-provider', enabled: true, config: {} }] });
    const body = app.order();
    assert.equal((await app.call('POST /api/orders', body)).data.notifications[0].status, 'sent');
    const state = await app.db.prepare('SELECT data FROM deliveries WHERE order_id = ?').bind(body.id).first('data');
    assert.equal(JSON.parse(state).sentParts, 1);
    assert.ok(called);
  } finally { providers.delete('test-provider'); await app.close(); }
});
