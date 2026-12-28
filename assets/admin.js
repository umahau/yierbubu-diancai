import { api, escapeHtml as esc, money } from './shared.js';

const $ = id => document.getElementById(id);
let menu, settings;
let menuDirty = false, settingsDirty = false;
let editingDishId = null;
let page = 1, totalOrders = 0;
let messageTimer;
const statusNames = { pending: '待推送', sending: '发送中', sent: '已送达', failed: '发送失败' };

function message(text) {
  clearTimeout(messageTimer); $('message').textContent = text; $('message').hidden = false;
  messageTimer = setTimeout(() => $('message').hidden = true, 6000);
}

function showLogin() { $('loginView').hidden = false; $('appView').hidden = true; $('logoutBtn').hidden = true; }
async function request(path, options) {
  try { return await api(path, options); }
  catch (error) { if (error.status === 401) showLogin(); throw error; }
}

async function withButton(button, operation) {
  button.disabled = true;
  try { await operation(); } catch (error) { message(error.message); }
  finally {
    button.disabled = button.id === 'prevPage' ? page <= 1 : button.id === 'nextPage' ? page * 20 >= totalOrders : false;
    updateSaveBars();
  }
}

function updateSaveBars() {
  $('menuSaveHint').textContent = menuDirty ? '有未保存的菜单修改' : '菜单已同步';
  $('saveMenuBtn').disabled = !menuDirty;
  $('notificationSaveHint').textContent = settingsDirty ? '有未保存的推送修改' : '推送配置已同步';
  $('saveNotificationsBtn').disabled = !settingsDirty;
}
function markMenu() { menuDirty = true; updateSaveBars(); }
function markSettings() { settingsDirty = true; updateSaveBars(); }

function renderMenu() {
  $('dishCount').textContent = menu.dishes.length;
  $('enabledCount').textContent = menu.dishes.filter(dish => dish.enabled).length;
  $('groupCount').textContent = menu.groups.length;
  $('groupList').innerHTML = menu.groups.map((group, index) => `<div class="group-row" data-index="${index}">
    <input value="${esc(group)}" maxlength="20" aria-label="分组名称"><button data-group="up" title="分组上移" ${index === 0 ? 'disabled' : ''}>↑</button>
    <button data-group="down" title="分组下移" ${index === menu.groups.length - 1 ? 'disabled' : ''}>↓</button><button data-group="delete" title="删除分组" class="danger">×</button></div>`).join('');
  const selected = $('dishGroupFilter').value;
  $('dishGroupFilter').innerHTML = '<option value="">全部分组</option>' + menu.groups.map(group => `<option>${esc(group)}</option>`).join('');
  $('dishGroupFilter').value = menu.groups.includes(selected) ? selected : '';
  renderDishes(); updateSaveBars();
}

function renderDishes() {
  const keyword = $('dishSearch').value.trim(), group = $('dishGroupFilter').value;
  const filtered = menu.dishes.filter(dish => (!keyword || dish.name.includes(keyword)) && (!group || dish.cat === group));
  $('dishRows').innerHTML = filtered.map(dish => `<tr data-id="${dish.id}">
    <td><span class="dish-emoji">${esc(dish.emoji)}</span><strong>${esc(dish.name)}</strong><small>${esc(dish.desc)}</small></td>
    <td>${esc(dish.cat)}</td><td class="price">¥${money(dish.priceCents)}</td>
    <td><button data-dish="toggle" class="badge ${dish.enabled ? '' : 'off'}">${dish.enabled ? '已上架' : '已下架'}</button></td>
    <td><button data-dish="edit">编辑</button> <button data-dish="up" title="菜品上移">↑</button> <button data-dish="down" title="菜品下移">↓</button> <button data-dish="delete" class="danger">删除</button></td></tr>`).join('');
  $('emptyDishes').hidden = filtered.length > 0;
}

