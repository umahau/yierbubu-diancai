import { requireValue, textValue, money } from '../common.mjs';
import { byteLength } from '../crypto.mjs';

// 首页欢迎图的原始公开素材；企业微信可直接读取，无需站点访问令牌或后台登录。
export const defaultThemeImageUrl = 'https://a-ho-img.dtstatic.com/uploads/blog/202408/13/DWSobZmNhd6pdmL.gif';

// 将尖括号作为普通文字展示，避免顾客输入变成扩展标记。
const plain = text => text.replaceAll('<', '＜').replaceAll('>', '＞');

// 顾客和菜单内容按普通文字展示，避免输入变成标题、链接、群提醒或额外的清单行。
const markdownText = text => plain(text).replace(/[\\`*_\[\]()#!|]/g, character => String.fromCharCode(character.charCodeAt(0) + 0xFEE0))
  .replace(/[\r\n\t]+/g, ' ');

const orderTime = order => new Date(order.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false });

export function orderMarkdownParts(order, imageUrl = '') {
  const summary = [
    `# 🐻 一二布布小饭馆 · ${order.isTest ? '推送测试' : '新订单'}`,
    `> **顾客 / 桌号：** ${markdownText(order.customer || '未填写')}`,
    `> **下单时间：** ${orderTime(order)}`,
    `> **订单编号：** ${order.id}`, '',
    `**🍽️ 共 ${order.count} 份 · 合计 ¥${money(order.totalCents)}**`,
    `**📝 口味备注：** ${markdownText(order.note || '无特殊要求')}`,
    ...(order.isTest ? ['**这是一条测试消息，无需准备菜品。**'] : [])
  ].join('\n');
  const header = `${summary}\n\n### 🥢 菜品清单`;
  const rows = order.items.map((item, index) =>
    `**${String(index + 1).padStart(2, '0')}. ${markdownText(item.name)} × ${item.qty}**\n` +
    `> 单价 ¥${money(item.priceCents)} · 小计 ¥${money(item.priceCents * item.qty)}`);
  const parts = [];
  // 图片仅嵌入首段，正文直接显示在群聊里，无需跳转网页查看订单。
  let content = imageUrl ? `${summary}\n\n![一二和布布](${imageUrl})\n\n### 🥢 菜品清单` : header;
  // 给分段标识预留字节，每段重复订单摘要；一条菜品的格式始终完整。
  for (const row of rows) {
    if (byteLength(`${content}\n\n${row}`) > 3800) { parts.push(content); content = header; }
    content += `\n\n${row}`;
  }
  parts.push(content);
  return parts.map((part, index) => parts.length > 1 ? `${part}\n\n> 菜品清单 ${index + 1} / ${parts.length}` : part);
}

export const wecom = {
  type: 'wecom-webhook', label: '企业微信群机器人',
  // 消息格式升级后，旧版未完成的分段从头发送，避免新旧分段位置不同造成漏单。
  formatVersion: 3,
  description: '图片和订单详情在同一条消息中直接显示，无需点进网页；需企业微信 4.1.36+（安卓 4.1.38+），不支持@所有人。每个机器人最多20条消息/分钟。',
  fields: [
    { key: 'webhook', label: 'Webhook 地址', kind: 'secret', required: true, placeholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…' },
    { key: 'sendImage', label: '在订单消息内显示一二布布图片', kind: 'boolean', default: true },
    { key: 'imageUrl', label: '图片公开链接（HTTPS，留空使用首页欢迎图）', kind: 'text', default: defaultThemeImageUrl, placeholder: defaultThemeImageUrl }
  ],
  validate(config) {
    const webhook = textValue(config.webhook, 'Webhook 地址', 500, true);
    let url;
    try { url = new URL(webhook); } catch { requireValue(false, 'Webhook 地址格式错误'); }
    requireValue(url.protocol === 'https:' && url.hostname === 'qyapi.weixin.qq.com' && !url.port &&
      !url.username && !url.password && url.pathname === '/cgi-bin/webhook/send' &&
      url.searchParams.get('key') && [...url.searchParams.keys()].every(key => key === 'key') && !url.hash,
      '请使用企业微信官方群机器人 Webhook 地址');
    const sendImage = config.sendImage ?? true;
    requireValue(typeof sendImage === 'boolean', '图片推送设置无效');
    let imageUrl = textValue(config.imageUrl ?? '', '图片公开链接', 1000) || defaultThemeImageUrl;
    let image;
    try { image = new URL(imageUrl); } catch { requireValue(false, '图片公开链接格式错误'); }
    requireValue(image.protocol === 'https:' && !image.username && !image.password && !image.hash, '图片请使用无需登录的 HTTPS 公开链接');
    // 链接中的括号不能闭合图片的 Markdown 标记，图片内容不由云函数下载。
    imageUrl = image.href.replaceAll('(', '%28').replaceAll(')', '%29');
    requireValue(byteLength(imageUrl) <= 1000, '图片公开链接过长，请使用不超过1000字节的链接');
    return { webhook: url.toString(), sendImage, imageUrl };
  },
  async send({ order, config, fetchImpl, delivery, progress }) {
    // 旧配置里的提醒字段不再参与发送；新版协议不支持群提醒和字体颜色。
    const imageUrl = (config.sendImage ?? true) ? config.imageUrl || defaultThemeImageUrl : '';
    const messages = orderMarkdownParts(order, imageUrl).map(content => ({ msgtype: 'markdown_v2', markdown_v2: { content } }));
    // 重试时从上一次确认成功的消息继续；网络超时的那一条可能重复送达。
    for (let index = delivery.sentParts || 0; index < messages.length; index++) {
      const response = await fetchImpl(config.webhook, {
        method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(messages[index]),
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Error(`企业微信接口返回 HTTP ${response.status}`);
      const result = await response.json();
      if (result.errcode !== 0) throw new Error(`企业微信返回错误码 ${result.errcode}，请检查机器人配置或发送频率`);
      await progress(index + 1);
    }
  }
};