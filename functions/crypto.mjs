// Web Crypto 替代 node:crypto；Edge Function 与本地 Node 测试共用同一实现。
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const byteLength = value => encoder.encode(value).length;

export const bytesToHex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');

export function bytesToBase64Url(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(value) {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}

export const sha256 = async value => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
export const sha256Hex = async value => bytesToHex(await sha256(value));

export async function hmacSha256Base64Url(value, secret) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return bytesToBase64Url(await crypto.subtle.sign('HMAC', key, encoder.encode(value)));
}

// 摘要或签名均为定长输出，逐字节异或比较避免 early-return 泄露匹配长度。
export function timingSafeEqual(a, b) {
  const left = typeof a === 'string' ? encoder.encode(a) : new Uint8Array(a);
  const right = typeof b === 'string' ? encoder.encode(b) : new Uint8Array(b);
  let diff = left.length ^ right.length;
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return diff === 0;
}

// 与原版一致：AES 密钥为 SHA-256(SESSION_SECRET)，固定 32 字节。
const aesKey = async secret => crypto.subtle.importKey('raw', await sha256(secret), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);

// 与原版一致的 iv.tag.content base64url 格式；Web Crypto 的密文尾部自带 16 字节 tag。
export async function aesGcmEncrypt(plainText, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, tagLength: 128 }, await aesKey(secret), encoder.encode(plainText)));
  return [iv, sealed.slice(-16), sealed.slice(0, -16)].map(bytesToBase64Url).join('.');
}

export async function aesGcmDecrypt(value, secret) {
  const [iv, tag, content] = value.split('.').map(base64UrlToBytes);
  const sealed = new Uint8Array(content.length + tag.length);
  sealed.set(content);
  sealed.set(tag, content.length);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, tagLength: 128 }, await aesKey(secret), sealed);
  return decoder.decode(plain);
}