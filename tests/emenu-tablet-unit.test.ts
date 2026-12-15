// 电子菜单第 E3 批（docs/EMENU_MENUS.md 第 7 节，MU10、MU12）：平板上「这一餐」、选桌页的首字母分区、手牌只露末两位（纯规则，不要数据库）。

import { expect } from 'vitest';
import { test } from './steps';
import { DEFAULT_MEAL_PERIODS } from '../src/shared/dining-meals';
import { maskTag, tableGroupOf, tableGroups, tabletMealAt } from '../src/shared/emenu-menus';

test('这一餐与分区（共用的规则）', async ({ step }) => {
  await step('在某一段里就是那一段；两段之间算下一段（跨午夜也算）', () => {
    const P = DEFAULT_MEAL_PERIODS; // 早 6:00–10:30、午 11:00–14:30、晚 17:00–21:00、夜宵 22:00–2:00
    expect(tabletMealAt(P, 7 * 60)).toEqual({ key: 'breakfast', until: 630 });
    expect(tabletMealAt(P, 10 * 60 + 45)).toEqual({ key: 'lunch', until: 870 });
    expect(tabletMealAt(P, 15 * 60)?.key).toBe('dinner');
    expect(tabletMealAt(P, 1 * 60)?.key).toBe('supper');
    expect(tabletMealAt(P, 3 * 60)?.key).toBe('breakfast');
    expect(tabletMealAt([], 600)).toBeNull();
  });
  await step('首字母分区：字母大写，不是字母开头的归「其他」排最后；手牌只露末两位', () => {
    expect(maskTag('A8061')).toBe('··61');
    expect(tableGroupOf('a12')).toBe('A');
    expect(tableGroupOf('8号')).toBe('其他');
    expect(tableGroups(['B1', '8号', 'A2', 'a1'])).toEqual(['A', 'B', '其他']);
  });
});
