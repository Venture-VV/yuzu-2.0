// 菜品理顺第 1 批「列表干净」（店主 2026-12-13，docs/DISH_UNIFY.md 第 3 节，docs/PENDING_DECISIONS.md LS6、LS12、LS13；迁移 927–928）：
//   · 要清理的菜：下架了的菜（对接了价目表的连条目一起列）、生效中的价目表里停用了的零点菜品条目（对接的菜不在卖的）；
//     只给能管价目的人（店主、店总）；只勾条目、对接的菜还没删的挡下；
//   · 成批删除：菜下架并标删除，对接关系拿掉，生效中与草稿里同名键的条目标删除、记改价留痕（delete）；同一个编号重提只办一次；
//     版本对不上、菜又上架了整批不做；草稿里同名的也删了，所以切换生效不会把菜建回来；
//   · 删掉的价目表条目不进列表、条数、导出；删掉的菜在「已删除的菜」里能恢复（恢复后是下架的，价目表那一项不回来）；
//   · 第二家店删不掉本店价目表还对接着的菜。
// 全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import type { DishCleanupList, DishCleanupResult, DishesBoard } from '../src/shared/dishes';
import type { PriceCatalogEntry, PriceCatalogOverview, PriceCatalogSet, PriceImportPreview } from '../src/shared/price-catalog';
import { readXlsx } from '../src/server/lib/xlsx-read';
import { createStaff } from '../src/server/modules/staff';
import { priceWorkbook } from './price-workbook';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;
let boss: string;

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
const setOf = async (id: number) =>
  (await api(ctx.app, ctx.owner, 'GET', `/api/admin/price-catalog/sets/${id}`)).body as Omit<PriceCatalogSet, 'entries'> & { entries: (PriceCatalogEntry & { id: number; version: number })[] };
const board = async () => (await api(ctx.app, ctx.owner, 'GET', '/api/dining/dishes')).body as DishesBoard;
const dishNamed = async (name: string) => {
  const d = (await board()).dishes.find((x) => x.name === name);
  if (!d) throw new Error(`菜品表里没有「${name}」`);
  return d;
};
const cleanupList = async (token = boss) => (await api(ctx.app, token, 'GET', '/api/dining/dishes/cleanup')).body as DishCleanupList;
const cleanup = (body: Record<string, unknown>, token = boss) =>
  api<DishCleanupResult>(ctx.app, token, 'POST', '/api/dining/dishes/cleanup', { clientKey: randomUUID(), dishes: [], entries: [], ...body });