$('groupForm').onsubmit = event => {
  event.preventDefault(); const name = $('newGroup').value.trim();
  if (!name || name === '全部' || menu.groups.includes(name)) return message('请输入不重复的分组名称，不能使用“全部”。');
  if (menu.groups.length >= 30) return message('最多设置30个分组。');
  menu.groups.push(name); $('newGroup').value = ''; markMenu(); renderMenu();
};
$('groupList').onchange = event => {
  if (!event.target.matches('input')) return;
  const index = Number(event.target.closest('[data-index]').dataset.index);
  const name = event.target.value.trim(), previous = menu.groups[index];
  if (!name || name === '全部' || menu.groups.some((group, groupIndex) => group === name && groupIndex !== index)) {
    event.target.value = previous; return message('分组名称不能为空、重复或使用“全部”。');
  }
  menu.groups[index] = name; menu.dishes.forEach(dish => { if (dish.cat === previous) dish.cat = name; }); markMenu(); renderMenu();
};
$('groupList').onclick = event => {
  const button = event.target.closest('[data-group]'); if (!button) return;
  const index = Number(button.closest('[data-index]').dataset.index), action = button.dataset.group;
  if (action === 'delete') {
    if (menu.dishes.some(dish => dish.cat === menu.groups[index])) return message('这个分组还有菜品，请先编辑菜品移到其他组。');
    menu.groups.splice(index, 1);
  } else {
    const next = index + (action === 'up' ? -1 : 1);
    [menu.groups[index], menu.groups[next]] = [menu.groups[next], menu.groups[index]];
  }
  markMenu(); renderMenu();
};

function openDish(id = null) {
  if (!menu.groups.length) return message('请先添加一个菜单分组。');
  editingDishId = id;
  const dish = menu.dishes.find(dish => dish.id === id) || { name: '', cat: menu.groups[0], priceCents: 0, emoji: '🍽️', desc: '', sign: '', enabled: true };
  const form = $('dishForm'); form.reset();
  form.elements.cat.innerHTML = menu.groups.map(group => `<option>${esc(group)}</option>`).join('');
  for (const key of ['name', 'cat', 'emoji', 'desc', 'sign']) form.elements[key].value = dish[key];
  form.elements.price.value = money(dish.priceCents); form.elements.enabled.checked = dish.enabled;
  $('dishDialogTitle').textContent = id ? '编辑菜品' : '添加菜品'; $('dishDialog').showModal();
}
$('addDishBtn').onclick = () => openDish();
$('cancelDishBtn').onclick = $('closeDishDialog').onclick = () => $('dishDialog').close();
$('dishForm').onsubmit = event => {
  event.preventDefault(); const form = event.target;
  const dish = { id: editingDishId || Math.max(0, ...menu.dishes.map(dish => dish.id)) + 1,
    name: form.elements.name.value.trim(), cat: form.elements.cat.value,
    priceCents: Math.round(Number(form.elements.price.value) * 100), emoji: form.elements.emoji.value.trim(),
    desc: form.elements.desc.value.trim(), sign: form.elements.sign.value.trim(), enabled: form.elements.enabled.checked };
  if (!dish.name || !dish.emoji) return message('菜品名称和图标不能为空。');
  if (editingDishId) menu.dishes[menu.dishes.findIndex(item => item.id === editingDishId)] = dish;
  else { if (menu.dishes.length >= 500) return message('最多设置500道菜品。'); menu.dishes.push(dish); }
  $('dishDialog').close(); markMenu(); renderMenu();
};
$('dishRows').onclick = event => {
  const button = event.target.closest('[data-dish]'); if (!button) return;
  const id = Number(button.closest('[data-id]').dataset.id), index = menu.dishes.findIndex(dish => dish.id === id);
  const action = button.dataset.dish;
  if (action === 'edit') return openDish(id);
  if (action === 'delete') { if (!confirm(`从菜单草稿删除“${menu.dishes[index].name}”？`)) return; menu.dishes.splice(index, 1); }
  else if (action === 'toggle') menu.dishes[index].enabled = !menu.dishes[index].enabled;
  else {
    const next = index + (action === 'up' ? -1 : 1);
    if (next < 0 || next >= menu.dishes.length) return;
    [menu.dishes[index], menu.dishes[next]] = [menu.dishes[next], menu.dishes[index]];
  }
  markMenu(); renderMenu();
};
$('dishSearch').oninput = $('dishGroupFilter').onchange = renderDishes;
$('saveMenuBtn').onclick = () => withButton($('saveMenuBtn'), async () => {
  menu = await request('/api/admin/menu', { method: 'PUT', body: menu }); menuDirty = false; renderMenu(); message('菜单已保存，点菜页面刷新即可看到。');
});
$('reloadMenuBtn').onclick = () => withButton($('reloadMenuBtn'), async () => {
  if (menuDirty && !confirm('重新加载会丢弃未保存的菜单修改，继续吗？')) return;
  menu = await request('/api/admin/menu'); menuDirty = false; renderMenu();
});

