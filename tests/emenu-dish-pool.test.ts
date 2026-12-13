// 「分类与版面」选菜的下拉（店主 2026-12-13《品牌部菜单需求》，docs/EMENU_DISH_POOL_1213.md）：菜池、餐段过滤、名称搜索（纯函数，不要数据库）。
import { describe, expect, it } from 'vitest';
import { DEFAULT_EMENU_PERIODS, DEFAULT_EMENU_RULES, type EmenuAdmin, type EmenuDishAdmin, type EmenuItemOption } from '../src/shared/emenu';
import { categoryPeriodFilter, emenuDishPool, itemEmenuPeriods, searchDishPool } from '../src/shared/emenu-dish-pool';

const periods = DEFAULT_EMENU_PERIODS.map((p) => ({ ...p })); // 早 06:00、午 11:00、晚 17:00（到第二天 06:00）

const item = (id: number, name: string, o: Partial<EmenuItemOption> = {}): EmenuItemOption => ({
  id,
  name,
  category: '餐饮',
  price: 1000 + id,
  stationName: '厨房',
  dishId: null,
  salePeriods: null,
  saleWindows: [],
  ...o,
});
const dish = (id: number, name: string, specs: { itemId: number; orderable?: boolean; price?: number; itemName?: string }[], o: Partial<EmenuDishAdmin> = {}): EmenuDishAdmin => ({
  id,
  name,
  nameEn: '',
  tagline: '',
  description: '',
  attrs: [],
  unit: '份',
  taglineEn: '',
  descriptionEn: '',
  attrsEn: [],
  unitEn: '',
  imageId: null,
  detailImageId: null,
  active: true,
  version: 1,
  specs: specs.map((s) => ({ itemId: s.itemId, label: '', labelEn: '', itemName: s.itemName ?? name, price: s.price ?? 2000, orderable: s.orderable ?? true })),
  usedIn: [],
  ...o,
});
const data = (items: EmenuItemOption[], dishes: EmenuDishAdmin[]): Pick<EmenuAdmin, 'dishes' | 'items' | 'rules'> => ({ items, dishes, rules: { ...DEFAULT_EMENU_RULES, periods } });

describe('菜品管理的餐段 → 电子菜单的早中晚', () => {
  it('全天、没按餐段也没设时段的算每段都卖（null）；夜宵归晚；早中晚都勾了也是全天', () => {
    expect(itemEmenuPeriods({ salePeriods: ['all'], saleWindows: [] }, periods)).toBeNull();
    expect(itemEmenuPeriods({ salePeriods: null, saleWindows: [] }, periods)).toBeNull();
    expect(itemEmenuPeriods({ salePeriods: ['lunch'], saleWindows: [] }, periods)).toEqual(['lunch']);
    expect(itemEmenuPeriods({ salePeriods: ['supper'], saleWindows: [] }, periods)).toEqual(['dinner']);
    expect(itemEmenuPeriods({ salePeriods: ['dinner', 'supper', 'breakfast'], saleWindows: [] }, periods)).toEqual(['breakfast', 'dinner']);
    expect(itemEmenuPeriods({ salePeriods: ['breakfast', 'lunch', 'dinner'], saleWindows: [] }, periods)).toBeNull();
  });

  it('没按餐段卖、设了售卖时段的：看与哪几段重叠（含开始、不含结束；跨零点照算）', () => {
    // 11:30–14:00 只在午餐里
    expect(itemEmenuPeriods({ salePeriods: null, saleWindows: [{ start: 690, end: 840 }] }, periods)).toEqual(['lunch']);
    // 10:00–12:00 跨早、午
    expect(itemEmenuPeriods({ salePeriods: null, saleWindows: [{ start: 600, end: 720 }] }, periods)).toEqual(['breakfast', 'lunch']);
    // 22:00–次日 02:00 在晚餐里（晚餐到第二天 06:00）
    expect(itemEmenuPeriods({ salePeriods: null, saleWindows: [{ start: 1320, end: 120 }] }, periods)).toEqual(['dinner']);
    // 刚好在午餐开始时结束（06:00–11:00）：不算午餐
    expect(itemEmenuPeriods({ salePeriods: null, saleWindows: [{ start: 360, end: 660 }] }, periods)).toEqual(['breakfast']);
  });

  it('分类没勾餐段、三段都勾了的不筛', () => {
    expect(categoryPeriodFilter([])).toBeNull();
    expect(categoryPeriodFilter(['breakfast', 'lunch', 'dinner'])).toBeNull();
    expect(categoryPeriodFilter(['dinner', 'lunch', 'nope'])).toEqual(['lunch', 'dinner']);
  });
});

