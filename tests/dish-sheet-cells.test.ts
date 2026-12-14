// 菜品 SKU 表的纯计算（店主 2026-12-14 SM1–SM27，docs/DISH_SKU_MATRIX.md 第 2、3 节）：勾选格、售价格怎么认，点单分类名单怎么跟表走。
// 拦的缺陷：表里写「✓」「是」认不成勾、售价写成「-1」「1.234」被当成别的数记进去；原样传回去时没菜的分类被挤到后面、名单先后被改乱。
import { describe, expect, it } from 'vitest';
import { isBlankCell, isCheckedCell, mergeGroups, parseSheetPriceCell, priceCellText } from '../src/shared/dish-sheet';

describe('勾选格', () => {
  it('√ ✓ 1 是 x 都算勾；空格、0、否不算', () => {
    for (const v of ['√', '✓', '✔', '1', '是', 'x', 'X', '×', ' √ ']) expect(isCheckedCell(v), v).toBe(true);
    for (const v of ['', ' ', '0', '否']) expect(isCheckedCell(v), v).toBe(false);
    expect(isBlankCell('  ')).toBe(true);
  });
});

describe('售价格（元 → 分）', () => {
  it('整数分，不走浮点；空着是 null，写错是 NaN', () => {
    expect(parseSheetPriceCell('48')).toBe(4800);
    expect(parseSheetPriceCell('12.5')).toBe(1250);
    expect(parseSheetPriceCell('0.01')).toBe(1);
    expect(parseSheetPriceCell('19.99')).toBe(1999);
    expect(parseSheetPriceCell('12.5元')).toBe(1250); // 带「元」「¥」照认
    expect(parseSheetPriceCell('¥1,200')).toBe(120000);
    expect(parseSheetPriceCell('')).toBeNull();
    for (const v of ['-1', '1.234', 'abc', '12.5.0']) expect(Number.isNaN(parseSheetPriceCell(v)), v).toBe(true);
    expect(priceCellText(4800)).toBe('48');
    expect(priceCellText(1250)).toBe('12.5');
    expect(priceCellText(1000)).toBe('10');
    expect(priceCellText(null)).toBe('');
  });
});

describe('点单分类名单跟表走', () => {
  it('先后一致只插新分类、不删没菜的；先后不一致表里的在前', () => {
    expect(mergeGroups(['餐饮', '凉菜', '汤'], ['餐饮', '汤'])).toEqual(['餐饮', '凉菜', '汤']);
    expect(mergeGroups(['餐饮', '凉菜', '汤'], ['餐饮', '面食', '汤'])).toEqual(['餐饮', '面食', '凉菜', '汤']);
    expect(mergeGroups(['餐饮', '汤'], ['面食', '餐饮'])).toEqual(['面食', '餐饮', '汤']);
    expect(mergeGroups(['餐饮', '凉菜', '汤'], ['汤', '餐饮'])).toEqual(['汤', '餐饮', '凉菜']);
    expect(mergeGroups(['餐饮'], [])).toEqual(['餐饮']);
  });
});
