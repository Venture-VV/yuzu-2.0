// 菜品理顺第 4d 批（店主 2026-12-13 LS4，docs/DISH_UNIFY.md 第 6 节）：零点菜品里同一处、同名、同价写在几节里的是一道菜。
//   · 价目表导入切换生效只建一道，售卖餐段是那几节合起来；同名不同价的照旧各建一道；
//   · 菜品管理改价、改名、上下架、删除，几项一起改，导出再导回来、再切换生效还是一道；
//   · 以后又多写在一节里（同价）：不另建，售卖餐段补上那一餐；
//   · 要清理的菜：跟着的几项不另列，删菜时一起删；
//   · 对接菜的那一项（写在前面那节的）以后删了、跟着的还在：还是原来那道菜（编号不变，加料、成本卡、次卡照旧对得上）。
// 全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { test } from './steps';
import { slotKey } from '../src/shared/dining';
import type { DishCleanupList, DishesBoard, DishRow } from '../src/shared/dishes';
import { dishImportChanges, dishSectionsPeriods, dishTwinKey, widenedSalePeriods, type PriceCatalogEntry, type PriceCatalogOverview, type PriceImportPreview } from '../src/shared/price-catalog';
import { priceSheet, priceWorkbook, type Row } from './price-workbook';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;

type Entry = PriceCatalogEntry & { id: number; version: number };
const HEAD: Row = ['序号', '菜品分类', '菜品名称', '售价', '单位'];
const lunch = (...rows: Row[]): Row[] => [['午餐自助零点菜品'], HEAD, ...rows];
const dinner = (...rows: Row[]): Row[] => [['晚餐自助零点菜品'], HEAD, ...rows];
const breakfast = (...rows: Row[]): Row[] => [['早餐自助零点菜品'], HEAD, ...rows];
const book = (rows: Row[]) => priceWorkbook({ 零点菜品价格: priceSheet('零点菜品价格', rows) });

const importAndActivate = async (xlsxBase64: string) => {
  const p = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/import/preview', { fileName: 'dish.xlsx', xlsxBase64, sheet: 'dish' });
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  const imp = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/import', {
    fileName: 'dish.xlsx',
    xlsxBase64,
    sheet: 'dish',
    previewDigest: (p.body as PriceImportPreview & { digest: string }).digest,
    title: '合成零点',
    opKey: randomUUID(),
  });
  expect(imp.status, JSON.stringify(imp.body)).toBe(201);
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/activate', { draftId: imp.body.id, opKey: randomUUID(), countReason: '用例：只有零点菜品' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const overview = async () => (await api(ctx.app, ctx.owner, 'GET', '/api/admin/price-catalog')).body as PriceCatalogOverview;
const activeEntries = async (name: string) =>
  ((await api(ctx.app, ctx.owner, 'GET', `/api/admin/price-catalog/sets/${(await overview()).active!.id}`)).body as { entries: Entry[] }).entries.filter((e) => e.sheet === 'dish' && e.name === name);
const exportAndActivate = async () => {
  const xlsx = await ctx.app.inject({ method: 'GET', url: `/api/admin/price-catalog/sets/${(await overview()).active!.id}/export-sheets?sheet=dish`, headers: { cookie: ctx.owner } });
  expect(xlsx.statusCode).toBe(200);
  await importAndActivate(xlsx.rawPayload.toString('base64'));
};
const board = async () => (await api(ctx.app, ctx.owner, 'GET', '/api/dining/dishes')).body as DishesBoard;
const dishes = async (name: string) => (await board()).dishes.filter((d) => d.name === name && !d.deleted);
const only = async (name: string): Promise<DishRow> => {
  const list = await dishes(name);
  expect(list.map((d) => d.name)).toEqual([name]);
  return list[0]!;
};
const ok = (r: { status: number; body: unknown }) => expect(r.status, JSON.stringify(r.body)).toBe(200);