function renderChannels() {
  $('channelList').innerHTML = settings.channels.length ? settings.channels.map(channel => {
    const provider = settings.providers.find(provider => provider.type === channel.type);
    return `<div class="channel" data-channel-id="${esc(channel.id)}"><div class="channel-head">
      <input data-prop="name" value="${esc(channel.name)}" maxlength="30" aria-label="渠道名称">
      <select data-prop="type" aria-label="推送方式">${settings.providers.map(provider => `<option value="${esc(provider.type)}" ${provider.type === channel.type ? 'selected' : ''}>${esc(provider.label)}</option>`).join('')}</select>
      <button data-channel="delete" class="danger">删除</button></div><p class="hint">${esc(provider.description)}</p>
      <div class="channel-fields">${provider.fields.map(field => field.kind === 'boolean' ?
        `<label class="check"><input type="checkbox" data-config="${esc(field.key)}" ${channel.config[field.key] ? 'checked' : ''}>${esc(field.label)}</label>` :
        `<label>${esc(field.label)}${channel.config[`${field.key}Configured`] ? ' · 已配置，留空保留原值' : ''}<input type="${field.kind === 'secret' ? 'password' : 'text'}" autocomplete="off" data-config="${esc(field.key)}" value="${esc(channel.config[field.key] || '')}" placeholder="${esc(field.placeholder || '')}"></label>`).join('')}</div>
      <div class="channel-footer"><label class="check"><input type="checkbox" data-prop="enabled" ${channel.enabled ? 'checked' : ''}>启用该渠道</label><button data-channel="test" ${channel.enabled ? '' : 'disabled'}>发送测试消息</button></div></div>`;
  }).join('') : '<div class="empty">添加一个推送渠道，让厨房及时收到新订单。</div>';
  updateSaveBars();
}

function newChannelId() {
  // 兼容不支持 randomUUID 的浏览器；getRandomValues 在普通网页环境也可用。
  const random = globalThis.crypto?.getRandomValues
    ? [...crypto.getRandomValues(new Uint8Array(8))].map(byte => byte.toString(16).padStart(2, '0')).join('')
    : Math.random().toString(36).slice(2, 12);
  return `channel-${Date.now().toString(36)}-${random}`;
}

$('addChannelBtn').onclick = () => {
  if (settings.channels.length >= 5) return message('最多配置5个推送渠道。');
  const provider = settings.providers[0];
  if (!provider) return message('推送渠道列表加载失败，请刷新页面后重试。');
  settings.channels.push({ id: newChannelId(), name: `厨房接单群 ${settings.channels.length + 1}`, type: provider.type, enabled: true,
    // 新渠道读取适配器默认值，主题图片开关默认开启。
    config: Object.fromEntries(provider.fields.map(field => [field.key, field.default ?? (field.kind === 'boolean' ? false : '')])) });
  markSettings(); renderChannels();
};
$('channelList').oninput = event => {
  const node = event.target, row = node.closest('[data-channel-id]'); if (!row) return;
  const channel = settings.channels.find(channel => channel.id === row.dataset.channelId);
  if (node.dataset.config) channel.config[node.dataset.config] = node.type === 'checkbox' ? node.checked : node.value;
  if (node.dataset.prop) channel[node.dataset.prop] = node.type === 'checkbox' ? node.checked : node.value;
  if (node.dataset.prop === 'type') {
    const provider = settings.providers.find(provider => provider.type === node.value);
    channel.config = Object.fromEntries(provider.fields.map(field => [field.key, field.default ?? (field.kind === 'boolean' ? false : '')]));
    markSettings(); renderChannels(); return;
  }
  markSettings();
  const testButton = row.querySelector('[data-channel="test"]');
  if (testButton) testButton.disabled = !channel.enabled;
};
$('channelList').onclick = event => {
  const button = event.target.closest('[data-channel]'); if (!button) return;
  const id = button.closest('[data-channel-id]').dataset.channelId;
  if (button.dataset.channel === 'delete') { settings.channels = settings.channels.filter(channel => channel.id !== id); markSettings(); renderChannels(); return; }
  const channel = settings.channels.find(channel => channel.id === id);
  withButton(button, async () => {
    // 直接发送当前草稿配置，便于在保存前验证 Webhook。
    const result = await request('/api/admin/notifications/test', { method: 'POST', body: { channel } });
    message(result.notifications.every(state => state.status === 'sent') ? '测试消息已发送，请查看企业微信群。' : result.notifications.find(state => state.error)?.error || '测试发送失败');
  });
};
$('saveNotificationsBtn').onclick = () => withButton($('saveNotificationsBtn'), async () => {
  settings = await request('/api/admin/notifications', { method: 'PUT', body: { revision: settings.revision, channels: settings.channels } });
  settingsDirty = false; renderChannels(); message('推送配置已保存。');
});
$('reloadNotificationsBtn').onclick = () => withButton($('reloadNotificationsBtn'), async () => {
  if (settingsDirty && !confirm('重新加载会丢弃未保存的推送修改，继续吗？')) return;
  settings = await request('/api/admin/notifications'); settingsDirty = false; renderChannels();
});

