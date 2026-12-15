// 菜品理顺第 4a 批（店主 2026-12-13 LS7、LS8、LS9 与「上下架写回」，docs/DISH_UNIFY.md 第 6 节）：
//   · 零点菜品多认「水吧」「果吧」两节（分段标题「水吧……」「果吧……」或带「菜品」）；导出成「水吧零点菜品」「果吧零点菜品」，导回来一样；
//   · 价目表新建的菜按节归位：水吧、果吧两节在那一处，分类与那一处的小类同名的用它、不然第一个小类；早餐、午餐、晚餐三节按那一餐卖；
//     挂小类的默认档口；小类没设默认档口的成草稿「缺出品档口」、先不上架，再切换生效也不把它上架；设好默认档口就能上架；
//   · 菜品管理上架、下架（一道、成批）写回生效中的价目表那一项（草稿里同名键、跟原来一样的一起改），切换生效不再把下架的菜上架；
//   · 以新表为准只换新表写到的那几处：只导餐厅那几节时水吧、果吧的条目照原样带过来、菜一道不动；只导水吧时「覆盖餐厅原有的菜」不起作用。
// 全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { test } from './steps';
import type { DishesBoard } from '../src/shared/dishes';
import { carriedDishEntries, type PriceCatalogEntry, type PriceCatalogOverview, type PriceCatalogSet, type PriceImportPreview } from '../src/shared/price-catalog';
import { priceSheet, priceWorkbook, type Row } from './price-workbook';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;
let hot = 0;
let bar = 0;

type Entry = PriceCatalogEntry & { id: number; version: number };
const HEAD: Row = ['序号', '菜品分类', '菜品名称', '售价', '单位'];
const BREAKFAST: Row[] = [['早餐自助零点菜品'], HEAD, [1, '生滚粥', '合成牛肉粥', 38, '份']];
const LUNCH: Row[] = [['午餐自助零点菜品'], HEAD, [1, '中式零点', '合成乳鸽', 168, '位']];
// 「水吧饮品」不带「菜品」两个字也认（以「水吧」开头）
const WATER: Row[] = [['水吧饮品'], HEAD, [1, '手作饮料', '合成柠檬茶', 28, '杯'], [2, '糖水', '合成双皮奶', 22, '碗'], [3, '特调', '合成气泡水', 18, '杯']];
const FRUIT: Row[] = [['果吧零点菜品'], HEAD, [1, '鲜果', '合成果盘', 58, '份']];
const book = (rows: Row[]) => priceWorkbook({ 零点菜品价格: priceSheet('零点菜品价格', rows) });

