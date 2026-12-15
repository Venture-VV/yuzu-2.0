// 菜品理顺第 3 批（店主 2026-12-13 LS1、LS5，docs/DISH_UNIFY.md 第 5 节）：在「餐饮 → 菜品管理」里改对接了「全品类价目表」的菜，
// 同一个事务里写回价目表：
//   · 改价：生效中的那一项跟着改、留改价留痕；草稿里同名键的那一项还是原价才跟着改，另定了价的不动、回一句提醒；
//     再整份同步一次价格不变回去；几档价不一样的拒绝（价目表一道菜一个价）；
//   · 改名：生效中与草稿里的那一项一起改名，对接跟着走，整份同步不把名字改回去；改成已有的名字拒绝、两边都不动；
//   · 删除：对接拿掉，生效中与草稿里那一项标删除，切换生效不再把菜建回来；
//   · 单道新增（餐厅的菜）：在生效中的价目表「零点菜品」里加一项（选的那一节，没选的按售卖餐段），对接上；以后改价照样写回；
//     水吧、果吧的菜、没有生效中的价目表时只建菜；
//   · 第二家店：照旧拒绝改本店价目表对接着的菜的价（PRICE_LINKED）。
// 全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import { slotKey } from '../src/shared/dining';
import type { DishRow, DishSaveResult, DishesBoard } from '../src/shared/dishes';
import type { PriceCatalogEntry, PriceCatalogOverview, PriceCatalogSet, PriceImportPreview } from '../src/shared/price-catalog';
import { createStaff } from '../src/server/modules/staff';
import { priceWorkbook } from './price-workbook';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;

