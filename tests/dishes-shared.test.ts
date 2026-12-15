// 8.1.15 菜品管理（docs/DISHES_V8115.md）的纯函数：出品备注怎么拼、套餐内容怎么写、改价的前后对比、菜品表的筛选、
// 表格里价格一格怎么读、菜品草稿。不连数据库。

import { describe, expect, it } from 'vitest';
import { test } from './steps';
import { MAX_DISH_NOTE } from '../src/shared/dining';
import {
  addonNote,
  composeDishNote,
  dishDraftHowTo,
  dishDraftText,
  isDraftPrice,
  keptDishPrice,
  dishNoteFits,
  filterDishes,
  parseSheetPrice,
  partsText,
  priceChangeText,
  priceDiff,
  pricesText,
  remainingText,
} from '../src/shared/dishes';

test('点单：做法、加料、套餐写在出品单上的样子', async ({ step }) => {
  await step('做法在前、用「，」隔开，手写的备注接在后面；什么都没有是空的', () => {
    expect(composeDishNote(['微辣', '去冰'], ' 少盐 ')).toBe('微辣，去冰，少盐');
    expect(composeDishNote(['微辣'], '')).toBe('微辣');
    expect(composeDishNote([], '不要香菜')).toBe('不要香菜');
    expect(composeDishNote([], '  ')).toBe('');
  });
  await step('拼出来超过出品备注的长度（40 个字）不让加', () => {
    const many = ['一二三四五六七八', '二二三四五六七八', '三二三四五六七八', '四二三四五六七八'];
    expect(composeDishNote(many, '').length).toBe(35);
    expect(dishNoteFits(many, '')).toBe(true);
    expect(dishNoteFits(many, '一二三四')).toBe(true);
    expect(dishNoteFits(many, '一二三四五')).toBe(false);
    expect(MAX_DISH_NOTE).toBe(40);
  });
  await step('加料那一行写「配 某菜」；菜名最长 32 个字也放得下', () => {
    expect(addonNote('牛肉面')).toBe('配 牛肉面');
    expect(addonNote('长'.repeat(32)).length).toBeLessThanOrEqual(MAX_DISH_NOTE);
  });
  await step('套餐内容写成「菜名×份数」，用顿号隔开', () => {
    expect(
      partsText([
        { name: '柠檬茶', quantity: 1 },
        { name: '薯条', quantity: 2 },
      ]),
    ).toBe('柠檬茶×1、薯条×2');
    expect(partsText([])).toBe('');
  });
});

test('改价：前后对比', async ({ step }) => {
  await step('只出改了的档，按标准、专业、优选排；新加的档改前为空，去掉的档改后为空', () => {
    const before = [
      { tier: 'standard' as const, price: 3800 },
      { tier: 'professional' as const, price: 4800 },
    ];
    const after = [
      { tier: 'premium' as const, price: 5800 },
      { tier: 'standard' as const, price: 4200 },
    ];
    expect(priceDiff(before, after)).toEqual([
      { tier: 'standard', oldPrice: 3800, newPrice: 4200 },
      { tier: 'professional', oldPrice: 4800, newPrice: null },
      { tier: 'premium', oldPrice: null, newPrice: 5800 },
    ]);
    expect(priceDiff(before, [...before].reverse())).toEqual([]);
    // SM11 起一道菜一个售价：标准档写「售价」；专业、优选只出现在升级前的改价记录里
    expect(priceDiff([], before).map(priceChangeText)).toEqual(['新加 售价 ¥38.00', '新加 专业 ¥48.00']);
    expect(priceDiff(before, after).map(priceChangeText)).toEqual(['售价 ¥38.00 → ¥42.00', '去掉 专业（原 ¥48.00）', '新加 优选 ¥58.00']);
  });
  await step('售价的字：一道菜一个价；读到升级前的几档照「只留标准价」，没有标准价的写最便宜的一档（SM11）', () => {
    expect(pricesText([{ tier: 'standard', price: 3800 }])).toBe('¥38.00');
    expect(
      pricesText([
        { tier: 'premium', price: 3500 },
        { tier: 'standard', price: 3800 },
      ]),
    ).toBe('¥38.00');
    expect(
      pricesText([
        { tier: 'professional', price: 5200 },
        { tier: 'premium', price: 4800 },
      ]),
    ).toBe('¥48.00');
    expect(pricesText([])).toBe('未定价');
    expect(keptDishPrice([])).toBeNull();
  });
});

