// 「分类与版面」选菜的下拉（店主 2026-12-13《品牌部菜单需求》，docs/EMENU_DISH_POOL_1213.md）：菜池、餐段过滤、名称搜索（纯函数，不要数据库）。
import { describe, expect } from 'vitest';
import { test } from './steps';
import { DEFAULT_EMENU_PERIODS, DEFAULT_EMENU_RULES, type EmenuAdmin, type EmenuDishAdmin, type EmenuItemOption } from '../src/shared/emenu';
import { cropSlots } from '../src/shared/emenu-crops';
import { categoryPeriodFilter, emenuDishPool, itemEmenuPeriods, placePendingDish, searchDishPool, withDishAt } from '../src/shared/emenu-dish-pool';
import type { EmenuPageAdmin } from '../src/shared/emenu';

const periods = DEFAULT_EMENU_PERIODS.map((p) => ({ ...p })); // 早 06:00、午 11:00、晚 17:00（到第二天 06:00）

const item = (id: number, name: string, o: Partial<EmenuItemOption> = {}): EmenuItemOption => ({
  id,
  name,
  category: '餐饮',
  price: 1000 + id,
  stationName: '厨房',
  dishId: null,
  code: '',
  imageUrl: null,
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

test('菜品管理的餐段 → 电子菜单的早中晚', async ({ step }) => {
  await step('全天、没按餐段也没设时段的算每段都卖（null）；夜宵归晚；早中晚都勾了也是全天', () => {
    expect(itemEmenuPeriods({ salePeriods: ['all'], saleWindows: [] }, periods)).toBeNull();
    expect(itemEmenuPeriods({ salePeriods: null, saleWindows: [] }, periods)).toBeNull();
    expect(itemEmenuPeriods({ salePeriods: ['lunch'], saleWindows: [] }, periods)).toEqual(['lunch']);
    expect(itemEmenuPeriods({ salePeriods: ['supper'], saleWindows: [] }, periods)).toEqual(['dinner']);
    expect(itemEmenuPeriods({ salePeriods: ['dinner', 'supper', 'breakfast'], saleWindows: [] }, periods)).toEqual(['breakfast', 'dinner']);
    expect(itemEmenuPeriods({ salePeriods: ['breakfast', 'lunch', 'dinner'], saleWindows: [] }, periods)).toBeNull();
  });
  await step('没按餐段卖、设了售卖时段的：看与哪几段重叠（含开始、不含结束；跨零点照算）', () => {
    // 11:30–14:00 只在午餐里
    expect(itemEmenuPeriods({ salePeriods: null, saleWindows: [{ start: 690, end: 840 }] }, periods)).toEqual(['lunch']);
    // 10:00–12:00 跨早、午
    expect(itemEmenuPeriods({ salePeriods: null, saleWindows: [{ start: 600, end: 720 }] }, periods)).toEqual(['breakfast', 'lunch']);
    // 22:00–次日 02:00 在晚餐里（晚餐到第二天 06:00）
    expect(itemEmenuPeriods({ salePeriods: null, saleWindows: [{ start: 1320, end: 120 }] }, periods)).toEqual(['dinner']);
    // 刚好在午餐开始时结束（06:00–11:00）：不算午餐
    expect(itemEmenuPeriods({ salePeriods: null, saleWindows: [{ start: 360, end: 660 }] }, periods)).toEqual(['breakfast']);
  });
  await step('分类没勾餐段、三段都勾了的不筛', () => {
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
    // 卡停用了的（菜品理顺第 2 批「菜品图文」页签取消，没处开回来）：按菜品管理的那道菜列，选它时开回来
    dish(12, '华夫牛角', [{ itemId: 5 }], { active: false }),
    // 规格都下架了的（菜品管理下架，价目项目不在上架名单里）不列
    dish(13, '小梦若奇白葡萄酒', [{ itemId: 99, orderable: false }]),
  ];

  test('上下架、餐段与多种搜索方式', async ({ step }) => {
    await step('上架的都列：有卡的按那张卡列一次，还没有的（或卡停用了的）按价目项目列；先后照菜品管理；下架的不列', () => {
      const pool = emenuDishPool(data(items, dishes), []);
      expect(pool.map((e) => e.key)).toEqual(['d10', 'i3', 'd11', 'i5', 'i6']);
      expect(pool[0]).toMatchObject({ kind: 'dish', id: 10, prices: [8800, 4800], periods: ['lunch', 'dinner'], inPeriod: true });
      expect(pool[1]).toMatchObject({ kind: 'item', id: 3, name: '龙虾班尼迪蛋', prices: [1003], periods: ['breakfast'] });
      expect(pool[2]).toMatchObject({ kind: 'dish', id: 11, periods: null });
      // 分类全天：都算在
      expect(pool.every((e) => e.inPeriod)).toBe(true);
    });
    await step('按分类的餐段筛：只有午餐的分类列午餐卖的与全天的；晚餐的分类里有夜宵的菜', () => {
      const lunch = emenuDishPool(data(items, dishes), ['lunch']);
      expect(searchDishPool(lunch, '', 'period').map((e) => e.key)).toEqual(['d10', 'd11']);
      expect(searchDishPool(lunch, '', 'all').map((e) => e.key)).toEqual(['d10', 'i3', 'd11', 'i5', 'i6']);
      const dinner = emenuDishPool(data(items, dishes), ['dinner']);
      expect(searchDishPool(dinner, '', 'period').map((e) => e.key)).toEqual(['d10', 'd11', 'i6']);
      const breakfast = emenuDishPool(data(items, dishes), ['breakfast']);
      expect(searchDishPool(breakfast, '', 'period').map((e) => e.key)).toEqual(['i3', 'd11', 'i5']);
    });
    await step('菜品管理新上架一道（还没配图文）：直接出现在菜池里', () => {
      const before = emenuDishPool(data(items, dishes), ['lunch']);
      const after = emenuDishPool(data([...items, item(7, '黑椒牛仔骨', { salePeriods: ['lunch', 'dinner'] })], dishes), ['lunch']);
      expect(before.find((e) => e.name === '黑椒牛仔骨')).toBeUndefined();
      expect(searchDishPool(after, '牛仔骨', 'period')).toMatchObject([{ key: 'i7', kind: 'item', inPeriod: true }]);
    });
    await step('名称搜索：中文名、英文名、菜品管理里的名称（规格）都认，不分大小写，几个词都要有', () => {
      const pool = emenuDishPool(data(items, dishes), []);
      expect(searchDishPool(pool, '溪鳗', 'all').map((e) => e.key)).toEqual(['d10']);
      expect(searchDishPool(pool, '小份', 'all').map((e) => e.key)).toEqual(['d10']);
      expect(searchDishPool(pool, 'pu-ERH', 'all').map((e) => e.key)).toEqual(['d11']);
      expect(searchDishPool(pool, '  砂锅   大份 ', 'all').map((e) => e.key)).toEqual(['d10']);
      expect(searchDishPool(pool, '砂锅 普洱', 'all')).toEqual([]);
      expect(searchDishPool(pool, '班尼迪', 'all').map((e) => e.key)).toEqual(['i3']);
    });
    await step('菜品理顺第 2 批（LS11）：拼音首字母、SKU 编码也认；带小图、出品口 · 编码', () => {
      const coded = items.map((i) => (i.id === 3 ? { ...i, code: 'CY-0003', imageUrl: '/api/emenu/images/7' } : i.id === 1 ? { ...i, code: 'CY-0001' } : i));
      const pool = emenuDishPool(data(coded, dishes), []);
      expect(searchDishPool(pool, 'lxbndd', 'all').map((e) => e.key)).toEqual(['i3']);
      expect(searchDishPool(pool, 'sgjxm', 'all').map((e) => e.key)).toEqual(['d10']);
      expect(searchDishPool(pool, 'cy-0003', 'all').map((e) => e.key)).toEqual(['i3']);
      expect(searchDishPool(pool, 'CY-0001', 'all').map((e) => e.key)).toEqual(['d10']);
      expect(pool.find((e) => e.key === 'i3')).toMatchObject({ imageUrl: '/api/emenu/images/7', detail: '厨房 · CY-0003' });
      // 几个规格合一张卡的：第二行写几个规格
      expect(pool.find((e) => e.key === 'd10')).toMatchObject({ detail: '厨房 · 2 个规格' });
    });
  });
});

// 选了「还没配图文」的菜要等服务端建图文：建好以后按「现在」的草稿放（PR #514 审查 P1：原来按点的时候那一份放，等的时候在别处的改动被盖掉）
describe('建好图文以后放进位置：按现在的草稿放', () => {
  const crop = { x: 0.5, y: 0.5, zoom: 1.5 };
  const [first, second] = cropSlots('duo_row').map((x) => ({ key: x.key, dish: x.dish }));
  const page = (o: Partial<EmenuPageAdmin> = {}): EmenuPageAdmin => ({ layout: 'duo_row', title: '', titleEn: '', dishIds: [], crops: {}, ...o });

  test('更换菜品时核对页面和位置', async ({ step }) => {
    await step('换一个位置的菜：末尾空着的去掉，原来那道菜的裁切不要了、别的位置的留着', () => {
      expect(first?.dish).toBe(0);
      expect(second?.dish).toBe(1);
      const p = page({ dishIds: [5, 6], crops: { [first!.key]: crop, [second!.key]: crop } });
      expect(withDishAt(p, 0, 9)).toMatchObject({ dishIds: [9, 6], crops: { [second!.key]: crop } });
      expect(withDishAt(p, 1, null)).toMatchObject({ dishIds: [5], crops: { [first!.key]: crop } });
      expect(withDishAt(page(), 1, 7).dishIds).toEqual([null, 7]);
    });
    await step('等的时候别的页改了、加了页：照现在的草稿放，别的改动都留着', () => {
      const target = page({ dishIds: [5] });
      const other = page({ title: '原来' });
      const at = { categoryId: 1, page: 0, slot: 1, snapshot: target };
      // 等的时候：第 2 页改了小标题，又加了一页
      const now = { id: 1, version: 3, pages: [target, { ...other, title: '等的时候改的' }, page({ layout: 'cover' })] };
      const placed = placePendingDish(now, at, 42);
      expect(placed?.pages.map((p) => p.title)).toEqual(['', '等的时候改的', '']);
      expect(placed?.pages).toHaveLength(3);
      expect(placed?.pages[0]?.dishIds).toEqual([5, 42]);
      expect(placed?.version).toBe(3);
    });
    await step('那一页等的时候被挪走、删掉、改过，或者已经换了分类：不放', () => {
      const target = page({ dishIds: [5] });
      const other = page({ dishIds: [5] });
      const at = { categoryId: 1, page: 0, slot: 1, snapshot: target };
      expect(placePendingDish({ id: 1, pages: [other, target] }, at, 42)).toBeNull(); // 挪到第 2 页，第 1 页恰好长得一样也不放
      expect(placePendingDish({ id: 1, pages: [] }, at, 42)).toBeNull(); // 删了
      expect(placePendingDish({ id: 1, pages: [{ ...target, dishIds: [5, 8] }] }, at, 42)).toBeNull(); // 这个位置等的时候已经选了别的
      expect(placePendingDish({ id: 2, pages: [target] }, at, 42)).toBeNull(); // 换了分类
      expect(placePendingDish(null, at, 42)).toBeNull();
    });
  });
});
