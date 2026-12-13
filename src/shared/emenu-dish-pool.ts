// 后台「电子菜单 → 分类与版面」每个位置选菜的下拉（店主 2026-12-13 转来品牌部《品牌部菜单需求》，docs/EMENU_DISH_POOL_1213.md）。
//
//   · 菜池 = 「后台 → 餐饮 → 菜品管理」里上架的菜（价目项目在售、挂在启用的出品档口上、不需要技师，与点单页同一个范围）：
//     已经配了图文的（「菜品图文」里没停用的）按那道菜列，一道菜几个规格只列一次；还没配图文的也列出来，选它时照菜品管理建一道图文。
//     先后照菜品管理里排的。下架了的不列（已经放在页上的照旧显示在那个位置上，标「已下架」）。
//   · 餐段：默认只列这一页所在分类供应的餐段（早 / 中 / 晚）里卖的菜。分类没勾餐段（全天）的不筛。
//     菜在哪几段卖照菜品管理：勾了全天的、没按餐段卖也没设售卖时段的每段都卖；夜宵算「晚」（电子菜单的晚餐一直到第二天早餐）；
//     没按餐段卖、设了售卖时段的，看时段与电子菜单的哪几段（设置里的早中晚时间）有重叠。
//   · 名称搜索：中文名、英文名、菜品管理里的名称都认，不分大小写；空格隔开的几个词都要有。

import { EMENU_PERIODS, periodWindow, sortPeriods, type EmenuAdmin, type EmenuItemOption, type EmenuPeriod, type EmenuPeriodKey } from './emenu';
import { minutesOf, type DishWindow } from './dining-v8139';

export interface EmenuPoolEntry {
  /** d12：已经配了图文的菜；i34：菜品管理上架了、还没配图文的（价目项目编号） */
  key: string;
  kind: 'dish' | 'item';
  /** kind 为 dish 是菜品图文的编号，item 是价目项目的编号 */
  id: number;
  name: string;
  nameEn: string;
  /** 每个能点的规格的价（分） */
  prices: number[];
  /** 在电子菜单的哪几段卖；null 为全天 */
  periods: EmenuPeriodKey[] | null;
  /** 在不在这一页所在分类的餐段里（分类全天的都算在） */
  inPeriod: boolean;
  /** 搜索用：中文名、英文名、菜品管理里的名称，小写 */
  haystack: string;
}

/** 选菜的范围：period 只列这一页的餐段（默认），all 列全部上架的 */
export type EmenuPoolScope = 'period' | 'all';

const overlaps = (a: DishWindow, b: DishWindow) => minutesOf(a).some(([s1, e1]) => minutesOf(b).some(([s2, e2]) => s1 < e2 && s2 < e1));

/** 早中晚都占的就是全天（null），别的照早中晚排 */
const asPeriods = (keys: Iterable<EmenuPeriodKey>): EmenuPeriodKey[] | null => {
  const list = sortPeriods([...keys]);
  return list.length === EMENU_PERIODS.length ? null : list;
};

/** 菜品管理里的一道菜在电子菜单哪几段卖；null 为全天 */
export function itemEmenuPeriods(item: Pick<EmenuItemOption, 'salePeriods' | 'saleWindows'>, periods: readonly EmenuPeriod[]): EmenuPeriodKey[] | null {
  const sale = item.salePeriods;
  if (sale && sale.length) {
    if (sale.includes('all')) return null;
    return asPeriods(sale.map((p) => (p === 'supper' ? 'dinner' : p)).filter((p): p is EmenuPeriodKey => (EMENU_PERIODS as readonly string[]).includes(p)));
  }
  const windows = item.saleWindows ?? [];
  if (windows.length === 0) return null;
  return asPeriods(EMENU_PERIODS.filter((k) => windows.some((w) => overlaps(w, periodWindow(periods, k)))));
}

/** 分类按哪几段筛：没勾的（全天）、三段都勾了的不筛（null） */
export function categoryPeriodFilter(categoryPeriods: readonly string[]): EmenuPeriodKey[] | null {
  const list = sortPeriods(categoryPeriods);
  return list.length === 0 ? null : asPeriods(list);
}

const inFilter = (periods: EmenuPeriodKey[] | null, filter: EmenuPeriodKey[] | null) => filter === null || periods === null || periods.some((p) => filter.includes(p));

/** 一页能选的菜（先后照菜品管理）；categoryPeriods 是这一页所在分类勾的餐段 */
export function emenuDishPool(data: Pick<EmenuAdmin, 'dishes' | 'items' | 'rules'>, categoryPeriods: readonly string[]): EmenuPoolEntry[] {
  const filter = categoryPeriodFilter(categoryPeriods);
  const itemById = new Map(data.items.map((i) => [i.id, i]));
  const dishById = new Map(data.dishes.map((d) => [d.id, d]));
  const periodsOf = (itemIds: number[]): EmenuPeriodKey[] | null => {
    const keys = new Set<EmenuPeriodKey>();
    for (const id of itemIds) {
      const item = itemById.get(id);
      const p = item ? itemEmenuPeriods(item, data.rules.periods) : null;
      if (p === null) return null;
      for (const k of p) keys.add(k);
    }
    return asPeriods(keys);
  };
  const out: EmenuPoolEntry[] = [];
  const seen = new Set<number>();
  const addDish = (dishId: number) => {
    const d = dishById.get(dishId);
    if (!d || seen.has(dishId) || !d.active) return;
    const live = d.specs.filter((s) => s.orderable);
    if (live.length === 0) return;
    seen.add(dishId);
    const periods = periodsOf(live.map((s) => s.itemId));
    out.push({
      key: `d${d.id}`,
      kind: 'dish',
      id: d.id,
      name: d.name,
      nameEn: d.nameEn,
      prices: live.map((s) => s.price),
      periods,
      inPeriod: inFilter(periods, filter),
      haystack: [d.name, d.nameEn, ...d.specs.map((s) => s.itemName)].join(' ').toLowerCase(),
    });
  };
  for (const item of data.items) {
    if (item.dishId !== null) {
      addDish(item.dishId);
      continue;
    }
    const periods = itemEmenuPeriods(item, data.rules.periods);
    out.push({
      key: `i${item.id}`,
      kind: 'item',
      id: item.id,
      name: item.name,
      nameEn: '',
      prices: [item.price],
      periods,
      inPeriod: inFilter(periods, filter),
      haystack: item.name.toLowerCase(),
    });
  }
  // 能点的规格都在菜品管理的上架名单里（同一个条件）；万一没对上（两次读之间刚上架）也列在最后，不漏
  for (const d of data.dishes) addDish(d.id);
  return out;
}

/** 搜索 + 范围；q 为空列全部（范围内的） */
export function searchDishPool(pool: readonly EmenuPoolEntry[], q: string, scope: EmenuPoolScope): EmenuPoolEntry[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return pool.filter((e) => (scope === 'all' || e.inPeriod) && words.every((w) => e.haystack.includes(w)));
}