async function loadOrders() {
  const data = await request(`/api/admin/orders?page=${page}`); totalOrders = data.total;
  $('orderList').innerHTML = data.orders.length ? data.orders.map(order => `<article class="order" data-order-id="${esc(order.id)}">
    <div class="order-head"><div><strong>${esc(order.customer || '未填写称呼 / 桌号')}</strong><div class="order-id">${esc(order.id)}</div></div><strong class="price">¥${money(order.totalCents)}</strong></div>
    <div class="order-meta"><span>${new Date(order.createdAt).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}</span><span>共 ${order.count} 份</span></div>
    <div class="order-items">${order.items.map(item => `<span class="order-item">${esc(item.name)} × ${item.qty} <small>¥${money(item.priceCents * item.qty)}</small></span>`).join('')}</div>
    <p class="hint">备注：${esc(order.note || '无')}</p>
    ${order.notifications.length ? order.notifications.map(state => `<div class="delivery"><span>${esc(state.name)}</span><span class="badge ${state.status}">${statusNames[state.status]}</span><span>尝试 ${state.attempt} 次</span>${state.error ? `<span class="delivery-error">${esc(state.error)}</span>` : ''}</div>`).join('') : '<p class="hint">下单时未启用推送渠道</p>'}
    ${order.notifications.some(state => state.status !== 'sent' && (state.status !== 'sending' || Date.now() - state.startedAt >= 150000)) ? '<button data-order="retry" style="margin-top:12px">重试未送达的通知</button>' : ''}
  </article>`).join('') : '<div class="empty">还没有订单，布布在等第一位干饭人 🐻</div>';
  $('pageInfo').textContent = `第 ${page} / ${Math.max(1, Math.ceil(totalOrders / 20))} 页 · 共 ${totalOrders} 单`;
  $('prevPage').disabled = page <= 1; $('nextPage').disabled = page * 20 >= totalOrders;
}
$('refreshOrdersBtn').onclick = () => withButton($('refreshOrdersBtn'), loadOrders);
$('prevPage').onclick = () => withButton($('prevPage'), async () => { page--; await loadOrders(); });
$('nextPage').onclick = () => withButton($('nextPage'), async () => { page++; await loadOrders(); });
$('orderList').onclick = event => {
  const button = event.target.closest('[data-order="retry"]'); if (!button) return;
  withButton(button, async () => {
    const result = await request('/api/admin/orders/retry', { method: 'POST', body: { id: button.closest('[data-order-id]').dataset.orderId } });
    await loadOrders(); message(result.notifications.every(state => state.status === 'sent') ? '订单通知已送达。' : '仍有通知未送达，请查看对应渠道的状态。');
  });
};

document.querySelector('.tabs').onclick = event => {
  const button = event.target.closest('[data-tab]'); if (!button) return;
  document.querySelectorAll('[data-tab]').forEach(tab => tab.classList.toggle('active', tab === button));
  for (const name of ['menu', 'orders', 'notifications']) $(`${name}Tab`).hidden = name !== button.dataset.tab;
  if (button.dataset.tab === 'orders') loadOrders().catch(error => message(error.message));
};

async function openApp() {
  [menu, settings] = await Promise.all([request('/api/admin/menu'), request('/api/admin/notifications')]);
  menuDirty = false; settingsDirty = false; renderMenu(); renderChannels();
  $('loginView').hidden = true; $('appView').hidden = false; $('logoutBtn').hidden = false;
}
$('loginForm').onsubmit = event => {
  event.preventDefault(); withButton($('loginBtn'), async () => {
    await api('/api/admin/login', { method: 'POST', body: { password: $('password').value } });
    $('password').value = ''; await openApp();
  });
};
$('logoutBtn').onclick = () => withButton($('logoutBtn'), async () => {
  if ((menuDirty || settingsDirty) && !confirm('退出会丢弃未保存的修改，继续吗？')) return;
  await request('/api/admin/logout', { method: 'POST', body: {} }); showLogin();
});
window.addEventListener('beforeunload', event => { if (menuDirty || settingsDirty) { event.preventDefault(); event.returnValue = ''; } });
try { await api('/api/admin/session'); await openApp(); }
catch (error) { showLogin(); if (error.status !== 401) message(error.message); }
