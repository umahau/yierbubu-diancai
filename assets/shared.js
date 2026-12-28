// 后台可编辑内容统一转义后渲染，防止菜品名称等被浏览器当成 HTML 执行。
export const escapeHtml = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);
export const money = cents => (cents / 100).toFixed(2);

export async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options, headers: { 'Content-Type': 'application/json', ...options.headers },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || '操作失败，请稍后重试');
    error.status = response.status;
    throw error;
  }
  return data;
}
