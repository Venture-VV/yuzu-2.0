// 房间价格表 5d-1（店主 2026-12-16，docs/ROOM_PRICE_TABLE.md 第 2、3 节，迁移 1000）：价格表的库与接口走一遍。
//   · 组头（房间类型）新建、改、带版本号，板块与房态页签带到组里的房型；重名、有行的组不能删；
//   · 一行新建（更多设置照组里第一行带）、改（两个版本号）、收法按 @shared/room-price-plan 核对；一起改整批要么都写、要么都不写；
//   · 改动记录与改回去（之后又被改过的拒绝）；
//   · 不动钱：价格表建的收费方案旧的 mode 为空，旧的收费方案接口（旧计费读的那一份）看不到它；旧的保存照旧能设、不冲掉新收法；
//   · 权限照现在：前台岗位改不了。
// 全部是合成数据。

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RoomCategoriesAdmin } from '../src/shared/room-center';
import type { RoomPriceChangeView, RoomPriceTableView } from '../src/shared/room-groups';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;

const table = async () => (await api<RoomPriceTableView>(ctx.app, ctx.owner, 'GET', '/api/admin/room-price-table')).body;
const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;
const more = { openAsk: 'ask', freeForService: true, corkage: false, capacityBlock: false, orderOutlets: null, revenueItem: '' } as const;
const head = { department: 'kangmei', dispatchTechnician: true, businessType: '', boardTab: '', productCategoryCode: '' } as const;
const rowOf = (t: RoomPriceTableView, name: string) => [...t.groups.flatMap((g) => g.rows), ...t.ungrouped].find((r) => r.name === name)!;
const massage = { mode: 'massage', freeMinutes: 30, hourPrice: 8800, overnightPrice: 49900 } as const;

beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => ctx?.close());

