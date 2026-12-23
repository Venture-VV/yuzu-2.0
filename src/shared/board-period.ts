import type { BoardDay } from './board-preview';
import { shiftDate } from './labels';

export type BoardRange = 'last' | 'seven' | 'month' | 'previous' | 'year' | 'custom';
export type Comparison = 'weekday' | 'sameDate' | 'fourWeeks';
export function rangeFor(last: string, range: BoardRange, custom: [string, string]): [string, string] {
  const start = last.slice(0, 7) + '-01';
  if (range === 'custom') return custom;
  if (range === 'previous') {
    const end = shiftDate(start, -1);
    return [end.slice(0, 7) + '-01', end];
  }
  return [range === 'last' ? last : range === 'seven' ? shiftDate(last, -6) : range === 'year' ? last.slice(0, 4) + '-01-01' : start, last];
}
export function boardPeriod(days: BoardDay[], from: string, to: string, mode: Comparison) {
  const count = 1 + (Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000;
  if (!Number.isInteger(count) || count < 1 || count > 366) return null;
  const byDay = new Map(days.map((day) => [day.businessDate, day]));
  const dates = Array.from({ length: count }, (_, i) => shiftDate(from, i));
  const base = dates.map((d) => (mode === 'sameDate' ? Number(d.slice(0, 4)) - 1 + d.slice(4) : shiftDate(d, mode === 'weekday' ? -364 : -28)));
  function totals(keys: string[]) {
    const rows = keys.flatMap((k) => byDay.get(k) ?? []);
    const total = rows.reduce((t, r) => ({ visits: t.visits + r.visits, orders: t.orders + r.orders, revenue: t.revenue + r.revenue, sales: t.sales + r.sales, discount: t.discount + r.discount }), {
      visits: 0,
      orders: 0,
      revenue: 0,
      sales: 0,
      discount: 0,
    });
    return { ...total, rows, perVisit: total.visits ? Math.round(total.revenue / total.visits) : 0 };
  }
  const period = totals(dates),
    prev = totals(base);
  const missing = dates.filter((k) => !byDay.has(k));
  const compare = !missing.length && prev.rows.length === count ? prev : null;
  // 按基期未舍入人均算人次影响，余数归人均影响，拆解后仍能对齐到分。
  const volume = compare && compare.visits ? Math.round((period.visits - compare.visits) * (compare.revenue / compare.visits)) : null;
  const drivers = volume === null ? null : { volume, spend: period.revenue - prev.revenue - volume };
  return { period, missing, dates, base, compare, drivers };
}