beforeAll(async () => {
  ctx = await setup();
  const [st] = await ctx.sql<{ id: number }[]>`INSERT INTO kitchen_stations (name) VALUES ('合成面档') RETURNING id`;
  ok(await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/group-stations', { groupStations: { 'restaurant:餐饮': Number(st!.id) } }));
});
afterAll(async () => ctx?.close());

describe('同名同价的几项是一道菜（规则）', () => {
  it('同一处、同名（不管空格大小写）、同价才算；餐段合起来，只加不减', () => {
    const e = (section: string, name: string, priceCents: number) => ({ sheet: 'dish' as const, section, name, priceMode: 'single' as const, priceCents, price2Cents: null });
    expect(dishTwinKey(e('午餐', '炸酱面', 2800))).toBe(dishTwinKey(e('晚餐', ' 炸酱 面', 2800)));
    expect(dishTwinKey(e('午餐', '炸酱面', 2800))).not.toBe(dishTwinKey(e('晚餐', '炸酱面', 3200)));
    expect(dishTwinKey(e('午餐', '柠檬茶', 1800))).not.toBe(dishTwinKey(e('水吧', '柠檬茶', 1800)));
    expect(dishTwinKey({ ...e('午餐', '炸酱面', 2800), sheet: 'store' as never })).toBeNull();
    expect(dishSectionsPeriods(['晚餐', '午餐'])).toEqual(['lunch', 'dinner']);
    expect(dishSectionsPeriods(['午餐', '2楼零点'])).toBeNull();
    expect(widenedSalePeriods(['lunch'], ['早餐'])).toEqual(['breakfast', 'lunch']);
    expect(widenedSalePeriods(['lunch', 'dinner'], ['晚餐'])).toBeNull();
    expect(widenedSalePeriods(['lunch'], ['2楼零点'])).toEqual(['all']);
    expect(widenedSalePeriods(null, ['早餐'])).toBeNull();
    expect(widenedSalePeriods(['all'], ['早餐'])).toBeNull();
  });
});

describe('导入菜品表的变更清单（第 4b 批）：一道菜只列一行', () => {
  const e = (section: string, name: string, priceCents: number, active = true) =>
    ({
      sheet: 'dish',
      kind: 'dish',
      section,
      category: '面食',
      name,
      priceMode: 'single',
      priceCents,
      price2Cents: null,
      variants: [],
      active,
      orderable: true,
      sortOrder: 1,
    }) as unknown as PriceCatalogEntry;

  it('新菜写在两节只算一道新增；原来的菜多写一节、少写一节都不算；两节一起改价算一道', () => {
    const base = [e('午餐', '甲', 1000), e('午餐', '乙', 1000), e('晚餐', '乙', 1000), e('午餐', '丙', 1000), e('晚餐', '丙', 1000)];
    const incoming = [e('午餐', '甲', 1000), e('晚餐', '甲', 1000), e('午餐', '乙', 1200), e('晚餐', '乙', 1200), e('午餐', '丙', 1000), e('午餐', '丁', 800), e('晚餐', '丁', 800)];
    expect(dishImportChanges(base, incoming).map((c) => `${c.change}:${c.name}:${c.section}`)).toEqual(['added:丁:午餐', 'price:乙:午餐']);
  });
});

test('价目表导入：同名同价写在几节里只建一道', async ({ step }) => {
  await step('午餐、晚餐都写了同价的「合成炸酱面」：一道菜、午餐晚餐都卖；同名不同价的各建一道', async () => {
    await importAndActivate(
      book([...lunch([1, '面食', '合成炸酱面', 28, '碗'], [2, '面食', '合成牛肉面', 38, '碗']), ...dinner([1, '面食', '合成炸酱面', 28, '碗'], [2, '面食', '合成牛肉面', 42, '碗'])]),
    );
    expect(await only('合成炸酱面')).toMatchObject({ active: true, salePeriods: ['lunch', 'dinner'] });
    const beef = await dishes('合成牛肉面');
    expect(beef.map((d) => d.salePeriods).sort()).toEqual([['dinner'], ['lunch']]);
    // 导出再导回来、再切换生效：还是一道
    await exportAndActivate();
    expect((await dishes('合成炸酱面')).length).toBe(1);
  });
  await step('菜品管理改价：两项一起改；再切换生效还是一道', async () => {
    const d = await only('合成炸酱面');
    ok(
      await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${d.id}/price`, {
        clientKey: randomUUID(),
        prices: { standard: 3000 },
        expected: Object.fromEntries(d.prices.map((p) => [p.tier, p.price])),
        rev: d.rev,
        reason: '用例：涨价',
      }),
    );
    expect((await activeEntries('合成炸酱面')).map((e) => [e.section, e.priceCents]).sort()).toEqual([
      ['午餐', 3000],
      ['晚餐', 3000],
    ]);
    await exportAndActivate();
    expect(await only('合成炸酱面')).toMatchObject({ salePeriods: ['lunch', 'dinner'] });
  });
  await step('菜品管理下架、上架：两项一起停用、启用', async () => {
    const d = await only('合成炸酱面');
    ok(await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${d.id}/active`, { clientKey: randomUUID(), active: false, rev: d.rev }));
    expect((await activeEntries('合成炸酱面')).map((e) => e.active)).toEqual([false, false]);
    const off = await only('合成炸酱面');
    ok(await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${off.id}/active`, { clientKey: randomUUID(), active: true, rev: off.rev }));
    expect((await activeEntries('合成炸酱面')).map((e) => e.active)).toEqual([true, true]);
    await exportAndActivate();
    expect(await only('合成炸酱面')).toMatchObject({ active: true, salePeriods: ['lunch', 'dinner'] });
  });
  await step('菜品管理改名：两项一起改名，再切换生效还是一道', async () => {
    const d = await only('合成炸酱面');
    ok(
      await api(ctx.app, ctx.owner, 'PUT', `/api/dining/dishes/${d.id}`, {
        clientKey: randomUUID(),
        rev: d.rev,
        name: '合成老北京炸酱面',
        category: d.category,
        slot: slotKey(d),
        stationId: d.stationId,
        imageId: d.imageId,
        methods: d.methods,
        addons: d.addons.map((a) => a.itemId),
        combo: d.combo.map((c) => ({ itemId: c.itemId, quantity: c.quantity })),
      }),
    );
    expect((await activeEntries('合成老北京炸酱面')).length).toBe(2);
    expect((await activeEntries('合成炸酱面')).length).toBe(0);
    await exportAndActivate();
    expect(await only('合成老北京炸酱面')).toMatchObject({ active: true, salePeriods: ['lunch', 'dinner'] });
    expect(await dishes('合成炸酱面')).toEqual([]);
  });
  await step('以后又写在早餐里（同价）：不另建，售卖餐段补上早餐', async () => {
    await importAndActivate(
      book([
        ...breakfast([1, '面食', '合成老北京炸酱面', 30, '碗']),
        ...lunch([1, '面食', '合成老北京炸酱面', 30, '碗'], [2, '面食', '合成牛肉面', 38, '碗']),
        ...dinner([1, '面食', '合成老北京炸酱面', 30, '碗'], [2, '面食', '合成牛肉面', 42, '碗']),
      ]),
    );
    expect(await only('合成老北京炸酱面')).toMatchObject({ active: true, salePeriods: ['breakfast', 'lunch', 'dinner'] });
  });
  await step('下架以后在「要清理的菜」里：跟着的几项不另列；删了以后三项都标删除，再切换生效也不建回来', async () => {
    const d = await only('合成老北京炸酱面');
    ok(await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${d.id}/active`, { clientKey: randomUUID(), active: false, rev: d.rev }));
    const list = (await api(ctx.app, ctx.owner, 'GET', '/api/dining/dishes/cleanup')).body as DishCleanupList;
    expect(list.rows.filter((r) => r.name === '合成老北京炸酱面').map((r) => r.kind)).toEqual(['dish']);
    const row = list.rows.find((r) => r.name === '合成老北京炸酱面')!;
    ok(await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes/cleanup', { clientKey: randomUUID(), dishes: [{ id: row.id, rev: row.rev }], entries: [] }));
    expect(await activeEntries('合成老北京炸酱面')).toEqual([]);
    await exportAndActivate();
    expect(await dishes('合成老北京炸酱面')).toEqual([]);
  });
});