const takeOff = async (name: string) => {
  const d = await dishNamed(name);
  const r = await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${d.id}/active`, { clientKey: randomUUID(), active: false, rev: d.rev });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return dishNamed(name);
};
const linkOf = async (itemId: number) => (await ctx.sql<{ entryKey: string }[]>`SELECT entry_key FROM price_catalog_links WHERE item_id = ${itemId}`)[0]?.entryKey ?? null;

beforeAll(async () => {
  ctx = await setup();
  await createStaff(ctx.sql, { username: 'boss', displayName: '店总', role: 'store_manager', password: PASSWORD, mustChangePassword: false });
  boss = await login(ctx.app, 'boss');
  // 价目表新建的菜挂小类的默认档口（菜品理顺第 4 批 LS8）：先有一个档口、一道原有的菜，给「餐厅 · 餐饮」设默认档口
  const [station] = await ctx.sql<{ id: number }[]>`INSERT INTO kitchen_stations (name) VALUES ('合成热菜') RETURNING id`;
  await ctx.sql`INSERT INTO service_items (name, category, price, station_id, dining_outlet, dining_group) VALUES ('合成原有菜', '餐饮', 4800, ${station!.id}, 'restaurant', '餐饮')`;
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/group-stations', { groupStations: { 'restaurant:餐饮': station!.id } })).status).toBe(200);
  await activate((await importDishes('零点菜品')).id);
});
afterAll(async () => ctx?.close());

test('要清理的菜', async ({ step }) => {
  let entryTwo: PriceCatalogEntry & { id: number; version: number };
  let one: DishesBoard['dishes'][number];

  await step('只给能管价目的人；列出下架的菜（连对接的条目）与停用了、没有对接菜的价目表条目', async () => {
    expect((await api(ctx.app, ctx.clerk, 'GET', '/api/dining/dishes/cleanup')).status).toBe(403);
    expect((await cleanup({ dishes: [{ id: 1, rev: '1' }] }, ctx.clerk)).status).toBe(403);

    const porridge = await takeOff('皮蛋瘦肉粥');
    expect(await linkOf(porridge.id)).not.toBeNull();
    // 菜品理顺第 4 批起菜品管理下架写回价目表：那一项跟着停用。
    // 第 4 批以前下架的菜没写回、价目表那一项还在用（迁移 949 升级时对齐过，名称键对不上的个别项还会这样），直接改库做出这个样子，单子照样要列
    const pre = await ctx.sql<{ active: boolean }[]>`
      SELECT e.active FROM price_catalog_entries e JOIN price_catalog_sets s ON s.id = e.set_id AND s.status = 'active'
       WHERE e.sheet = 'dish' AND e.name = '皮蛋瘦肉粥'`;
    expect(pre.map((e) => e.active)).toEqual([false]);
    await ctx.sql`UPDATE price_catalog_entries e SET active = true, version = e.version + 1 FROM price_catalog_sets s
                   WHERE s.id = e.set_id AND s.status = 'active' AND e.sheet = 'dish' AND e.name = '皮蛋瘦肉粥'`;
    // 生效中的价目表里有两项名字叫「1」「2」、已停用，菜也下架了（演示服上那几条的样子：试用时在价目表里加了又停用的）。
    // 菜品理顺第 3b 批起价目表里不能再加、停用零点菜品：这里用菜品管理「新增菜品」（记进午餐、对接上），再直接改库把价目表那一项停用、菜下架
    const active = (await overview()).active!;
    const stationId = (await board()).stations[0]!.id;
    for (const name of ['1', '2']) {
      const made = await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes', {
        clientKey: randomUUID(),
        name,
        category: '餐饮',
        slot: 'restaurant:餐饮',
        stationId,
        imageId: null,
        methods: [],
        addons: [],
        combo: [],
        prices: { standard: 100 },
        priceSection: '午餐',
      });
      expect(made.status, JSON.stringify(made.body)).toBe(201);
      await ctx.sql`UPDATE price_catalog_entries SET active = false, version = version + 1 WHERE set_id = ${active.id} AND sheet = 'dish' AND name = ${name}`;
      await takeOff(name);
    }
    // 「2」先取消了对接、那道菜在菜品管理里删了：价目表那一项还挂着，没有对接的菜
    const two = await dishNamed('2');
    const unlink = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/links', { opKey: randomUUID(), entryKey: (await linkOf(two.id))!, itemId: null });
    expect(unlink.status, JSON.stringify(unlink.body)).toBe(200);
    const twoNow = await dishNamed('2');
    const del = await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${two.id}/delete`, { clientKey: randomUUID(), rev: twoNow.rev });
    expect(del.status, JSON.stringify(del.body)).toBe(200);
    entryTwo = (await setOf(active.id)).entries.find((e) => e.name === '2')!;
    one = await dishNamed('1');

    const list = await cleanupList();
    expect(list.quietDays).toBe(30);
    expect(list.rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'dish', id: porridge.id, name: '皮蛋瘦肉粥', rev: porridge.rev, lastSold: null, sold30: 0 }),
        expect.objectContaining({ kind: 'dish', id: one.id, name: '1', rev: one.rev }),
        expect.objectContaining({ kind: 'entry', id: entryTwo.id, name: '2', version: entryTwo.version }),
      ]),
    );
    const why = (kind: string, id: number) => list.rows.find((r) => r.kind === kind && r.id === id)!.why;
    expect(why('dish', porridge.id)).toContain('价目表里还在用（一起删）');
    expect(why('dish', one.id)).toContain('价目表里已停用（一起删）');
    expect(why('entry', entryTwo.id)).toContain('没有对接的菜');
    // 「1」的价目表那一项跟着菜一起列，不另列一行；在卖的菜、删掉的菜不在单子上
    expect(list.rows.filter((r) => r.name === '1')).toHaveLength(1);
    expect(list.rows.some((r) => r.name === '生滚牛肉粥')).toBe(false);
    expect(list.rows.some((r) => r.kind === 'dish' && r.id === two.id)).toBe(false);
  });
  await step('版本对不上、菜又上架了：整批不做', async () => {
    const porridge = await dishNamed('皮蛋瘦肉粥');
    const stale = await cleanup({ dishes: [{ id: porridge.id, rev: '1' }], entries: [{ id: entryTwo.id, version: entryTwo.version }] });
    expect(stale.status, JSON.stringify(stale.body)).toBe(409);
    const live = await dishNamed('生滚牛肉粥');
    const selling = await cleanup({ dishes: [{ id: live.id, rev: live.rev }] });
    expect(selling.status, JSON.stringify(selling.body)).toBe(409);
    expect((await dishNamed('皮蛋瘦肉粥')).deleted).toBe(false);
    expect((await setOf((await overview()).active!.id)).entries.some((e) => e.name === '2')).toBe(true);
    // 只勾条目、对接的菜还没删（「1」）：挡下
    const entryOne = (await setOf((await overview()).active!.id)).entries.find((e) => e.name === '1')!;
    const live1 = await cleanup({ entries: [{ id: entryOne.id, version: entryOne.version }] });
    expect(live1.status, JSON.stringify(live1.body)).toBe(422);
  });
  await step('成批删除：菜标删除、对接拿掉、条目标删除并记留痕；同一个编号重提只办一次；列表、条数、导出都不再有', async () => {
    const active = (await overview()).active!;
    const before = await setOf(active.id);
    const porridge = await dishNamed('皮蛋瘦肉粥');
    const key = randomUUID();
    const body = {
      clientKey: key,
      dishes: [
        { id: porridge.id, rev: porridge.rev },
        { id: one.id, rev: one.rev },
      ],
      entries: [{ id: entryTwo.id, version: entryTwo.version }],
    };
    const r = await cleanup(body);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual({ dishes: 2, entries: 3, replayed: false });
    const again = await cleanup(body);
    expect(again.body).toEqual({ dishes: 2, entries: 3, replayed: true });

    const gone = (await board()).dishes.find((d) => d.id === porridge.id)!;
    expect(gone).toMatchObject({ deleted: true, active: false });
    expect(await linkOf(porridge.id)).toBeNull();
    const after = await setOf(active.id);
    expect(after.entries.map((e) => e.name)).not.toContain('皮蛋瘦肉粥');
    expect(after.entries.map((e) => e.name)).not.toContain('1');
    expect(after.entries.map((e) => e.name)).not.toContain('2');
    expect(after.entries.length).toBe(before.entries.length - 3);
    expect(after.total.actual).toBe(before.total.actual - 1); // 停用的「1」「2」本来就不算条数
    const changes = await ctx.sql<{ action: string; entryName: string; reason: string }[]>`
      SELECT action, entry_name, reason FROM price_catalog_changes WHERE set_id = ${active.id} AND action = 'delete' ORDER BY id`;
    expect(changes.map((c) => c.entryName).sort()).toEqual(['1', '2', '皮蛋瘦肉粥']);
    // 删掉的那一项不能再改、再启用
    const reuse = await api(ctx.app, ctx.owner, 'POST', `/api/admin/price-catalog/entries/${entryTwo.id}/active`, { version: entryTwo.version + 1, active: true, reason: '', opKey: randomUUID() });
    expect(reuse.status).toBe(404);
    // 导出不再有
    const xlsx = await ctx.app.inject({ method: 'GET', url: `/api/admin/price-catalog/sets/${active.id}/export-sheets?sheet=dish`, headers: { cookie: ctx.owner } });
    expect(xlsx.statusCode).toBe(200);
    const cells = readXlsx(xlsx.rawPayload).sheets.flatMap((sh) => [...sh.rows.values()].flatMap((row) => [...row.values()].map((c) => String(c.value ?? ''))));
    expect(cells).toContain('生滚牛肉粥');
    expect(cells).not.toContain('皮蛋瘦肉粥');
    expect((await cleanupList()).rows.some((row) => row.id === porridge.id || row.id === one.id || row.id === entryTwo.id)).toBe(false);
  });
  await step('草稿里同名的一起删：切换生效不会把删掉的菜建回来；恢复后是下架的、价目表那一项不回来', async () => {
    const draft = await importDishes('新一版');
    expect((await setOf(draft.id)).entries.some((e) => e.name === '生滚牛肉粥')).toBe(true);
    const beef = await takeOff('生滚牛肉粥');
    const r = await cleanup({ dishes: [{ id: beef.id, rev: beef.rev }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.entries).toBe(2); // 生效中的一项、草稿里同名的一项
    expect((await setOf(draft.id)).entries.some((e) => e.name === '生滚牛肉粥')).toBe(false);

    await activate(draft.id);
    const items = await ctx.sql<{ id: number; active: boolean; deleted: boolean }[]>`
      SELECT id, active, dish_deleted_at IS NOT NULL AS deleted FROM service_items WHERE name = '生滚牛肉粥' ORDER BY id`;
    expect(items).toEqual([{ id: beef.id, active: false, deleted: true }]);

    const gone = (await board()).dishes.find((d) => d.id === beef.id)!;
    const back = await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${beef.id}/restore`, { clientKey: randomUUID(), rev: gone.rev });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(back.body.dish).toMatchObject({ deleted: false, active: false });
    expect(await linkOf(beef.id)).toBeNull();
  });
  await step('结果待确认的清理单：按编号查回、作废也只给能管价目的人', async () => {
    const key = randomUUID();
    expect((await api(ctx.app, ctx.clerk, 'POST', `/api/dining/dishes/ops/${key}/abandon`, { type: 'cleanup' })).status).toBe(403);
    const ab = await api(ctx.app, boss, 'POST', `/api/dining/dishes/ops/${key}/abandon`, { type: 'cleanup' });
    expect(ab.status, JSON.stringify(ab.body)).toBe(200);
    expect(ab.body).toMatchObject({ found: false, abandoned: true });
    const late = await cleanup({ clientKey: key, entries: [], dishes: [{ id: 999999, rev: '1' }] });
    expect(late.status).toBe(409);
  });
  await step('第二家店：本店价目表还对接着的菜删不掉（菜全公司一份，只跟本店的价目表走）', async () => {
    const entity = await api(ctx.app, ctx.owner, 'POST', '/api/admin/entities', { name: '分店主体' });
    const storeId = (await api(ctx.app, ctx.owner, 'POST', '/api/admin/stores', { code: 'FD', name: '分店', entityId: entity.body.id })).body.id as number;
    await createStaff(ctx.sql, { username: 'fdmgr', displayName: '分店店总', role: 'store_manager', password: PASSWORD, mustChangePassword: false });
    const [fd] = await ctx.sql<{ id: number }[]>`SELECT id FROM staff WHERE username = 'fdmgr'`;
    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/staff/${fd!.id}/stores`, { storeIds: [storeId] })).status).toBe(200);
    const branch = await login(ctx.app, 'fdmgr');

    const candidates = (await board()).dishes.filter((d) => d.active && !d.deleted);
    let target: (typeof candidates)[number] | undefined;
    for (const d of candidates) if (await linkOf(d.id)) target = target ?? d;
    expect(target, '本店价目表里对接着的、在卖的菜').toBeDefined();
    const off = await takeOff(target!.name);
    const r = await cleanup({ dishes: [{ id: off.id, rev: off.rev }] }, branch);
    expect(r.status, JSON.stringify(r.body)).toBe(409);
    expect(JSON.stringify(r.body)).toContain('PRICE_LINKED');
    expect((await dishNamed(target!.name)).deleted).toBe(false);
    expect(await linkOf(off.id)).not.toBeNull();
  });
});