type Entry = PriceCatalogEntry & { id: number; version: number };
const importDishes = async (title: string) => {
  const xlsxBase64 = priceWorkbook();
  const p = (await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/import/preview', { fileName: 'dish.xlsx', xlsxBase64, sheet: 'dish' })).body as PriceImportPreview & { digest: string };
  const imp = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/import', { fileName: 'dish.xlsx', xlsxBase64, sheet: 'dish', previewDigest: p.digest, title, opKey: randomUUID() });
  expect(imp.status, JSON.stringify(imp.body)).toBe(201);
  return imp.body as PriceCatalogSet;
};
const activate = async (draftId: number) => {
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/activate', { draftId, opKey: randomUUID(), countReason: '用例：只有零点菜品' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const overview = async () => (await api(ctx.app, ctx.owner, 'GET', '/api/admin/price-catalog')).body as PriceCatalogOverview;
const entries = async (setId: number) => ((await api(ctx.app, ctx.owner, 'GET', `/api/admin/price-catalog/sets/${setId}`)).body as { entries: Entry[] }).entries;
const entryNamed = async (setId: number, name: string) => (await entries(setId)).find((e) => e.name === name && e.sheet === 'dish');
const board = async (token = ctx.owner) => (await api(ctx.app, token, 'GET', '/api/dining/dishes')).body as DishesBoard;
const dishNamed = async (name: string) => {
  const d = (await board()).dishes.find((x) => x.name === name && !x.deleted);
  if (!d) throw new Error(`菜品表里没有「${name}」`);
  return d;
};
const fieldsOf = (d: DishRow) => ({ name: d.name, category: d.category, slot: slotKey(d), stationId: d.stationId, imageId: d.imageId, methods: d.methods, addons: [], combo: [] });
/** 各档的价（分）：接口收的是「标准、专业、优选」三格 */
const tiers = (prices: { tier: string; price: number }[]) => Object.fromEntries(prices.map((p) => [p.tier, p.price]));
const changePrice = (d: DishRow, cents: number, token = ctx.owner) =>
  api<DishSaveResult>(ctx.app, token, 'POST', `/api/dining/dishes/${d.id}/price`, {
    clientKey: randomUUID(),
    prices: tiers(d.prices.map((p) => ({ ...p, price: cents }))),
    expected: tiers(d.prices),
    rev: d.rev,
    reason: '用例调价',
  });
const linkOf = async (itemId: number) => (await ctx.sql<{ entryKey: string }[]>`SELECT entry_key FROM price_catalog_links WHERE item_id = ${itemId}`)[0]?.entryKey ?? null;
/** 整份同步一次（按名称自动对接会照生效中的价目表把对接的价格、名称都写一遍） */
const resync = async () => {
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/links/auto', { opKey: randomUUID() });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};

let activeId: number;

beforeAll(async () => {
  ctx = await setup();
  const [station] = await ctx.sql<{ id: number }[]>`INSERT INTO kitchen_stations (name) VALUES ('合成热菜') RETURNING id`;
  await ctx.sql`INSERT INTO service_items (name, category, price, station_id, dining_outlet, dining_group) VALUES ('合成原有菜', '餐饮', 4800, ${station!.id}, 'restaurant', '餐饮')`;
  await activate((await importDishes('零点菜品')).id);
  activeId = (await overview()).active!.id;
});
afterAll(async () => ctx?.close());

test('改价写回价目表', async ({ step }) => {
  await step('生效中的那一项跟着改、留痕；整份同步不变回去；列表上写明记在哪一节', async () => {
    const d = await dishNamed('生滚牛肉粥');
    expect(d.priceEntry).toMatchObject({ section: '早餐', active: true });
    const before = (await entryNamed(activeId, '生滚牛肉粥'))!;
    expect(before.priceCents).toBe(3800);
    const r = await changePrice(d, 4200);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.dish.price).toBe(4200);
    const after = (await entryNamed(activeId, '生滚牛肉粥'))!;
    expect(after.priceCents).toBe(4200);
    expect(after.version).toBe(before.version + 1);
    const [log] = await ctx.sql<{ action: string; reason: string; priceChanged: boolean }[]>`
      SELECT action, reason, price_changed FROM price_catalog_changes WHERE entry_id = ${after.id} ORDER BY id DESC LIMIT 1`;
    expect(log).toMatchObject({ action: 'update', priceChanged: true });
    expect(log!.reason).toContain('菜品管理改价');
    await resync();
    expect((await dishNamed('生滚牛肉粥')).price).toBe(4200);
  });
  await step('几档价不一样的拒绝；第二家店照旧拒绝', async () => {
    const d = await dishNamed('生滚牛肉粥');
    const two = await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${d.id}/price`, {
      clientKey: randomUUID(),
      prices: { standard: 4200, professional: 3900 },
      expected: tiers(d.prices),
      rev: d.rev,
      reason: '用例两档',
    });
    expect(two.status).toBe(422);
    expect(JSON.stringify(two.body)).toContain('PRICE_LINKED_TIERS');

    const entity = await api(ctx.app, ctx.owner, 'POST', '/api/admin/entities', { name: '分店主体' });
    const storeId = (await api(ctx.app, ctx.owner, 'POST', '/api/admin/stores', { code: 'FD', name: '分店', entityId: entity.body.id })).body.id as number;
    await createStaff(ctx.sql, { username: 'fdmgr', displayName: '分店店总', role: 'store_manager', password: PASSWORD, mustChangePassword: false });
    const [fd] = await ctx.sql<{ id: number }[]>`SELECT id FROM staff WHERE username = 'fdmgr'`;
    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/staff/${fd!.id}/stores`, { storeIds: [storeId] })).status).toBe(200);
    const branch = await login(ctx.app, 'fdmgr');
    const r = await changePrice(d, 5000, branch);
    expect(r.status).toBe(409);
    expect(JSON.stringify(r.body)).toContain('PRICE_LINKED');
    expect((await entryNamed(activeId, '生滚牛肉粥'))!.priceCents).toBe(4200);
  });
  await step('草稿里还是原价的跟着改；另定了价的不动、提醒一句，切换生效以后以草稿为准', async () => {
    const draft = await importDishes('新一版');
    const porridge = (await entryNamed(draft.id, '皮蛋瘦肉粥'))!;
    // 草稿里另定了皮蛋瘦肉粥的价
    const edited = await api(ctx.app, ctx.owner, 'POST', `/api/admin/price-catalog/entries/${porridge.id}`, {
      ...porridge,
      priceCents: 4000,
      version: porridge.version,
      reason: '草稿调价',
      opKey: randomUUID(),
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    // 乳鸽：草稿里还是 168，跟着改
    const pigeon = await changePrice(await dishNamed('玻璃脆皮妙龄乳鸽'), 18800);
    expect(pigeon.status, JSON.stringify(pigeon.body)).toBe(200);
    expect(pigeon.body.note).toBeUndefined();
    expect((await entryNamed(draft.id, '玻璃脆皮妙龄乳鸽'))!.priceCents).toBe(18800);
    // 皮蛋瘦肉粥：草稿里另定了 40，不动，回一句提醒
    const r = await changePrice(await dishNamed('皮蛋瘦肉粥'), 4200);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.note).toContain('草稿');
    expect((await entryNamed(activeId, '皮蛋瘦肉粥'))!.priceCents).toBe(4200);
    expect((await entryNamed(draft.id, '皮蛋瘦肉粥'))!.priceCents).toBe(4000);

    await activate(draft.id);
    activeId = draft.id;
    expect((await dishNamed('玻璃脆皮妙龄乳鸽')).price).toBe(18800);
    expect((await dishNamed('皮蛋瘦肉粥')).price).toBe(4000);
  });
});