describe('房间价格表', () => {
  let groupId = 0;
  let rowId = 0;

  it('组头：新建、改带版本号、重名拒绝；前台岗位改不了', async () => {
    expect((await api(ctx.app, ctx.clerk, 'GET', '/api/admin/room-price-table')).status).toBe(403);
    expect((await api(ctx.app, ctx.clerk, 'POST', '/api/admin/room-price-table/groups', { name: '按摩房', ...head })).status).toBe(403);
    const made = await api<{ id: number; table: RoomPriceTableView }>(ctx.app, ctx.owner, 'POST', '/api/admin/room-price-table/groups', { name: '按摩房', ...head });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    groupId = made.body.id;
    const g = made.body.table.groups.find((x) => x.id === groupId)!;
    expect(g).toMatchObject({ name: '按摩房', department: 'kangmei', dispatchTechnician: true, version: 1, defaultProductCategoryCode: 'FX-01', rows: [] });
    // 旧的房型（升级前建的）都还没归组
    expect(made.body.table.ungrouped.length).toBeGreaterThan(0);

    const dup = await api(ctx.app, ctx.owner, 'POST', '/api/admin/room-price-table/groups', { name: ' 按摩房 ', ...head });
    expect([dup.status, code(dup)]).toEqual([409, 'ROOM_GROUP_DUPLICATE']);
    const bad = await api(ctx.app, ctx.owner, 'POST', '/api/admin/room-price-table/groups', { name: '台球', ...head, productCategoryCode: 'CP-01' });
    expect([bad.status, code(bad)]).toEqual([422, 'ROOM_GROUP_INVALID']);
    const stale = await api(ctx.app, ctx.owner, 'PUT', `/api/admin/room-price-table/groups/${groupId}`, { name: '按摩房', ...head, version: 9 });
    expect([stale.status, code(stale)]).toEqual([409, 'ROOM_GROUP_STALE']);
  });

  it('新建一行：收法照 5a 核对；旧计费看不到价格表建的收费方案', async () => {
    const wrong = await api(ctx.app, ctx.owner, 'POST', '/api/admin/room-price-table/rows', {
      groupId,
      name: '中式按摩房',
      capacity: 2,
      remark: '',
      plan: { mode: 'massage', hourPrice: 50000, overnightPrice: 49900 },
    });
    expect([wrong.status, code(wrong)]).toEqual([422, 'ROOM_PRICE_PLAN_INVALID']);

    const made = await api<{ id: number; table: RoomPriceTableView }>(ctx.app, ctx.owner, 'POST', '/api/admin/room-price-table/rows', {
      groupId,
      name: '中式按摩房 · 双人',
      capacity: 2,
      remark: '0点后开始卖过夜',
      plan: massage,
      more: { ...more, corkage: true, revenueItem: '按摩类房' },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    rowId = made.body.id;
    const row = rowOf(made.body.table, '中式按摩房 · 双人');
    expect(row).toMatchObject({ groupId, capacity: 2, source: 'service', remark: '0点后开始卖过夜', planVersion: 1, legacyText: null });
    expect(row.plan).toMatchObject({ mode: 'massage', freeMinutes: 30, hourPrice: 8800, overnightPrice: 49900, tiers: [] });
    expect(row.more).toMatchObject({ corkage: true, revenueItem: '按摩类房' });

    // 旧计费读的那一份（后台房型接口的 feePlans）没有这一行：价格表的新收法这一批不收钱
    const admin = (await api<RoomCategoriesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/room-categories')).body;
    expect(admin.feePlans.find((p) => p.categoryId === rowId)).toBeUndefined();
    // 房型带上组头的房态页签与板块
    expect(admin.categories.find((c) => c.id === rowId)).toMatchObject({ groupName: '按摩房', department: 'kangmei' });

    // 第二行没给更多设置：照组里第一行带
    const second = await api<{ id: number; table: RoomPriceTableView }>(ctx.app, ctx.owner, 'POST', '/api/admin/room-price-table/rows', {
      groupId,
      name: '中式按摩房 · 单人',
      capacity: 1,
      remark: '',
      plan: massage,
    });
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(rowOf(second.body.table, '中式按摩房 · 单人').more).toMatchObject({ corkage: true, revenueItem: '按摩类房' });
  });

  it('改一行要带两个版本号；旧的保存照旧能设、不冲掉新收法', async () => {
    const t = await table();
    const row = rowOf(t, '中式按摩房 · 双人');
    const body = { name: row.name, capacity: 3, remark: row.remark, plan: { ...massage, hourPrice: 9800 }, more: row.more, groupId, version: row.version, planVersion: row.planVersion };
    const stale = await api(ctx.app, ctx.owner, 'PUT', `/api/admin/room-price-table/rows/${rowId}`, { ...body, planVersion: 99 });
    expect([stale.status, code(stale)]).toEqual([409, 'ROOM_PRICE_ROW_STALE']);
    const ok = await api<RoomPriceTableView>(ctx.app, ctx.owner, 'PUT', `/api/admin/room-price-table/rows/${rowId}`, body);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const after = rowOf(ok.body, '中式按摩房 · 双人');
    expect(after).toMatchObject({ capacity: 3, planVersion: 2 });
    expect(after.plan?.hourPrice).toBe(9800);
    // 同样的再提一遍：版本号变了，挡住
    const again = await api(ctx.app, ctx.owner, 'PUT', `/api/admin/room-price-table/rows/${rowId}`, body);
    expect([again.status, code(again)]).toEqual([409, 'ROOM_PRICE_ROW_STALE']);

    // 旧的「改收费」（第 2 批）对价格表建的行当作第一次设：不带版本号能存，新收法原样留着
    const legacy = await api<RoomCategoriesAdmin>(ctx.app, ctx.owner, 'PUT', `/api/admin/room-categories/${rowId}/fee-plan`, {
      mode: 'none',
      hourPrice: null,
      minHours: 0,
      graceMinutes: 10,
      autoPackage: false,
      nightPrice: null,
      packages: [],
      openAsk: 'ask',
      freeForService: true,
      corkage: true,
      capacityBlock: false,
    });
    expect(legacy.status, JSON.stringify(legacy.body)).toBe(200);
    expect(legacy.body.feePlans.find((p) => p.categoryId === rowId)?.mode).toBe('none');
    const t2 = rowOf(await table(), '中式按摩房 · 双人');
    expect(t2.plan?.hourPrice).toBe(9800);
    expect(t2.legacyText).toBeTruthy();
  });

  it('一起改：有一行不对整批不写', async () => {
    const t = await table();
    const rows = t.groups.find((g) => g.id === groupId)!.rows.map((r) => ({ categoryId: r.categoryId, version: r.version, planVersion: r.planVersion }));
    const bad = await api(ctx.app, ctx.owner, 'PUT', '/api/admin/room-price-table/batch', {
      column: 'plan',
      plan: { mode: 'hourly', hourPrice: 8800, startPrice: 18800, startHours: 2 },
      rows: rows.map((r, i) => (i === 0 ? { ...r, version: 99 } : r)),
    });
    expect([bad.status, code(bad)]).toEqual([409, 'ROOM_PRICE_ROW_STALE']);
    expect(rowOf(await table(), '中式按摩房 · 单人').plan?.mode).toBe('massage');

    const ok = await api<{ changed: number; table: RoomPriceTableView }>(ctx.app, ctx.owner, 'PUT', '/api/admin/room-price-table/batch', {
      column: 'more',
      more: { capacityBlock: true },
      rows,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.changed).toBe(2);
    expect(ok.body.table.groups.find((g) => g.id === groupId)!.rows.every((r) => r.more.capacityBlock && r.more.corkage)).toBe(true);
  });

  it('改动记录与改回去；之后又被改过的不能改回去', async () => {
    const changes = (await api<RoomPriceChangeView[]>(ctx.app, ctx.owner, 'GET', `/api/admin/room-price-table/changes?categoryId=${rowId}`)).body;
    expect(changes.map((c) => c.action)).toEqual(['batch', 'edit', 'create']);
    const edit = changes.find((c) => c.action === 'edit')!;
    expect(edit.fields).toEqual(expect.arrayContaining(['人数', '收费']));
    expect(edit.before).toMatchObject({ 人数: 2 });
    expect(edit.after).toMatchObject({ 人数: 3 });

    // 改回 batch 那一条（超人数拦住）：现在还是那一次改成的样子，能改回
    const batch = changes.find((c) => c.action === 'batch')!;
    const back = await api<RoomPriceTableView>(ctx.app, ctx.owner, 'POST', `/api/admin/room-price-table/changes/${batch.id}/revert`);
    expect(back.status, JSON.stringify(back.body)).toBe(200);
    expect(rowOf(back.body, '中式按摩房 · 双人').more.capacityBlock).toBe(false);
    const twice = await api(ctx.app, ctx.owner, 'POST', `/api/admin/room-price-table/changes/${batch.id}/revert`);
    expect([twice.status, code(twice)]).toEqual([409, 'ROOM_PRICE_REVERTED']);

    // 再改人数，然后想改回 edit 那一条：人数之后又被改过，拒绝
    const row = rowOf(await table(), '中式按摩房 · 双人');
    await api(ctx.app, ctx.owner, 'PUT', `/api/admin/room-price-table/rows/${rowId}`, {
      name: row.name,
      capacity: 4,
      remark: row.remark,
      plan: row.plan,
      more: row.more,
      groupId,
      version: row.version,
      planVersion: row.planVersion,
    });
    const blocked = await api(ctx.app, ctx.owner, 'POST', `/api/admin/room-price-table/changes/${edit.id}/revert`);
    expect([blocked.status, code(blocked)]).toEqual([409, 'ROOM_PRICE_REVERT_STALE']);
    const log = (await api<RoomPriceChangeView[]>(ctx.app, ctx.owner, 'GET', `/api/admin/room-price-table/changes?categoryId=${rowId}`)).body;
    expect(log.find((c) => c.id === batch.id)?.reverted).toBe(true);
  });

  it('改组头：房态页签、板块带到组里的房型；组里有行不能删，空组能删', async () => {
    const g = (await table()).groups.find((x) => x.id === groupId)!;
    const ok = await api<RoomPriceTableView>(ctx.app, ctx.owner, 'PUT', `/api/admin/room-price-table/groups/${groupId}`, {
      ...head,
      name: '按摩房',
      boardTab: '按摩区',
      department: 'leisure',
      version: g.version,
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const admin = (await api<RoomCategoriesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/room-categories')).body;
    expect(admin.categories.find((c) => c.id === rowId)).toMatchObject({ groupName: '按摩区', department: 'leisure' });

    const g2 = ok.body.groups.find((x) => x.id === groupId)!;
    const busy = await api(ctx.app, ctx.owner, 'POST', `/api/admin/room-price-table/groups/${groupId}/delete`, { version: g2.version });
    expect([busy.status, code(busy)]).toEqual([409, 'ROOM_GROUP_NOT_EMPTY']);
    const empty = await api<{ id: number; table: RoomPriceTableView }>(ctx.app, ctx.owner, 'POST', '/api/admin/room-price-table/groups', { name: '休息大厅', ...head, department: null });
    const gone = await api<RoomPriceTableView>(ctx.app, ctx.owner, 'POST', `/api/admin/room-price-table/groups/${empty.body.id}/delete`, { version: 1 });
    expect(gone.status, JSON.stringify(gone.body)).toBe(200);
    expect(gone.body.groups.some((x) => x.name === '休息大厅')).toBe(false);
  });
});
