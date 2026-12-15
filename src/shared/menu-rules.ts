// 菜单配置第 3a 批（店主 2026-12-10 MC8、MC11、MC12，docs/MENU_CONFIG.md 第 3.5、3.8 节）：点单规则。
//   · 点单分类（餐厅 · 餐饮、水吧 · 糖水、果吧……）在每个分区能不能点：收费分区「能 / 不能」，自助分区「免费 / 收钱，记手牌 / 不能点」；
//     没设过的按默认，和升级前一样——收费分区都能点，自助分区餐厅的菜免费、水吧果吧不能点（升级前自助桌只点餐厅的菜）；
//     关掉一个分区的自助开关（MC12）：「免费、收钱」按「能」，「不能点」按「不能」；
//   · 按餐段卖（MC8）：每道菜勾「全天」或勾卖的几个餐段（早、午、晚、夜宵，时间读餐饮规则的餐段），两个餐段中间的空档不卖；
//     没勾过的照旧看原来的「售卖时段」（自定钟点，没设的全天）。

import type { DiningSlot } from './dining';
import { MEAL_PERIOD_KEYS, MEAL_PERIOD_LABELS, type MealPeriod } from './dining-meals';
import { inWindow, minutesOf, onSaleAt, windowText, windowsText, type DishWindow } from './dining-v8139';

export const CATEGORY_ACCESS = ['on', 'charge', 'off'] as const;
/** on = 能（自助分区里是免费）；charge = 收钱，记手牌（只在自助分区有意义，第 3b 批起能选）；off = 不能点 */
export type CategoryAccess = (typeof CATEGORY_ACCESS)[number];
export const isCategoryAccess = (v: unknown): v is CategoryAccess => typeof v === 'string' && (CATEGORY_ACCESS as readonly string[]).includes(v);

/** 没设过的一格按默认（和升级前一样）：收费分区都能点；自助分区餐厅的菜免费、水吧果吧不能点 */
export const defaultAccess = (slot: Pick<DiningSlot, 'outlet'>, buffet: boolean): CategoryAccess => (buffet && slot.outlet !== 'restaurant' ? 'off' : 'on');

/** 一格实际怎么算：设过的照设的，没设过的按默认；收费分区里「收钱」按「能」（MC12） */
export function effectiveAccess(stored: CategoryAccess | undefined, slot: Pick<DiningSlot, 'outlet'>, buffet: boolean): CategoryAccess {
  const a = stored ?? defaultAccess(slot, buffet);
  return !buffet && a === 'charge' ? 'on' : a;
}

export const accessLabel = (a: CategoryAccess, buffet: boolean): string => (buffet ? { on: '免费', charge: '收钱，记手牌', off: '不能点' }[a] : a === 'off' ? '不能' : '能');

// ───────────── 按餐段卖（MC8） ─────────────

export const SALE_PERIOD_KEYS = ['all', ...MEAL_PERIOD_KEYS] as const;

/** all = 全天；其余为餐段 */
export type SalePeriod = (typeof SALE_PERIOD_KEYS)[number];
export const isSalePeriod = (v: unknown): v is SalePeriod => typeof v === 'string' && (SALE_PERIOD_KEYS as readonly string[]).includes(v);
export const SALE_PERIOD_LABELS: Record<SalePeriod, string> = { all: '全天', ...MEAL_PERIOD_LABELS };

/** 整理勾的餐段：去重、按早午晚夜宵排；勾了全天只留全天；空的返回 null（不按餐段卖） */
export function normalizeSalePeriods(list: readonly SalePeriod[] | null | undefined): SalePeriod[] | null {
  if (!list || list.length === 0) return null;
  if (list.includes('all')) return ['all'];
  return MEAL_PERIOD_KEYS.filter((k) => list.includes(k));
}

/** 按餐段卖的菜对应的售卖时段：全天为空数组（不限）；其余为勾的几个餐段此刻的起止（跨零点的夜宵照原样，不在零点断开） */
export function salePeriodWindows(periods: readonly SalePeriod[], mealPeriods: readonly Pick<MealPeriod, 'key' | 'start' | 'end'>[]): DishWindow[] {
  if (periods.includes('all')) return [];
  const out: DishWindow[] = [];
  for (const k of MEAL_PERIOD_KEYS) {
    if (!periods.includes(k)) continue;
    const p = mealPeriods.find((m) => m.key === k);
    if (p && p.start !== p.end) out.push({ start: p.start, end: p.end });
  }
  return out;
}

/**
 * 一道菜实际的售卖时段（点单页灰显、写几点卖用）：按餐段卖的按餐段算（全天为空数组）；没按餐段卖的照旧用自己的售卖时段（没设为空）。
 * 空 = 全天都卖（与 onSaleAt 的约定一样）
 */
export function effectiveSaleWindows(item: { salePeriods?: readonly SalePeriod[] | null; saleWindows?: readonly DishWindow[] | null }, mealPeriods: readonly MealPeriod[]): DishWindow[] {
  if (item.salePeriods && item.salePeriods.length) return salePeriodWindows(item.salePeriods, mealPeriods);
  return item.saleWindows ? [...item.saleWindows] : [];
}

/**
 * 这一刻（一天里第几分钟）能不能卖：按餐段卖的——勾了全天的都卖，其余落在勾的某个餐段里才卖（两个餐段中间的空档不卖；
 * 勾的餐段在餐饮规则里找不到的按不卖算，不会变成全天）；没按餐段卖的照旧看售卖时段（没设的全天）
 */
