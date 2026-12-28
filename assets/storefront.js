import { api, escapeHtml as esc, money } from './shared.js';

let catalog = { revision: 0, groups: [], dishes: [] };
let currentCat = '全部';
let keyword = '';
let submitting = false;
let loaded = false;
const cart = new Map();
const $ = id => document.getElementById(id);
const catsBar = $('catsBar');
const dishGrid = $('dishGrid');
const cartPanel = $('cartPanel');
const checkoutBtn = $('checkoutBtn');

// 状态插画复用本地动图；系统减少动态效果时自动选用同一素材的静帧。
function mascotPicture(name, alt) {
  return `<picture class="state-mascot">
    <source media="(prefers-reduced-motion: reduce)" srcset="images/${name}-still.webp">
    <img src="images/${name}.webp" alt="${esc(alt)}" width="108" height="90">
  </picture>`;
}

// 保存提交快照和同一个订单编号，网络中断、刷新后重试也不会生成第二笔订单。
let pending = JSON.parse(sessionStorage.getItem('pendingOrder') || 'null');
if (pending) {
  pending.items.forEach(item => cart.set(item.id, item.qty));
  $('customerInput').value = pending.customer;
  $('noteInput').value = pending.note;
  // 刷新后有未确认订单时，手机购物车自动展开，方便立即确认原订单。
  if (window.innerWidth <= 860) cartPanel.classList.add('open');
}

function renderCategories() {
  if (currentCat !== '全部' && !catalog.groups.includes(currentCat)) currentCat = '全部';
  catsBar.replaceChildren();
  ['全部', ...catalog.groups].forEach(category => {
    const button = document.createElement('button');
    button.className = 'cat-btn' + (category === currentCat ? ' active' : '');
    button.textContent = category;
    button.onclick = () => { currentCat = category; renderCategories(); renderDishes(); };
    catsBar.append(button);
  });
}

function renderDishes() {
  const list = catalog.dishes.filter(dish => (currentCat === '全部' || dish.cat === currentCat) &&
    (!keyword || dish.name.includes(keyword) || dish.desc.includes(keyword)));
  if (!list.length) {
    dishGrid.innerHTML = `<div class="empty-tip"><img src="images/duo-reading.webp" alt="一二和布布一起翻找喜欢的菜" width="112" height="112">${keyword ? `没有找到「${esc(keyword)}」，换一道试试？` : '这个分组暂时没有上架菜品'}</div>`;
    return;
  }
  const colors = ['#fff1dd', '#ffe9e0', '#fdeee2', '#fff4e4', '#ffeee6', '#fdf3e3'];
  dishGrid.innerHTML = list.map(dish => `
    <div class="dish-card">
      <div class="dish-pic" style="background:${colors[dish.id % colors.length]}">
        ${dish.sign ? `<span class="sign">${esc(dish.sign)}</span>` : ''}<span>${esc(dish.emoji)}</span>
      </div>
      <div class="dish-body"><h3>${esc(dish.name)}</h3><div class="desc">${esc(dish.desc)}</div>
        <div class="dish-foot"><span class="price"><span class="rmb">¥</span>${money(dish.priceCents)}</span>
          <button class="add-btn" onclick="addToCart(${dish.id}, event)" aria-label="添加${esc(dish.name)}">＋</button>
        </div>
      </div>
    </div>`).join('');
}

function canEditCart() {
  if (!pending && !submitting) return true;
  $('orderStatus').textContent = '请先确认上次下单结果，再继续点菜。';
  return false;
}

window.addToCart = (id, event) => {
  if (!canEditCart()) return;
  if ((cart.get(id) || 0) >= 99) { $('orderStatus').textContent = '每道菜最多99份。'; return; }
  cart.set(id, (cart.get(id) || 0) + 1);
  renderCart();
  if (event) {
    const dot = document.createElement('div');
    dot.className = 'fly-dot';
    const rect = event.target.getBoundingClientRect();
    dot.style.left = `${rect.left}px`; dot.style.top = `${rect.top}px`;
    document.body.append(dot);
    const target = cartPanel.getBoundingClientRect();
    requestAnimationFrame(() => {
      dot.style.left = `${target.left + target.width / 2}px`; dot.style.top = `${target.top + 30}px`; dot.style.opacity = '0';
    });
    setTimeout(() => dot.remove(), 700);
  }
  cartPanel.classList.remove('bounce'); void cartPanel.offsetWidth; cartPanel.classList.add('bounce');
};

window.changeQty = (id, delta) => {
  if (!canEditCart()) return;
  const quantity = (cart.get(id) || 0) + delta;
  if (quantity > 99) return;
  if (quantity <= 0) cart.delete(id); else cart.set(id, quantity);
  renderCart();
};