const preview = async (xlsxBase64: string) => {
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/import/preview', { fileName: 'dish.xlsx', xlsxBase64, sheet: 'dish' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as PriceImportPreview & { digest: string };
};
const importDishes = async (xlsxBase64: string, extra: Record<string, unknown> = {}) => {
  const p = await preview(xlsxBase64);
  const imp = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/import', {
    fileName: 'dish.xlsx',
    xlsxBase64,
    sheet: 'dish',
    previewDigest: p.digest,
    title: '合成零点',
    opKey: randomUUID(),
    ...extra,
  });
  expect(imp.status, JSON.stringify(imp.body)).toBe(201);
  return imp.body as PriceCatalogSet & { replaceDishes?: boolean };
};
const activate = async (draftId: number) => {
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/activate', { draftId, opKey: randomUUID(), countReason: '用例：只有零点菜品' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const overview = async () => (await api(ctx.app, ctx.owner, 'GET', '/api/admin/price-catalog')).body as PriceCatalogOverview;
const entries = async (setId: number) => ((await api(ctx.app, ctx.owner, 'GET', `/api/admin/price-catalog/sets/${setId}`)).body as { entries: Entry[] }).entries.filter((e) => e.sheet === 'dish');
const activeEntry = async (name: string) => (await entries((await overview()).active!.id)).find((e) => e.name === name);
const board = async () => (await api(ctx.app, ctx.owner, 'GET', '/api/dining/dishes')).body as DishesBoard;
const dish = async (name: string) => {
  const d = (await board()).dishes.find((x) => x.name === name && !x.deleted);
  if (!d) throw new Error(`菜品表里没有「${name}」`);
  return d;
};
const setActive = async (name: string, active: boolean) => {
  const d = await dish(name);
  return api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${d.id}/active`, { clientKey: randomUUID(), active, rev: d.rev });
};
const setGroupStations = async (groupStations: Record<string, number>) => {
  const r = await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/group-stations', { groupStations });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};

beforeAll(async () => {
  ctx = await setup();
  const [a] = await ctx.sql<{ id: number }[]>`INSERT INTO kitchen_stations (name) VALUES ('合成热菜') RETURNING id`;
  const [b] = await ctx.sql<{ id: number }[]>`INSERT INTO kitchen_stations (name) VALUES ('合成水吧台') RETURNING id`;
  hot = Number(a!.id);
  bar = Number(b!.id);
  // 「餐厅 · 餐饮」「水吧 · 手作饮料」设了默认档口；「水吧 · 糖水」与果吧没设
  await setGroupStations({ 'restaurant:餐饮': hot, 'water:手作饮料': bar });
});
afterAll(async () => ctx?.close());

describe('零点菜品认水吧、果吧两节', () => {
  it('预览：水吧、果吧两节照表读出来，不算项数对不上', async () => {
    const p = await preview(book([...BREAKFAST, ...LUNCH, ...WATER, ...FRUIT]));
    const of = (name: string) => p.entries.find((e) => e.name === name)!;
    expect(of('合成柠檬茶')).toMatchObject({ section: '水吧', category: '手作饮料', priceCents: 2800 });
    expect(of('合成气泡水')).toMatchObject({ section: '水吧', category: '特调' });
    expect(of('合成果盘')).toMatchObject({ section: '果吧', category: '鲜果', priceCents: 5800 });
    const dishCount = p.counts.find((c) => c.sheet === 'dish')!;
    expect(dishCount.parts.find((x) => x.name === '水吧')).toEqual({ name: '水吧', expected: 3, actual: 3 });
    expect(dishCount.parts.find((x) => x.name === '果吧')).toEqual({ name: '果吧', expected: 1, actual: 1 });
  });
});

test('价目表新建的菜按节归位', async ({ step }) => {
  await step('出品口、小类、售卖餐段照节定；挂小类的默认档口；没设默认档口的成草稿、先不上架', async () => {
    await activate((await importDishes(book([...BREAKFAST, ...LUNCH, ...WATER, ...FRUIT]))).id);
    expect(await dish('合成牛肉粥')).toMatchObject({ outlet: 'restaurant', group: '餐饮', stationId: hot, salePeriods: ['breakfast'], active: true });
    expect((await dish('合成牛肉粥')).draft ?? []).toEqual([]);
    expect(await dish('合成乳鸽')).toMatchObject({ outlet: 'restaurant', salePeriods: ['lunch'], active: true });
    expect(await dish('合成柠檬茶')).toMatchObject({ outlet: 'water', group: '手作饮料', stationId: bar, active: true });
    expect((await dish('合成柠檬茶')).salePeriods ?? null).toBeNull();
    // 分类「特调」不是水吧的小类：放进水吧的第一个小类
    expect(await dish('合成气泡水')).toMatchObject({ outlet: 'water', group: '手作饮料', active: true });
    // 「水吧 · 糖水」、果吧没设默认档口：草稿「缺出品档口」、先不上架
    expect(await dish('合成双皮奶')).toMatchObject({ outlet: 'water', group: '糖水', active: false, draft: ['出品档口'] });
    expect(await dish('合成果盘')).toMatchObject({ outlet: 'fruit', active: false, draft: ['出品档口'] });
  });
  await step('草稿的菜：再切换生效一次也不上架；补齐以前不能上架；设好小类的默认档口就能上架，价目表那一项照旧在用', async () => {
    await activate((await importDishes(book([...BREAKFAST, ...LUNCH, ...WATER, ...FRUIT]))).id);
    expect((await dish('合成双皮奶')).active).toBe(false);
    const early = await setActive('合成双皮奶', true);
    expect(early.status).toBe(422);
    expect(early.body.error.code).toBe('DISH_DRAFT');
    await setGroupStations({ 'restaurant:餐饮': hot, 'water:手作饮料': bar, 'water:糖水': bar });
    expect((await dish('合成双皮奶')).draft ?? []).toEqual([]);
    const on = await setActive('合成双皮奶', true);
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect((await dish('合成双皮奶')).active).toBe(true);
    expect((await activeEntry('合成双皮奶'))!.active).toBe(true);
  });
});

test('菜品管理上架、下架写回价目表', async ({ step }) => {
  await step('下架一道：生效中那一项停用、草稿里同名的一起停用，留痕「菜品管理下架」；草稿切换生效后这道菜还是下架的', async () => {
    const draft = await importDishes(book([...BREAKFAST, ...LUNCH, ...WATER, ...FRUIT]));
    const off = await setActive('合成柠檬茶', false);
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect((await activeEntry('合成柠檬茶'))!.active).toBe(false);
    expect((await entries(draft.id)).find((e) => e.name === '合成柠檬茶')!.active).toBe(false);
    const [log] = await ctx.sql<{ action: string; reason: string }[]>`
      SELECT action, reason FROM price_catalog_changes WHERE entry_name = '合成柠檬茶' ORDER BY id DESC LIMIT 1`;
    expect(log).toEqual({ action: 'deactivate', reason: '菜品管理下架' });
    await activate(draft.id);
    expect((await dish('合成柠檬茶')).active).toBe(false);
    // 上架：那一项跟着开回来
    const on = await setActive('合成柠檬茶', true);
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect((await activeEntry('合成柠檬茶'))!.active).toBe(true);
  });
  await step('成批下架、上架：每一道对接的那一项都跟着改', async () => {
    const pick = await Promise.all(['合成牛肉粥', '合成乳鸽'].map(dish));
    const bulk = (active: boolean, revs: string[]) => api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes/active-bulk', { clientKey: randomUUID(), ids: pick.map((d) => d.id), revs, active });
    const off = await bulk(
      false,
      pick.map((d) => d.rev),
    );
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    for (const name of ['合成牛肉粥', '合成乳鸽']) expect((await activeEntry(name))!.active).toBe(false);
    const now = await Promise.all(['合成牛肉粥', '合成乳鸽'].map(dish));
    const on = await bulk(
      true,
      now.map((d) => d.rev),
    );
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    for (const name of ['合成牛肉粥', '合成乳鸽']) expect((await activeEntry(name))!.active).toBe(true);
  });
});

test('以新表为准只换新表写到的那几处', async ({ step }) => {
  await step('只导餐厅那几节：水吧、果吧的条目照原样带过来（编码不变），菜一道不动；餐厅表里没有的停用', async () => {
    const before = await entries((await overview()).active!.id);
    const draft = await importDishes(book([...BREAKFAST, [2, null, '合成虾饺', 32, '笼']]));
    const got = await entries(draft.id);
    for (const name of ['合成柠檬茶', '合成双皮奶', '合成气泡水', '合成果盘']) {
      const was = before.find((e) => e.name === name)!;
      expect(
        got.find((e) => e.name === name),
        name,
      ).toMatchObject({ section: was.section, category: was.category, priceCents: was.priceCents, itemCode: was.itemCode });
    }
    expect(got.some((e) => e.name === '合成乳鸽')).toBe(false);
    await activate(draft.id);
    for (const name of ['合成柠檬茶', '合成双皮奶', '合成气泡水']) expect((await dish(name)).active, name).toBe(true);
    expect((await dish('合成果盘')).active).toBe(false); // 原来就是草稿，照旧
    expect((await dish('合成乳鸽')).active).toBe(false);
    expect(await dish('合成虾饺')).toMatchObject({ outlet: 'restaurant', salePeriods: ['breakfast'], active: true });
  });
  await step('只导水吧、勾了「覆盖餐厅原有的菜」：不覆盖，餐厅原有的菜照旧在卖；餐厅的条目照原样带过来', async () => {
    const [own] = await ctx.sql<{ id: number }[]>`
      INSERT INTO service_items (name, category, price, station_id, dining_outlet, dining_group) VALUES ('合成手工菜', '餐饮', 4200, ${hot}, 'restaurant', '餐饮') RETURNING id`;
    const draft = await importDishes(book(WATER), { replaceDishes: true });
    const [row] = await ctx.sql<{ replaceDishes: boolean }[]>`SELECT replace_dishes FROM price_catalog_sets WHERE id = ${draft.id}`;
    expect(row!.replaceDishes).toBe(false);
    expect((await entries(draft.id)).some((e) => e.name === '合成虾饺')).toBe(true);
    await activate(draft.id);
    const [mine] = await ctx.sql<{ active: boolean }[]>`SELECT active FROM service_items WHERE id = ${own!.id}`;
    expect(mine!.active).toBe(true);
    expect((await dish('合成虾饺')).active).toBe(true);
  });
  await step('带过来的排在新表后面、各节先后不变；新表一项零点菜品都没有时原来的全部带过来', () => {
    const e = (section: string, sortOrder: number) => ({ sheet: 'dish' as const, section, sortOrder });
    const base = [e('早餐', 1), e('水吧', 3), e('水吧', 2), e('果吧', 4), { sheet: 'store' as const, section: '门票', sortOrder: 1 }];
    expect(carriedDishEntries(base, [e('午餐', 1), e('午餐', 5)])).toEqual([e('水吧', 6), e('水吧', 7), e('果吧', 8)]);
    expect(carriedDishEntries(base, []).map((x) => x.section)).toEqual(['早餐', '水吧', '水吧', '果吧']);
  });
});

describe('导出、导回', () => {
  it('导出成「水吧零点菜品」「果吧零点菜品」两节，导回来每一项都一样', async () => {
    const active = (await overview()).active!;
    const xlsx = await ctx.app.inject({ method: 'GET', url: `/api/admin/price-catalog/sets/${active.id}/export-sheets?sheet=dish`, headers: { cookie: ctx.owner } });
    expect(xlsx.statusCode).toBe(200);
    const back = await preview(xlsx.rawPayload.toString('base64'));
    const key = (x: Pick<PriceCatalogEntry, 'section' | 'category' | 'name' | 'priceCents'>) => `${x.section}|${x.category}|${x.name}|${x.priceCents}`;
    const live = (await entries(active.id))
      .filter((x) => x.active)
      .map(key)
      .sort();
    expect(
      back.entries
        .filter((x) => x.sheet === 'dish')
        .map(key)
        .sort(),
    ).toEqual(live);
    expect(live.some((k) => k.startsWith('水吧|'))).toBe(true);
  });
});

describe('成批上架草稿的菜（Codex 审查 c4392a3 的 P1）', () => {
  it('设好默认档口、成批上架：草稿标记一起去掉，再切换生效也照旧在卖', async () => {
    const fruitBar = Number((await ctx.sql<{ id: number }[]>`INSERT INTO kitchen_stations (name) VALUES ('合成果吧台') RETURNING id`)[0]!.id);
    await setGroupStations({ 'restaurant:餐饮': hot, 'water:手作饮料': bar, 'water:糖水': bar, fruit: fruitBar });
    const d = await dish('合成果盘');
    expect(d.active).toBe(false);
    const [had] = await ctx.sql<{ has: boolean }[]>`SELECT (value ? ${String(d.id)}) AS has FROM settings WHERE key = 'dish_drafts'`;
    expect(had?.has).toBe(true);
    const on = await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes/active-bulk', { clientKey: randomUUID(), ids: [d.id], revs: [d.rev], active: true });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    const [left] = await ctx.sql<{ has: boolean }[]>`SELECT (value ? ${String(d.id)}) AS has FROM settings WHERE key = 'dish_drafts'`;
    expect(left?.has ?? false).toBe(false);
    // 价目表再切换生效一次（零点菜品原样导回来）：照旧在卖
    const active = (await overview()).active!;
    const xlsx = await ctx.app.inject({ method: 'GET', url: `/api/admin/price-catalog/sets/${active.id}/export-sheets?sheet=dish`, headers: { cookie: ctx.owner } });
    await activate((await importDishes(xlsx.rawPayload.toString('base64'))).id);
    expect((await dish('合成果盘')).active).toBe(true);
  });
});
