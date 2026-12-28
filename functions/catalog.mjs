import { requireValue, textValue } from './common.mjs';

export function validateCatalog(body) {
  requireValue(Number.isSafeInteger(body.revision) && body.revision >= 0, '菜单版本无效');
  requireValue(Array.isArray(body.groups) && body.groups.length <= 30, '最多设置30个分组');
  const groups = body.groups.map(group => textValue(group, '分组名称', 20, true));
  requireValue(new Set(groups).size === groups.length && !groups.includes('全部'), '分组名称不能重复，也不能使用“全部”');
  requireValue(Array.isArray(body.dishes) && body.dishes.length <= 500, '最多设置500道菜品');
  const ids = new Set();
  const dishes = body.dishes.map(dish => {
    requireValue(Number.isSafeInteger(dish.id) && dish.id > 0 && !ids.has(dish.id), '菜品编号无效或重复');
    ids.add(dish.id);
    requireValue(groups.includes(dish.cat), '请为每道菜选择已有分组');
    requireValue(Number.isSafeInteger(dish.priceCents) && dish.priceCents >= 0 && dish.priceCents <= 1000000, '价格范围为0到10000元，最多两位小数');
    requireValue(typeof dish.enabled === 'boolean', '菜品上架状态无效');
    return {
      id: dish.id, name: textValue(dish.name, '菜品名称', 40, true),
      desc: textValue(dish.desc, '菜品描述', 160), cat: dish.cat,
      emoji: textValue(dish.emoji, '菜品图标', 12, true), sign: textValue(dish.sign, '推荐标签', 20),
      priceCents: dish.priceCents, enabled: dish.enabled
    };
  });
  return { revision: body.revision, groups, dishes };
}

// 页面只提交菜品编号和数量，金额始终来自已保存的菜单。
export function priceOrder(body, catalog) {
  requireValue(body.menuRevision === catalog.revision, '菜单或价格已更新，请刷新菜单后重新确认下单', 409);
  requireValue(Array.isArray(body.items) && body.items.length > 0 && body.items.length <= 100, '请选择1到100种菜品');
  const ids = new Set();
  const items = body.items.map(item => {
    requireValue(Number.isSafeInteger(item.qty) && item.qty >= 1 && item.qty <= 99, '每道菜的数量为1到99份');
    requireValue(!ids.has(item.id), '菜品不能重复提交');
    ids.add(item.id);
    const dish = catalog.dishes.find(dish => dish.id === item.id && dish.enabled);
    requireValue(dish, '有菜品已下架，请刷新菜单后重新选择', 409);
    return { id: dish.id, name: dish.name, cat: dish.cat, qty: item.qty, priceCents: dish.priceCents };
  });
  return {
    items, count: items.reduce((sum, item) => sum + item.qty, 0),
    totalCents: items.reduce((sum, item) => sum + item.qty * item.priceCents, 0),
    customer: textValue(body.customer, '称呼或桌号', 40), note: textValue(body.note, '订单备注', 200)
  };
}