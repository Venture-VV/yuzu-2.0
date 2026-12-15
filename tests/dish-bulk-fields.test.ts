// 菜品理顺第 3c 批（店主 2026-12-13 LS1，docs/DISH_UNIFY.md 第 5 节）：菜品管理里勾选几道菜，一次改档口、售卖餐段、能点的分区。
//   · 勾哪一样改哪一样，没带的不动；本来就是这样的那道不算「改了」；审计一条写明改了哪几道、哪一样；
//   · 带每一道在页面上看到的版本：有一道被别人先改过，整批拒绝、一道都没改；
//   · 照每一道的出品口核对维护权限：有一道没权限整批拒绝；
//   · 停用的档口、删掉的菜、不是菜的拒绝；售卖餐段批量只能按餐段（不能传空、不能传 null）；
//   · 操作编号：同一个编号原样重提只办一次（回放），换了内容拒绝；确认作废以后原请求再到不办。
// 全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import type { DiningZonesAdmin } from '../src/shared/dining';
import type { DishRow, DishesBoard } from '../src/shared/dishes';
import { createStaff } from '../src/server/modules/staff';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;
const station: Record<string, number> = {};
let waterLead: string;

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;
const board = async () => (await api<DishesBoard>(ctx.app, ctx.owner, 'GET', '/api/dining/dishes')).body;
const dishOf = async (name: string) => (await board()).dishes.find((d) => d.name === name)!;
const zoneId = async (name: string) => (await api<DiningZonesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/dining/zones')).body.zones.find((z) => z.name === name)!.id;
const bulk = (rows: DishRow[], patch: Record<string, unknown>, cookie = ctx.owner, key: string = randomUUID()) =>
  api(ctx.app, cookie, 'POST', '/api/dining/dishes/fields-bulk', { clientKey: key, ids: rows.map((d) => d.id), revs: rows.map((d) => d.rev), ...patch });

beforeAll(async () => {
  ctx = await setup();
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/rules', { enabled: true, tablesEnabled: true, clearAfterCheckout: false })).status).toBe(200);
  for (const name of ['热菜档', '凉菜档', '水吧', '旧档口']) {
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/stations', { name });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    station[name] = r.body.stations.find((s: { name: string }) => s.name === name).id;
  }
  for (const [name, price, slot, at] of [
    ['回锅肉', 4800, 'restaurant:餐饮', '热菜档'],
    ['拍黄瓜', 1800, 'restaurant:餐饮', '凉菜档'],
    ['酸辣粉', 2200, 'restaurant:餐饮', '热菜档'],
    ['柠檬茶', 1600, 'water:手作饮料', '水吧'],
  ] as const) {
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes', { clientKey: randomUUID(), name, category: '餐饮', slot, stationId: station[at], prices: { standard: price } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
  }
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/zones', { name: '露台' })).status).toBe(200);
  // 水吧主管：只有水吧的维护权限
  await createStaff(ctx.sql, { username: 'waterbulk', displayName: '水吧主管', role: 'backoffice', password: PASSWORD, mustChangePassword: false });
  await ctx.sql`INSERT INTO settings (key, value) VALUES ('role_permissions', ${ctx.sql.json({ backoffice: { add: ['dish.water'], remove: [] } })})
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
  waterLead = await login(ctx.app, 'waterbulk');
});
afterAll(async () => ctx?.close());

test('菜品管理：批量改档口、售卖餐段、能点的分区（菜品理顺第 3c 批）', async ({ step }) => {
  await step('勾哪一样改哪一样，没带的不动；本来就是这样的不算；审计写明改了哪几道', async () => {
    const before = [await dishOf('回锅肉'), await dishOf('拍黄瓜'), await dishOf('酸辣粉')];
    const r = await bulk(before, { stationId: station['热菜档'], salePeriods: ['lunch', 'dinner'] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    // 三道都改了餐段；拍黄瓜另外换了档口
    expect(r.body).toEqual({ changed: 3, replayed: false });
    for (const name of ['回锅肉', '拍黄瓜', '酸辣粉']) {
      const d = await dishOf(name);
      expect(d.stationId).toBe(station['热菜档']);
      expect(d.salePeriods).toEqual(['lunch', 'dinner']);
      expect(d.zoneIds).toEqual([]);
    }
    const [audit] = await ctx.sql<{ detail: { count: number; summary: string } }[]>`SELECT detail FROM audit_logs WHERE action = 'dishes_fields_bulk' ORDER BY id DESC LIMIT 1`;
    expect(audit!.detail.count).toBe(3);
    expect(audit!.detail.summary).toContain('「拍黄瓜」档口 凉菜档 → 热菜档');
    expect(audit!.detail.summary).not.toContain('「回锅肉」档口');

    // 只改分区：档口、餐段不动；再提一次一样的，一道都不算改了
    const zone = await zoneId('露台');
    const rows = [await dishOf('回锅肉'), await dishOf('酸辣粉')];
    expect((await bulk(rows, { zoneIds: [zone] })).body).toEqual({ changed: 2, replayed: false });
    expect((await dishOf('回锅肉')).zoneIds).toEqual([zone]);
    expect((await dishOf('回锅肉')).salePeriods).toEqual(['lunch', 'dinner']);
    expect((await bulk([await dishOf('回锅肉'), await dishOf('酸辣粉')], { zoneIds: [zone] })).body).toEqual({ changed: 0, replayed: false });
    // 空数组 = 去掉限制
    expect((await bulk([await dishOf('回锅肉'), await dishOf('酸辣粉')], { zoneIds: [] })).body).toEqual({ changed: 2, replayed: false });
    expect((await dishOf('酸辣粉')).zoneIds).toEqual([]);
  });
  await step('有一道被别人先改过、有一道没权限、档口停用、删了的菜：整批拒绝，一道都没改', async () => {
    const stale = await dishOf('回锅肉');
    const fresh = await dishOf('酸辣粉');
    // 别人先改了回锅肉（页面上的版本旧了）
    expect((await bulk([await dishOf('回锅肉')], { salePeriods: ['all'] })).status).toBe(200);
    const r = await bulk([stale, fresh], { stationId: station['凉菜档'] });
    expect(r.status).toBe(409);
    expect((await dishOf('酸辣粉')).stationId).toBe(station['热菜档']);

    // 水吧主管勾了餐厅的菜：整批拒绝；只勾水吧的能改
    const mixed = await bulk([await dishOf('柠檬茶'), await dishOf('酸辣粉')], { salePeriods: ['all'] }, waterLead);
    expect(mixed.status).toBe(403);
    expect((await dishOf('柠檬茶')).salePeriods ?? null).toBeNull();
    expect((await bulk([await dishOf('柠檬茶')], { salePeriods: ['supper'] }, waterLead)).status).toBe(200);
    expect((await dishOf('柠檬茶')).salePeriods).toEqual(['supper']);

    // 停用的档口
    await ctx.sql`UPDATE kitchen_stations SET active = false WHERE id = ${station['旧档口']!}`;
    const off = await bulk([await dishOf('酸辣粉')], { stationId: station['旧档口'] });
    expect(code(off)).toBe('STATION_INACTIVE');

    // 删了的菜
    const gone = await dishOf('拍黄瓜');
    expect((await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/${gone.id}/delete`, { clientKey: randomUUID(), rev: gone.rev })).status).toBe(200);
    const deleted = (await board()).dishes.find((d) => d.name === '拍黄瓜')!;
    expect((await bulk([deleted, await dishOf('酸辣粉')], { salePeriods: ['all'] })).status).toBe(404);
    expect((await dishOf('酸辣粉')).salePeriods).toEqual(['lunch', 'dinner']);
  });
  await step('不带要改的、餐段传空或 null、版本对不上的请求格式拒绝', async () => {
    const d = await dishOf('酸辣粉');
    for (const patch of [{}, { salePeriods: [] }, { salePeriods: null }]) {
      expect((await bulk([d], patch)).status, JSON.stringify(patch)).toBe(400);
    }
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes/fields-bulk', { clientKey: randomUUID(), ids: [d.id], revs: [], salePeriods: ['all'] });
    expect(r.status).toBe(400);
  });
  await step('同一个编号原样重提只办一次；换了内容拒绝；确认作废以后原请求再到不办', async () => {
    const key = randomUUID();
    const rows = [await dishOf('酸辣粉')];
    expect((await bulk(rows, { salePeriods: ['breakfast'] }, ctx.owner, key)).body).toEqual({ changed: 1, replayed: false });
    expect((await bulk(rows, { salePeriods: ['breakfast'] }, ctx.owner, key)).body).toEqual({ changed: 1, replayed: true });
    expect((await bulk(rows, { salePeriods: ['dinner'] }, ctx.owner, key)).status).toBe(409);
    expect((await dishOf('酸辣粉')).salePeriods).toEqual(['breakfast']);

    const lost = randomUUID();
    const abandon = await api(ctx.app, ctx.owner, 'POST', `/api/dining/dishes/ops/${lost}/abandon`, { type: 'bulk_fields', itemId: null });
    expect(abandon.status, JSON.stringify(abandon.body)).toBe(200);
    expect(abandon.body).toMatchObject({ found: false, abandoned: true });
    const late = await bulk([await dishOf('酸辣粉')], { salePeriods: ['all'] }, ctx.owner, lost);
    expect(code(late)).toBe('OP_ABANDONED');
    expect((await dishOf('酸辣粉')).salePeriods).toEqual(['breakfast']);
    const looked = await api(ctx.app, ctx.owner, 'GET', `/api/dining/dishes/ops/${key}?type=bulk_fields`);
    expect(looked.body).toMatchObject({ found: true, type: 'bulk_fields', itemId: null, result: { changed: 1 } });
  });
});
