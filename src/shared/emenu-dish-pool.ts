// 后台「电子菜单 → 分类与版面」每个位置选菜的下拉（店主 2026-12-13 转来品牌部《品牌部菜单需求》，docs/EMENU_DISH_POOL_1213.md）。
//
//   · 菜池 = 「后台 → 餐饮 → 菜品管理」里上架的菜（价目项目在售、挂在启用的出品档口上、不需要技师，与点单页同一个范围）：
//     已经配了图文的（「菜品图文」里没停用的）按那道菜列，一道菜几个规格只列一次；还没配图文的也列出来，选它时照菜品管理建一道图文。
//     先后照菜品管理里排的。下架了的不列（已经放在页上的照旧显示在那个位置上，标「已下架」）。
//   · 餐段：默认只列这一页所在分类供应的餐段（早 / 中 / 晚）里卖的菜。分类没勾餐段（全天）的不筛。
//     菜在哪几段卖照菜品管理：勾了全天的、没按餐段卖也没设售卖时段的每段都卖；夜宵算「晚」（电子菜单的晚餐一直到第二天早餐）；
//     没按餐段卖、设了售卖时段的，看时段与电子菜单的哪几段（设置里的早中晚时间）有重叠。
//   · 名称搜索：中文名、英文名、菜品管理里的名称都认，不分大小写；空格隔开的几个词都要有。
//     菜品理顺第 2 批（店主 2026-12-13 LS11）：拼音首字母（酸菜鱼 → scy）、商品库的 SKU 编码也认；每项带小图、出品口。
//   · 卡停用了的（「菜品图文」页签取消以后没处开回来）按菜品管理的那道菜列，选它时门店系统把卡开回来。

import { EMENU_LAYOUT_INFO, EMENU_PERIODS, periodWindow, sortPeriods, type EmenuAdmin, type EmenuItemOption, type EmenuPageAdmin, type EmenuPeriod, type EmenuPeriodKey } from './emenu';
import { cropsWithoutDish } from './emenu-crops';
import { minutesOf, type DishWindow } from './dining-v8139';
import { pinyinInitials } from './pinyin-initials';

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
  /** 搜索用：中文名、英文名、菜品管理里的名称、拼音首字母、SKU 编码，小写 */
  haystack: string;
  /** 小图（菜品管理里传的；几个规格的取第一个规格的）；没有为 null */
  imageUrl: string | null;
  /** 出品口 · 编码（列表第二行） */
  detail: string;
}

/** 名称的拼音首字母也放进去：「酸菜鱼」搜 scy */
const haystackOf = (names: readonly string[], codes: readonly string[]) => [...names, ...names.map((n) => pinyinInitials(n)), ...codes].filter(Boolean).join(' ').toLowerCase();
const detailOf = (station: string, code: string) => [station, code].filter(Boolean).join(' · ');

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
    const first = itemById.get(live[0]!.itemId);
    out.push({
      key: `d${d.id}`,
      kind: 'dish',
      id: d.id,
      name: d.name,
      nameEn: d.nameEn,
      prices: live.map((s) => s.price),
      periods,
      inPeriod: inFilter(periods, filter),
      haystack: haystackOf(
        [d.name, d.nameEn, ...d.specs.map((s) => s.itemName)],
        live.map((s) => itemById.get(s.itemId)?.code ?? ''),
      ),
      imageUrl: first?.imageUrl ?? null,
      detail: detailOf(first?.stationName ?? '', d.specs.length === 1 ? (first?.code ?? '') : `${d.specs.length} 个规格`),
    });
  };
  for (const item of data.items) {
    // 卡停用了的照还没配图文的列（选它时开回来）
    if (item.dishId !== null && dishById.get(item.dishId)?.active !== false) {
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
      haystack: haystackOf([item.name], [item.code]),
      imageUrl: item.imageUrl,
      detail: detailOf(item.stationName, item.code),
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

/** 一页里第 slot 个位置换成 dishId（null 为空着）：末尾空着的去掉；原来那道菜的图片裁切不要了（店主 2026-12-11） */
export function withDishAt(page: EmenuPageAdmin, slot: number, dishId: number | null): EmenuPageAdmin {
  const slots = Array.from({ length: EMENU_LAYOUT_INFO[page.layout].slots }, (_, i) => page.dishIds[i] ?? null);
  slots[slot] = dishId;
  while (slots.length && slots.at(-1) === null) slots.pop();
  return { ...page, dishIds: slots, crops: cropsWithoutDish(page.layout, page.crops, slot) };
}

/** 选了「还没配图文」的菜、等服务端建图文时记下的：哪个分类第几页第几个位置，点的时候那一页（同一个对象） */
export interface PendingSlot {
  categoryId: number;
  page: number;
  slot: number;
  snapshot: EmenuPageAdmin;
}

/**
 * 图文建好以后放进那个位置：按「现在」的草稿放，等的时候别的页、别的分类上的改动都留着（PR #514 审查 P1）。
 * 那一页等的时候被挪了、删了或改过（不再是点的时候那个对象），或者已经换了分类：不放，返回 null，页面叫人再选一次
 */
export function placePendingDish<D extends { id: number; pages: EmenuPageAdmin[] }>(draft: D | null, at: PendingSlot, dishId: number): D | null {
  if (!draft || draft.id !== at.categoryId || draft.pages[at.page] !== at.snapshot) return null;
  return { ...draft, pages: draft.pages.map((p, i) => (i === at.page ? withDishAt(p, at.slot, dishId) : p)) };
}