test('菜品表：搜索与筛选', async ({ step }) => {
  const rows = [
    { name: '宫保鸡丁', category: '餐饮', outlet: 'restaurant' as const, group: '餐饮', stationName: '热菜', active: true, remaining: null, methods: ['微辣', '中辣'] },
    { name: '柠檬茶', category: '饮品', outlet: 'water' as const, group: '手作饮料', stationName: '水吧', active: true, remaining: 0, methods: ['去冰'] },
    { name: '鲜切果盘', category: '果吧', outlet: 'fruit' as const, group: '', stationName: '果吧档', active: false, remaining: 0, methods: [] },
    { name: 'Mojito', category: '鸡尾酒', outlet: 'water' as const, group: '调酒', stationName: '水吧', active: true, remaining: 3, methods: [] },
  ];
  const names = (f: Parameters<typeof filterDishes>[1]) => filterDishes(rows, f).map((r) => r.name);

  await step('不带条件是全部；按出品口、按状态筛；今日沽清只算上架的', () => {
    expect(names({ q: '', outlet: null, status: 'all' })).toEqual(['宫保鸡丁', '柠檬茶', '鲜切果盘', 'Mojito']);
    expect(names({ q: '', outlet: 'water', status: 'all' })).toEqual(['柠檬茶', 'Mojito']);
    expect(names({ q: '', outlet: null, status: 'on' })).toEqual(['宫保鸡丁', '柠檬茶', 'Mojito']);
    expect(names({ q: '', outlet: null, status: 'off' })).toEqual(['鲜切果盘']);
    expect(names({ q: '', outlet: null, status: 'soldout' })).toEqual(['柠檬茶']);
    expect(names({ q: '', outlet: 'fruit', status: 'on' })).toEqual([]);
  });
  await step('搜名称、分类、档口、小类、出品口的名字、做法，不分大小写；条件可以叠加', () => {
    expect(names({ q: '鸡', outlet: null, status: 'all' })).toEqual(['宫保鸡丁', 'Mojito']);
    expect(names({ q: 'mojito', outlet: null, status: 'all' })).toEqual(['Mojito']);
    expect(names({ q: '水吧', outlet: null, status: 'all' })).toEqual(['柠檬茶', 'Mojito']);
    expect(names({ q: '调酒', outlet: null, status: 'all' })).toEqual(['Mojito']);
    expect(names({ q: '去冰', outlet: null, status: 'all' })).toEqual(['柠檬茶']);
    expect(names({ q: ' 果吧 ', outlet: null, status: 'all' })).toEqual(['鲜切果盘']);
    expect(names({ q: '水吧', outlet: 'water', status: 'soldout' })).toEqual(['柠檬茶']);
  });
  await step('沽清一格的字', () => expect([null, 0, 5].map(remainingText)).toEqual(['不限量', '已沽清', '剩 5 份']));
});

// 菜品理顺第 4c 批起菜品管理不再导入；价格一格的读法商品库导入还在用
describe('表格里的价格一格怎么读', () => {
  it('价格写元：整数、一两位小数、带 ¥ 与千分位都认；Excel 带出来的一长串小数按整分算；多于两位小数、0、负数、不是数的不认', () => {
    expect(parseSheetPrice('38')).toBe(3800);
    expect(parseSheetPrice('38.5')).toBe(3850);
    expect(parseSheetPrice('¥1,280.00')).toBe(128000);
    expect(parseSheetPrice('38.900000000000006')).toBe(3890);
    expect(parseSheetPrice('0.1')).toBe(10);
    for (const bad of ['38.555', '0', '-5', '三十八', '', '1e3', '38元']) expect(parseSheetPrice(bad), bad).toBeNull();
  });
});

// 草稿（菜品理顺第 4a 批起价目表新建、缺出品档口的菜）：草稿怎么写、怎么补齐
test('菜品草稿', async ({ step }) => {
  await step('缺什么、怎么补齐：价格用改价，别的在编辑里保存', () => {
    expect(dishDraftText(['价格', '出品档口'])).toBe('草稿 · 缺价格、出品档口');
    expect(dishDraftHowTo(['价格', '出品档口'])).toBe('价格在菜品表里点「改价」；出品档口在「编辑」里补好、保存');
    expect(dishDraftHowTo(['小类', '分区'])).toBe('小类、分区在「编辑」里补好、保存');
    expect(dishDraftHowTo(['价格'])).toBe('价格在菜品表里点「改价」');
  });
  await step('价格还没定：每一档都是先记的 1 分', () => {
    expect(isDraftPrice([{ price: 1 }])).toBe(true);
    expect(isDraftPrice([{ price: 1 }, { price: 1200 }])).toBe(false);
    expect(isDraftPrice([{ price: 1200 }])).toBe(false);
    expect(isDraftPrice([])).toBe(false);
  });
});