test('对接菜的那一项没了、跟着的还在', async ({ step }) => {
  await step('午餐那一行删了、晚餐还在：还是原来那道菜；同时改了价也是那一道', async () => {
    await importAndActivate(
      book([...lunch([1, '面食', '合成酸辣粉', 18, '碗'], [2, '面食', '合成凉皮', 12, '份']), ...dinner([1, '面食', '合成酸辣粉', 18, '碗'], [2, '面食', '合成凉皮', 12, '份'])]),
    );
    const noodle = await only('合成酸辣粉');
    const cold = await only('合成凉皮');
    await importAndActivate(book([...dinner([1, '面食', '合成酸辣粉', 18, '碗'], [2, '面食', '合成凉皮', 14, '份'])]));
    expect(await only('合成酸辣粉')).toMatchObject({ id: noodle.id, active: true });
    expect(await only('合成凉皮')).toMatchObject({ id: cold.id, active: true, prices: [{ tier: 'standard', price: 1400 }] });
    // 再导出导回来、再切换生效：还是那一道
    await exportAndActivate();
    expect((await only('合成酸辣粉')).id).toBe(noodle.id);
  });
  await step('剩下同名的几行价不一样：接到与这道菜现在的价一样的那行，别的另建', async () => {
    await importAndActivate(book([...lunch([1, '面食', '合成拌面', 10, '碗']), ...dinner([1, '面食', '合成拌面', 10, '碗'])]));
    const before = await only('合成拌面');
    await importAndActivate(book([...breakfast([1, '面食', '合成拌面', 12, '碗']), ...dinner([1, '面食', '合成拌面', 10, '碗'])]));
    const now = await dishes('合成拌面');
    expect(now.map((d) => [d.id === before.id, d.prices[0]!.price]).sort()).toEqual([
      [false, 1200],
      [true, 1000],
    ]);
  });
});