describe('菜池', () => {
  const items = [
    item(1, '砂锅焗溪鳗（大份）', { dishId: 10, salePeriods: ['lunch'] }),
    item(2, '砂锅焗溪鳗（小份）', { dishId: 10, salePeriods: ['dinner'] }),
    item(3, '龙虾班尼迪蛋', { salePeriods: ['breakfast'] }),
    item(4, '陈皮普洱', { dishId: 11 }),
    item(5, '华夫牛角', { dishId: 12, salePeriods: ['breakfast'] }),
    item(6, '干锅杂菌', { salePeriods: ['supper'] }),
  ];
  const dishes = [
    dish(10, '砂锅焗溪鳗', [
      { itemId: 1, price: 8800, itemName: '砂锅焗溪鳗（大份）' },
      { itemId: 2, price: 4800, itemName: '砂锅焗溪鳗（小份）' },
    ]),
    dish(11, '陈皮普洱', [{ itemId: 4 }], { nameEn: 'Aged Tangerine Peel Pu-erh' }),
    // 菜品图文里停用的不列
    dish(12, '华夫牛角', [{ itemId: 5 }], { active: false }),
    // 规格都下架了的（菜品管理下架，价目项目不在上架名单里）不列
    dish(13, '小梦若奇白葡萄酒', [{ itemId: 99, orderable: false }]),
  ];

  it('上架的都列：配了图文的按那道菜列一次，还没配的按价目项目列；先后照菜品管理；停用、下架的不列', () => {
    const pool = emenuDishPool(data(items, dishes), []);
    expect(pool.map((e) => e.key)).toEqual(['d10', 'i3', 'd11', 'i6']);
    expect(pool[0]).toMatchObject({ kind: 'dish', id: 10, prices: [8800, 4800], periods: ['lunch', 'dinner'], inPeriod: true });
    expect(pool[1]).toMatchObject({ kind: 'item', id: 3, name: '龙虾班尼迪蛋', prices: [1003], periods: ['breakfast'] });
    expect(pool[2]).toMatchObject({ kind: 'dish', id: 11, periods: null });
    // 分类全天：都算在
    expect(pool.every((e) => e.inPeriod)).toBe(true);
  });

  it('按分类的餐段筛：只有午餐的分类列午餐卖的与全天的；晚餐的分类里有夜宵的菜', () => {
    const lunch = emenuDishPool(data(items, dishes), ['lunch']);
    expect(searchDishPool(lunch, '', 'period').map((e) => e.key)).toEqual(['d10', 'd11']);
    expect(searchDishPool(lunch, '', 'all').map((e) => e.key)).toEqual(['d10', 'i3', 'd11', 'i6']);
    const dinner = emenuDishPool(data(items, dishes), ['dinner']);
    expect(searchDishPool(dinner, '', 'period').map((e) => e.key)).toEqual(['d10', 'd11', 'i6']);
    const breakfast = emenuDishPool(data(items, dishes), ['breakfast']);
    expect(searchDishPool(breakfast, '', 'period').map((e) => e.key)).toEqual(['i3', 'd11']);
  });

  it('菜品管理新上架一道（还没配图文）：直接出现在菜池里', () => {
    const before = emenuDishPool(data(items, dishes), ['lunch']);
    const after = emenuDishPool(data([...items, item(7, '黑椒牛仔骨', { salePeriods: ['lunch', 'dinner'] })], dishes), ['lunch']);
    expect(before.find((e) => e.name === '黑椒牛仔骨')).toBeUndefined();
    expect(searchDishPool(after, '牛仔骨', 'period')).toMatchObject([{ key: 'i7', kind: 'item', inPeriod: true }]);
  });

  it('名称搜索：中文名、英文名、菜品管理里的名称（规格）都认，不分大小写，几个词都要有', () => {
    const pool = emenuDishPool(data(items, dishes), []);
    expect(searchDishPool(pool, '溪鳗', 'all').map((e) => e.key)).toEqual(['d10']);
    expect(searchDishPool(pool, '小份', 'all').map((e) => e.key)).toEqual(['d10']);
    expect(searchDishPool(pool, 'pu-ERH', 'all').map((e) => e.key)).toEqual(['d11']);
    expect(searchDishPool(pool, '  砂锅   大份 ', 'all').map((e) => e.key)).toEqual(['d10']);
    expect(searchDishPool(pool, '砂锅 普洱', 'all')).toEqual([]);
    expect(searchDishPool(pool, '班尼迪', 'all').map((e) => e.key)).toEqual(['i3']);
  });
});