function renderCart() {
  const items = [...cart].map(([id, qty]) => ({ ...catalog.dishes.find(dish => dish.id === id), id, qty }));
  $('totalCount').textContent = items.reduce((sum, item) => sum + item.qty, 0);
  $('totalAmount').textContent = money(items.reduce((sum, item) => sum + item.qty * (item.priceCents || 0), 0));
  $('cartList').innerHTML = !items.length ? `<div class="cart-empty">${mascotPicture('duo-eating', '一二和布布一起吃东西，等你来开饭')}<strong>一二和布布等你开饭～</strong>餐盘还空着，选几道喜欢的菜吧！</div>` : items.map(item => `
    <div class="cart-item"><span class="emoji">${esc(item.emoji || '🍽️')}</span>
      <div class="ci-info"><div class="ci-name">${esc(item.name || '菜品已下架')}</div>
        <div class="ci-price">¥${money(item.priceCents || 0)} × ${item.qty} = ¥${money((item.priceCents || 0) * item.qty)}</div></div>
      <div class="qty-ctrl"><button class="qty-btn minus" onclick="changeQty(${item.id}, -1)">−</button>
        <span class="qty-num">${item.qty}</span><button class="qty-btn" onclick="changeQty(${item.id}, 1)">＋</button></div>
    </div>`).join('');
  checkoutBtn.disabled = submitting || (!pending && (!loaded || !items.length));
  checkoutBtn.textContent = submitting ? '正在确认订单…' : pending ? '确认上次下单结果' : '去 下 单';
  $('customerInput').disabled = Boolean(pending);
  $('noteInput').disabled = Boolean(pending);
}

async function loadMenu() {
  dishGrid.innerHTML = `<div class="empty-tip">${mascotPicture('duo-welcome', '一二和布布正在招呼客人')}布布正在准备菜单…</div>`;
  try {
    catalog = await api('/api/menu');
    loaded = true;
    if (!pending) for (const id of cart.keys()) if (!catalog.dishes.some(dish => dish.id === id)) cart.delete(id);
    renderCategories(); renderDishes(); renderCart();
  } catch {
    loaded = false;
    dishGrid.innerHTML = '<div class="empty-tip">菜单加载失败，请确认服务已启动。<br><button class="cat-btn" id="reloadMenu">重新加载</button></div>';
    $('reloadMenu').onclick = loadMenu;
    renderCart();
  }
}

$('searchInput').addEventListener('input', event => { keyword = event.target.value.trim(); if (loaded) renderDishes(); });
$('clearBtn').onclick = event => { event.stopPropagation(); if (canEditCart()) { cart.clear(); renderCart(); } };
$('cartHead').onclick = () => { if (window.innerWidth <= 860) cartPanel.classList.toggle('open'); };

checkoutBtn.onclick = async () => {
  if (submitting) return;
  if (!pending) {
    pending = {
      id: crypto.randomUUID(), menuRevision: catalog.revision,
      items: [...cart].map(([id, qty]) => ({ id, qty })),
      customer: $('customerInput').value.trim(), note: $('noteInput').value.trim()
    };
    sessionStorage.setItem('pendingOrder', JSON.stringify(pending));
  }
  submitting = true; $('orderStatus').textContent = ''; renderCart();
  try {
    const result = await api('/api/orders', { method: 'POST', body: pending, signal: AbortSignal.timeout(110000) });
    $('mCount').textContent = result.order.count;
    $('mAmount').textContent = money(result.order.totalCents);
    $('mOrderId').textContent = result.order.id;
    const states = result.notifications;
    $('mStatus').textContent = !states.length ? '订单已保存，店长可在后台查看。' :
      states.every(state => state.status === 'sent') ? '已通知厨房接单群。' : '订单已保存，部分通知待发送，店长可在后台查看并重试。';
    $('modalMask').classList.add('show');
    pending = null; sessionStorage.removeItem('pendingOrder'); cart.clear();
    $('noteInput').value = '';
  } catch (error) {
    if (error.status && error.status < 500 && error.status !== 429) {
      pending = null; sessionStorage.removeItem('pendingOrder');
      if (error.status === 409) await loadMenu();
      $('orderStatus').textContent = error.message;
    } else {
      $('orderStatus').textContent = '暂时无法确认下单结果，请点击“确认上次下单结果”；系统会使用原订单编号重试。';
    }
  } finally { submitting = false; renderCart(); }
};

const closeModal = () => $('modalMask').classList.remove('show');
$('modalCloseBtn').onclick = closeModal; $('modalCloseX').onclick = closeModal;
$('modalMask').onclick = event => { if (event.target === $('modalMask')) closeModal(); };
renderCart(); loadMenu();
