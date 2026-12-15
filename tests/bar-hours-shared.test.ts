// 水吧、果吧的供应时间（店主 2026-12-15 SM40–SM42，docs/DISH_SKU_MATRIX.md 第 4.5 节）前后端共用的算法：
// 时段取重叠（跨零点的拆开再合上）、水吧果吧的菜实际几点卖、餐厅的菜与没设供应时间的不受影响、提示的写法。不要数据库。

import { describe, expect, it } from 'vitest';
import { test } from './steps';
import { DEFAULT_MEAL_PERIODS, type MealPeriod } from '../src/shared/dining-meals';
import { inWindow } from '../src/shared/dining-v8139';
import { barSaleWindows, barWindowOf, intersectWindows, notInBarHoursText } from '../src/shared/menu-rules';

const at = (h: number, m = 0) => h * 60 + m;
/** 店主 2026-12-05 的餐段：早 07:30–10:00、午 11:30–14:00、晚 17:30–21:00、夜宵 23:30–02:00 */
const periods: MealPeriod[] = DEFAULT_MEAL_PERIODS.map((p) => ({ ...p }));
periods[0] = { ...periods[0]!, start: at(7, 30), end: at(10) };
periods[1] = { ...periods[1]!, start: at(11, 30), end: at(14) };
periods[2] = { ...periods[2]!, start: at(17, 30), end: at(21) };
periods[3] = { ...periods[3]!, start: at(23, 30), end: at(2) };
/** 店主 2026-12-15：水吧 10:00–次日 01:00 */
const water = { start: at(10), end: at(1) };
const rules = { mealPeriods: periods, barHours: { water, fruit: null } };

test('时段取重叠', async ({ step }) => {
  await step('当天的两段：重叠的部分；没有重叠为空', () => {
    expect(intersectWindows([{ start: at(11, 30), end: at(14) }], { start: at(12), end: at(18) })).toEqual([{ start: at(12), end: at(14) }]);
    expect(intersectWindows([{ start: at(7, 30), end: at(10) }], { start: at(10), end: at(18) })).toEqual([]);
  });
  await step('跨零点的与当天的：拆开算；跨零点与跨零点：合回一段跨零点的', () => {
    expect(intersectWindows([{ start: at(23, 30), end: at(2) }], water)).toEqual([{ start: at(23, 30), end: at(1) }]);
    expect(intersectWindows([{ start: at(22), end: at(3) }], { start: at(20), end: at(1) })).toEqual([{ start: at(22), end: at(1) }]);
    expect(intersectWindows([{ start: at(0, 30), end: at(4) }], water)).toEqual([{ start: at(0, 30), end: at(1) }]);
  });
  await step('几段一起：各自取重叠，接着的合成一段', () => {
    expect(
      intersectWindows(
        [
          { start: at(11), end: at(13) },
          { start: at(13), end: at(15) },
        ],
        { start: at(12), end: at(14) },
      ),
    ).toEqual([{ start: at(12), end: at(14) }]);
  });
  await step('到 24:00 为止的一段写成结束 00:00，照算到午夜', () => {
    const [w] = intersectWindows([{ start: at(22), end: at(2) }], { start: at(20), end: 0 });
    expect(w).toEqual({ start: at(22), end: 0 });
    expect(inWindow(w!, at(23, 59))).toBe(true);
    expect(inWindow(w!, at(0))).toBe(false);
  });
});

test('水吧果吧的菜实际几点卖', async ({ step }) => {
  await step('四个都勾（全天）：正好是水吧的供应时间；不在里面的点不了', () => {
    const ws = barSaleWindows({ salePeriods: ['all'] }, 'water', rules)!;
    expect(ws).toEqual([water]);
    expect([at(9, 59), at(10), at(15), at(0, 59), at(1), at(5)].map((m) => ws.some((w) => inWindow(w, m)))).toEqual([false, true, true, true, false, false]);
  });
  await step('只勾了几个餐段：和供应时间的重叠；早餐 07:30–10:00 整段在开门前，一刻都不卖', () => {
    expect(barSaleWindows({ salePeriods: ['dinner', 'supper'] }, 'water', rules)).toEqual([
      { start: at(17, 30), end: at(21) },
      { start: at(23, 30), end: at(1) },
    ]);
    expect(barSaleWindows({ salePeriods: ['breakfast'] }, 'water', rules)).toEqual([]);
  });
  await step('没勾餐段的旧菜：自己的售卖时段（没设的全天）再和供应时间重叠', () => {
    expect(barSaleWindows({ salePeriods: null, saleWindows: null }, 'water', rules)).toEqual([water]);
    expect(barSaleWindows({ salePeriods: null, saleWindows: [{ start: at(8), end: at(12) }] }, 'water', rules)).toEqual([{ start: at(10), end: at(12) }]);
  });
  await step('勾的餐段在餐饮规则里找不到：一刻都不卖（不会变成整段供应时间）', () =>
    expect(barSaleWindows({ salePeriods: ['lunch'] }, 'water', { ...rules, mealPeriods: periods.filter((p) => p.key !== 'lunch') })).toEqual([]),
  );
  await step('餐厅的菜、没设供应时间的果吧、旧的规则里没有这一项：不受影响（返回 null，照旧只看餐段）', () => {
    expect(barSaleWindows({ salePeriods: ['all'] }, 'restaurant', rules)).toBeNull();
    expect(barSaleWindows({ salePeriods: ['all'] }, 'fruit', rules)).toBeNull();
    expect(barSaleWindows({ salePeriods: ['all'] }, 'water', { mealPeriods: periods })).toBeNull();
    expect(barWindowOf({ water }, 'restaurant')).toBeNull();
    expect(barWindowOf({ water }, 'water')).toEqual(water);
  });
});

describe('点不了时的提示', () => {
  it('全天的饮品写供应时间；勾了几段的写实际几点卖；没有重叠的说明改出餐时间', () => {
    expect(notInBarHoursText('「柠檬茶」', '水吧', water, [water])).toBe('「柠檬茶」是水吧的，水吧 10:00–次日 01:00 供应，现在点不了，请换一道菜');
    expect(notInBarHoursText('「热红酒」', '水吧', water, [{ start: at(17, 30), end: at(21) }])).toContain('只在 17:30–21:00 卖');
    expect(notInBarHoursText('「豆浆」', '水吧', water, [])).toContain('哪一刻都点不了');
  });
});