export function onSaleNow(item: { salePeriods?: readonly SalePeriod[] | null; saleWindows?: readonly DishWindow[] | null }, mealPeriods: readonly MealPeriod[], minute: number): boolean {
  if (item.salePeriods && item.salePeriods.length) {
    if (item.salePeriods.includes('all')) return true;
    return salePeriodWindows(item.salePeriods, mealPeriods).some((w) => inWindow(w, minute));
  }
  return onSaleAt(item.saleWindows, minute);
}

export const salePeriodsText = (periods: readonly SalePeriod[]): string => (periods.includes('all') ? '全天' : periods.map((p) => SALE_PERIOD_LABELS[p]).join('、'));

/** 按餐段卖的菜现在点不了（DISH_NOT_ON_SALE）：「「炸酱面」只在午餐、晚餐卖（11:00–14:30、17:00–21:00），现在点不了，请换一道菜」 */
export const notInPeriodText = (label: string, periods: readonly SalePeriod[], windows: readonly DishWindow[]) =>
  `${label}只在${salePeriodsText(periods)}卖（${windowsText(windows)}），现在点不了，请换一道菜`;

// ───────────── 水吧、果吧的供应时间（店主 2026-12-15 SM40–SM42，docs/DISH_SKU_MATRIX.md 第 4.5 节） ─────────────
//   · 餐饮设置里水吧、果吧各设一段供应时间（比如水吧 10:00–次日 01:00），没设的和以前一样只看餐段；
//   · 水吧（果吧）的菜 = 出品口是这一处的菜（跟着档口1 所属的那一处）；不用逐道设，菜品表也不加列；
//   · 这些菜实际能卖的时间 = 勾的出餐时间与这一处的供应时间重叠的那几段（四个都勾 = 全天，就正好是供应时间）。

/** 能设供应时间的两处（餐厅的菜照旧只看餐段） */
export const BAR_OUTLETS = ['water', 'fruit'] as const;
export type BarOutlet = (typeof BAR_OUTLETS)[number];
/** 水吧、果吧各一段供应时间；null = 不限（照旧只看餐段） */
export type BarHours = Record<BarOutlet, DishWindow | null>;

/** 这一处的供应时间：餐厅的、没设的为 null */
export const barWindowOf = (hours: Partial<BarHours> | null | undefined, outlet: string): DishWindow | null => (outlet === 'water' || outlet === 'fruit' ? (hours?.[outlet] ?? null) : null);

/** 几段时段与另一段的重叠部分（跨零点的拆成两截算，接着零点的两截再合成一段跨零点的）；没有重叠为空数组 */
export function intersectWindows(ws: readonly DishWindow[], other: DishWindow): DishWindow[] {
  const spans: [number, number][] = [];
  for (const x of ws.flatMap(minutesOf))
    for (const y of minutesOf(other)) {
      const start = Math.max(x[0], y[0]);
      const end = Math.min(x[1], y[1]);
      if (start < end) spans.push([start, end]);
    }
  spans.sort((p, q) => p[0] - q[0]);
  const merged: [number, number][] = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
    else merged.push([s[0], s[1]]);
  }
  if (merged.length > 1 && merged[0]![0] === 0 && merged[merged.length - 1]![1] === 1440) merged[merged.length - 1]![1] = merged.shift()![1];
  return merged.map(([start, end]) => ({ start, end: end === 1440 ? 0 : end }));
}

type SaleItem = { salePeriods?: readonly SalePeriod[] | null; saleWindows?: readonly DishWindow[] | null };

/**
 * 水吧、果吧的菜实际能卖的几段：勾的出餐时间（全天、没设的为不限；勾的餐段找不到的为一段都没有，与 onSaleNow 一样）与这一处的供应时间的重叠。
 * 不是水吧果吧的菜、这一处没设供应时间的返回 null（照旧只看 onSaleNow）；空数组 = 两边没有重叠，哪一刻都点不了
 */
export function barSaleWindows(item: SaleItem, outlet: string, rules: { mealPeriods: readonly Pick<MealPeriod, 'key' | 'start' | 'end'>[]; barHours?: Partial<BarHours> | null }): DishWindow[] | null {
  const bar = barWindowOf(rules.barHours, outlet);
  if (!bar) return null;
  let base: DishWindow[] | null;
  if (item.salePeriods && item.salePeriods.length) base = item.salePeriods.includes('all') ? null : salePeriodWindows(item.salePeriods, rules.mealPeriods);
  else base = item.saleWindows && item.saleWindows.length ? [...item.saleWindows] : null;
  return base === null ? [bar] : intersectWindows(base, bar);
}

/** 水吧果吧的菜现在点不了（DISH_NOT_ON_SALE）：「「柠檬茶」是水吧的，水吧 10:00–次日 01:00 供应，现在点不了，请换一道菜」 */
export function notInBarHoursText(label: string, outletLabel: string, bar: DishWindow, windows: readonly DishWindow[]): string {
  const hours = `${outletLabel} ${windowText(bar)} 供应`;
  if (windows.length === 1 && windows[0]!.start === bar.start && windows[0]!.end === bar.end) return `${label}是${outletLabel}的，${hours}，现在点不了，请换一道菜`;
  if (windows.length) return `${label}只在 ${windowsText(windows)} 卖（勾的出餐时间里${hours}的那几段），现在点不了，请换一道菜`;
  return `${label}勾的出餐时间都不在${hours}的时间里，哪一刻都点不了，请在菜品管理改出餐时间或换一道菜`;
}