test('改名、删除写回价目表', async ({ step }) => {
  await step('改名：生效中的那一项一起改、对接跟着走，整份同步不改回去；同一节同一分类里已有的名字拒绝', async () => {
    const d = await dishNamed('玻璃脆皮妙龄乳鸽');
    const r = await api<DishSaveResult>(ctx.app, ctx.owner, 'PUT', `/api/dining/dishes/${d.id}`, { clientKey: randomUUID(), rev: d.rev, ...fieldsOf(d), name: '脆皮乳鸽' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await entryNamed(activeId, '玻璃脆皮妙龄乳鸽')).toBeUndefined();
    expect((await entryNamed(activeId, '脆皮乳鸽'))!.priceCents).toBe(18800);
    expect(await linkOf(d.id)).toContain('脆皮乳鸽');
    await resync();
    expect((await dishNamed('脆皮乳鸽')).id).toBe(d.id);

    // 改成已有的名字拒绝（菜名全公司不重名，价目表同一节同一分类也不重名），菜与价目表那一项都不动
    const p = await dishNamed('皮蛋瘦肉粥');
    const dup = await api(ctx.app, ctx.owner, 'PUT', `/api/dining/dishes/${p.id}`, { clientKey: randomUUID(), rev: p.rev, ...fieldsOf(p), name: '生滚牛肉粥' });
    expect(dup.status).toBe(409);
    expect((await dishNamed('皮蛋瘦肉粥')).id).toBe(p.id);
    expect((await entries(activeId)).filter((e) => e.name === '生滚牛肉粥')).toHaveLength(1);
  });
  await step('删除：对接拿掉、价目表那一项标删除，切换生效不再把菜建回来', async () => {
    const d = await dishNamed('脆皮乳鸽');
    const r = await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${d.id}/delete`, { clientKey: randomUUID(), rev: d.rev });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await linkOf(d.id)).toBeNull();
    expect(await entryNamed(activeId, '脆皮乳鸽')).toBeUndefined();
    const [row] = await ctx.sql<{ deletedAt: Date | null }[]>`SELECT deleted_at FROM price_catalog_entries WHERE set_id = ${activeId} AND name = '脆皮乳鸽'`;
    expect(row!.deletedAt).not.toBeNull();
    await resync();
    const again = (await board()).dishes.filter((x) => x.name === '脆皮乳鸽' && !x.deleted);
    expect(again).toEqual([]);
  });
});

test('单道新增记进价目表', async ({ step }) => {
  await step('餐厅的菜：在生效中的价目表加一项（选的那一节）、对接上，以后改价照样写回；水吧的菜记进「水吧」那一节', async () => {
    const b = await board();
    expect(b.priceSections).toEqual(['2楼零点', '早餐', '午餐', '晚餐']);
    const stationId = b.stations[0]!.id;
    const make = (name: string, slot: string, extra: Record<string, unknown> = {}) =>
      api<DishSaveResult>(ctx.app, ctx.owner, 'POST', '/api/dining/dishes', {
        clientKey: randomUUID(),
        name,
        category: '餐饮',
        slot,
        stationId,
        imageId: null,
        methods: [],
        addons: [],
        combo: [],
        prices: { standard: 5800 },
        ...extra,
      });
    const r = await make('合成小炒黄牛肉', 'restaurant:餐饮', { priceSection: '晚餐' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const made = (await entryNamed(activeId, '合成小炒黄牛肉'))!;
    expect(made).toMatchObject({ section: '晚餐', priceCents: 5800, active: true });
    expect(made.itemCode).toMatch(/^CP/);
    expect(await linkOf(r.body.dish.id)).not.toBeNull();
    expect((await dishNamed('合成小炒黄牛肉')).priceEntry).toMatchObject({ section: '晚餐' });
    const up = await changePrice(await dishNamed('合成小炒黄牛肉'), 6200);
    expect(up.status, JSON.stringify(up.body)).toBe(200);
    expect((await entryNamed(activeId, '合成小炒黄牛肉'))!.priceCents).toBe(6200);

    const bar = await make('合成柠檬茶', 'water:手作饮料');
    expect(bar.status, JSON.stringify(bar.body)).toBe(201);
    // 菜品理顺第 4 批（LS7）：水吧、果吧在价目表里各占一节，水吧新增的菜也记进去、对接上
    expect(await entryNamed(activeId, '合成柠檬茶')).toMatchObject({ section: '水吧', priceCents: 5800, active: true });
    expect(await linkOf(bar.body.dish.id)).not.toBeNull();
  });
  await step('有导好还没切换的草稿：草稿里同时加一项，草稿切换生效以后这道菜还在价目表里、还对接着', async () => {
    const draft = await importDishes('再一版');
    const b = await board();
    const r = await api<DishSaveResult>(ctx.app, ctx.owner, 'POST', '/api/dining/dishes', {
      clientKey: randomUUID(),
      name: '合成酸汤肥牛',
      category: '餐饮',
      slot: 'restaurant:餐饮',
      stationId: b.stations[0]!.id,
      imageId: null,
      methods: [],
      addons: [],
      combo: [],
      prices: { standard: 6800 },
      priceSection: '午餐',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await entryNamed(activeId, '合成酸汤肥牛')).toMatchObject({ section: '午餐', priceCents: 6800 });
    const inDraft = (await entryNamed(draft.id, '合成酸汤肥牛'))!;
    expect(inDraft).toMatchObject({ section: '午餐', priceCents: 6800, active: true });
    expect(inDraft.itemCode).toBe((await entryNamed(activeId, '合成酸汤肥牛'))!.itemCode);

    await activate(draft.id);
    activeId = draft.id;
    const key = await linkOf(r.body.dish.id);
    expect(key).not.toBeNull();
    const d = await dishNamed('合成酸汤肥牛');
    expect(d).toMatchObject({ price: 6800, active: true });
    expect(d.priceEntry).toMatchObject({ section: '午餐' });
  });
});

test('别处不再改菜（第 3b 批，LS1）', async ({ step }) => {
  await step('生效中价目表：对接了菜的零点菜品不能改、停用，零点菜品不能新增；没对接菜的、草稿里的照旧能改', async () => {
    const linked = (await entryNamed(activeId, '皮蛋瘦肉粥'))!;
    const edit = await api(ctx.app, ctx.owner, 'POST', `/api/admin/price-catalog/entries/${linked.id}`, { ...linked, priceCents: 9900, opKey: randomUUID() });
    expect(edit.status).toBe(422);
    expect(edit.body.error.code).toBe('PRICE_DISH_IN_DISHES');
    const off = await api(ctx.app, ctx.owner, 'POST', `/api/admin/price-catalog/entries/${linked.id}/active`, { version: linked.version, active: false, opKey: randomUUID() });
    expect(off.body.error.code).toBe('PRICE_DISH_IN_DISHES');
    expect((await entryNamed(activeId, '皮蛋瘦肉粥'))!).toMatchObject({ priceCents: linked.priceCents, active: true, version: linked.version });
    const add = await api(ctx.app, ctx.owner, 'POST', `/api/admin/price-catalog/sets/${activeId}/entries`, {
      opKey: randomUUID(),
      sheet: 'dish',
      kind: 'dish',
      section: '午餐',
      category: '中式零点',
      code: '',
      unit: '份',
      name: '价目表里加的菜',
      priceMode: 'single',
      priceCents: 100,
      orderable: true,
      confirmSameName: true,
    });
    expect(add.body.error.code).toBe('PRICE_DISH_IN_DISHES');
    expect(await entryNamed(activeId, '价目表里加的菜')).toBeUndefined();

    // 没对接菜的条目（取消了对接）照旧能在价目表里改
    const d = await dishNamed('皮蛋瘦肉粥');
    const unlink = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/links', { opKey: randomUUID(), entryKey: (await linkOf(d.id))!, itemId: null });
    expect(unlink.status, JSON.stringify(unlink.body)).toBe(200);
    const free = (await entryNamed(activeId, '皮蛋瘦肉粥'))!;
    const freeEdit = await api(ctx.app, ctx.owner, 'POST', `/api/admin/price-catalog/entries/${free.id}`, { ...free, priceCents: 4400, opKey: randomUUID() });
    expect(freeEdit.status, JSON.stringify(freeEdit.body)).toBe(200);

    // 草稿里的零点菜品照旧能改、能新增（导入核对用）
    const draft = await importDishes('第 3b 批草稿');
    const inDraft = (await entryNamed(draft.id, '玻璃脆皮妙龄乳鸽'))!;
    const draftEdit = await api(ctx.app, ctx.owner, 'POST', `/api/admin/price-catalog/entries/${inDraft.id}`, { ...inDraft, priceCents: 19900, opKey: randomUUID() });
    expect(draftEdit.status, JSON.stringify(draftEdit.body)).toBe(200);
    const draftAdd = await api(ctx.app, ctx.owner, 'POST', `/api/admin/price-catalog/sets/${draft.id}/entries`, {
      opKey: randomUUID(),
      sheet: 'dish',
      kind: 'dish',
      section: '午餐',
      category: '中式零点',
      code: '',
      unit: '份',
      name: '草稿里加的菜',
      priceMode: 'single',
      priceCents: 100,
      orderable: true,
      confirmSameName: true,
    });
    expect(draftAdd.status, JSON.stringify(draftAdd.body)).toBe(201);
  });
  await step('消费项目不列菜，也不能改、删、恢复菜；不是菜的照常', async () => {
    const d = await dishNamed('玻璃脆皮妙龄乳鸽');
    const catalog = (await api(ctx.app, ctx.owner, 'GET', '/api/catalog?all=1')).body as { items: { id: number; dish?: boolean }[] };
    expect(catalog.items.find((i) => i.id === d.id)?.dish).toBe(true);
    const put = await api(ctx.app, ctx.owner, 'PUT', `/api/items/${d.id}`, { name: '改个名', category: '餐饮', price: 100 });
    expect(put.body.error.code).toBe('ITEM_IS_DISH');
    expect((await dishNamed('玻璃脆皮妙龄乳鸽')).price).toBe(d.price);
    const del = await api(ctx.app, ctx.owner, 'POST', `/api/items/${d.id}/delete`, { rev: d.rev });
    expect(del.body.error.code).toBe('ITEM_IS_DISH');
    const [plain] = await ctx.sql<{ id: number }[]>`INSERT INTO service_items (name, category, price) VALUES ('合成开台费', '娱乐', 2000) RETURNING id`;
    const ok = await api(ctx.app, ctx.owner, 'PUT', `/api/items/${plain!.id}`, { name: '合成开台费', category: '娱乐', price: 2500 });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((ok.body as { items: { id: number; dish?: boolean }[] }).items.find((i) => i.id === plain!.id)?.dish).toBe(false);
  });
});
