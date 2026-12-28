export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// 只检查实际业务边界，统一向页面返回可读的中文错误。
export function requireValue(condition, message, status = 400) {
  if (!condition) throw new HttpError(status, message);
}

export function textValue(value, label, max, required = false) {
  requireValue(typeof value === 'string', `${label}必须是文本`);
  const text = value.trim();
  requireValue(text.length <= max && (!required || text.length > 0), `${label}${required ? '不能为空，且' : ''}不能超过${max}个字符`);
  return text;
}

export const money = cents => (cents / 100).toFixed(2);