// 菜单配置第 3a 批（店主 2026-12-10 MC8、MC11、MC12，docs/MENU_CONFIG.md 第 3.5、3.8 节）前后端共用的判断：
// 按餐段卖（全天、空档、跨零点的夜宵、找不到的餐段不变成全天）。「分类在哪能点」2026-12-21 随迁移 1041 删掉。不要数据库。

import { expect } from 'vitest';
import { test } from './steps';
import { DEFAULT_MEAL_PERIODS, type MealPeriod } from '../src/shared/dining-meals';
import { effectiveSaleWindows, normalizeSalePeriods, notInPeriodText, onSaleNow, salePeriodWindows, salePeriodsText } from '../src/shared/menu-rules';

const periods = DEFAULT_MEAL_PERIODS as MealPeriod[];
const at = (h: number, m = 0) => h * 60 + m;

test('按餐段卖', async ({ step }) => {
  await step('整理：去重、按早午晚夜宵排；勾了全天只留全天；空的为 null', () => {
    expect(normalizeSalePeriods(['dinner', 'lunch', 'dinner'])).toEqual(['lunch', 'dinner']);
    expect(normalizeSalePeriods(['supper', 'all', 'breakfast'])).toEqual(['all']);
    expect(normalizeSalePeriods([])).toBeNull();
    expect(normalizeSalePeriods(null)).toBeNull();
  });
  await step('全天任何时候都卖；勾的餐段里卖、两餐之间的空档不卖（含开始、不含结束）', () => {
    expect(onSaleNow({ salePeriods: ['all'] }, periods, at(3))).toBe(true);
    const lunchDinner = { salePeriods: ['lunch', 'dinner'] as const };
    expect(onSaleNow(lunchDinner, periods, at(10, 59))).toBe(false);
    expect(onSaleNow(lunchDinner, periods, at(11))).toBe(true);
    expect(onSaleNow(lunchDinner, periods, at(14, 29))).toBe(true);
    expect(onSaleNow(lunchDinner, periods, at(14, 30))).toBe(false);
    expect(onSaleNow(lunchDinner, periods, at(16))).toBe(false);
    expect(onSaleNow(lunchDinner, periods, at(17))).toBe(true);
    expect(onSaleNow(lunchDinner, periods, at(21))).toBe(false);
  });
  await step('夜宵跨零点：22:00 到次日 02:00 都卖，02:00 起不卖', () => {
    const supper = { salePeriods: ['supper'] as const };
    expect(onSaleNow(supper, periods, at(23, 30))).toBe(true);
    expect(onSaleNow(supper, periods, at(1, 59))).toBe(true);
    expect(onSaleNow(supper, periods, at(2))).toBe(false);
    expect(salePeriodWindows(['supper'], periods)).toEqual([{ start: at(22), end: at(2) }]);
  });
  await step('餐段时间在餐饮设置里改了，按餐段卖的菜跟着变', () => {
    const moved = periods.map((p) => (p.key === 'lunch' ? { ...p, start: at(10, 30), end: at(15) } : p));
    expect(onSaleNow({ salePeriods: ['lunch'] }, periods, at(10, 45))).toBe(false);
    expect(onSaleNow({ salePeriods: ['lunch'] }, moved, at(10, 45))).toBe(true);
  });
  await step('勾的餐段找不到时不卖（不会变成全天）', () => {
    const noBreakfast = periods.filter((p) => p.key !== 'breakfast');
    expect(onSaleNow({ salePeriods: ['breakfast'] }, noBreakfast, at(8))).toBe(false);
  });
  await step('没勾餐段的照旧看自己的售卖时段（没设为全天）；按餐段的不看售卖时段', () => {
    const own = { salePeriods: null, saleWindows: [{ start: at(9), end: at(10) }] };
    expect(onSaleNow(own, periods, at(9, 30))).toBe(true);
    expect(onSaleNow(own, periods, at(12))).toBe(false);
    expect(onSaleNow({ salePeriods: null, saleWindows: null }, periods, at(4))).toBe(true);
    expect(onSaleNow({ salePeriods: ['lunch'], saleWindows: [{ start: at(9), end: at(10) }] }, periods, at(9, 30))).toBe(false);
    expect(effectiveSaleWindows(own, periods)).toEqual(own.saleWindows);
    expect(effectiveSaleWindows({ salePeriods: ['all'] }, periods)).toEqual([]);
  });
  await step('提示：写卖哪几餐和起止', () => {
    expect(salePeriodsText(['lunch', 'dinner'])).toBe('午餐、晚餐');
    expect(salePeriodsText(['all'])).toBe('全天');
    expect(notInPeriodText('「炸酱面」', ['lunch', 'dinner'], salePeriodWindows(['lunch', 'dinner'], periods))).toBe('「炸酱面」只在午餐、晚餐卖（11:00–14:30、17:00–21:00），现在点不了，请换一道菜');
  });
});
