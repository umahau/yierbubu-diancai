import { HttpError, requireValue } from './common.mjs';
import { sha256, hmacSha256Base64Url, timingSafeEqual, bytesToBase64Url, base64UrlToBytes, aesGcmEncrypt, aesGcmDecrypt } from './crypto.mjs';

const cookieName = 'bubu_admin';

export function checkConfiguration(env) {
  requireValue(env.ADMIN_PASSWORD?.length >= 8, '请先配置 ADMIN_PASSWORD（至少8位）', 503);
  requireValue(env.SESSION_SECRET?.length >= 32, 'SESSION_SECRET 至少需要32位，留空时由系统自动生成', 503);
}

export async function checkPassword(password, env) {
  checkConfiguration(env);
  requireValue(typeof password === 'string' && timingSafeEqual(await sha256(password), await sha256(env.ADMIN_PASSWORD)), '登录密码错误', 401);
}

export async function sessionCookie(request, env, logout = false) {
  const expires = Date.now() + 8 * 60 * 60 * 1000;
  const nonce = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  const payload = bytesToBase64Url(new TextEncoder().encode(JSON.stringify({ expires, nonce })));
  const value = logout ? '' : `${payload}.${await hmacSha256Base64Url(payload, env.SESSION_SECRET)}`;
  // worker.dev 和自定义域名使用 HTTPS，本地 HTTP 预览也可以登录。
  const secure = new URL(env.APP_ORIGIN || request.url).protocol === 'https:' ? '; Secure' : '';
  return `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${logout ? 0 : 28800}${secure}`;
}

export async function requireAdmin(request, env) {
  checkConfiguration(env);
  const value = request.headers.get('cookie')?.split(';').map(item => item.trim()).find(item => item.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  if (!value) throw new HttpError(401, '请先登录后台');
  const [payload, signed] = value.split('.');
  requireValue(payload && signed && timingSafeEqual(signed, await hmacSha256Base64Url(payload, env.SESSION_SECRET)), '登录已失效，请重新登录', 401);
  let session;
  try { session = JSON.parse(new TextDecoder().decode(base64UrlToBytes(payload))); }
  catch { throw new HttpError(401, '登录已失效，请重新登录'); }
  requireValue(session.expires > Date.now(), '登录已过期，请重新登录', 401);
}

// Worker 直接接收站点请求，默认使用当前 URL 的源；也可绑定固定的公开源。
export function requireSameOrigin(request, env) {
  if (['GET', 'HEAD'].includes(request.method)) return;
  const expected = env.APP_ORIGIN || new URL(request.url).origin;
  if (env.APP_ORIGIN) {
    let configured;
    try { configured = new URL(expected); } catch { throw new HttpError(503, '站点公开来源 APP_ORIGIN 配置无效'); }
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(configured.hostname);
    requireValue(configured.origin === expected && (configured.protocol === 'https:' || (configured.protocol === 'http:' && loopback)),
      '站点公开来源 APP_ORIGIN 配置无效', 503);
  }
  const origin = request.headers.get('origin');
  requireValue(!origin || origin === expected, '不允许跨站提交', 403);
  requireValue(request.headers.get('content-type')?.startsWith('application/json'), '请使用 JSON 提交', 415);
}

// 渠道密钥以 AES-GCM 加密后写入数据库，公开接口只返回是否已配置。
export async function encryptConfig(config, env) {
  checkConfiguration(env);
  return aesGcmEncrypt(JSON.stringify(config), env.SESSION_SECRET);
}

export async function decryptConfig(value, env) {
  return JSON.parse(await aesGcmDecrypt(value, env.SESSION_SECRET));
}
