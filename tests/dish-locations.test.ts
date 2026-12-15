// 菜品 SKU 表第 2 批「规则换新」（店主 2026-12-15 SM28「更新版本就换」，docs/DISH_SKU_MATRIX.md 第 4.3、10 节）：
//   · 升级时换算：按当时「分类在哪能点」×「能点的分区」×「房态点单能点的分类」实际生效的结果写成每道菜的出餐位置；
//     换算前后导出的菜品表一模一样，桌台、平板、房态点单的结果不变；换算只做一次（再启动不重复、审计一条）；
//   · 换算以后：桌台按菜勾的位置核对（自助位置勾了的免费、没勾的不能点）；平板刷手牌在自助位置的桌不收（SM4）；
//     点单页只刷手牌的餐厅的菜一律要选桌（SM17），吧台刷手牌点水吧按「水吧台」那一列（SM18）；
//     登记了这一餐的客人刷手牌送到客房的餐厅的菜不再折成 0（SM17）；
//   · 被取代的设置不能再改：「分类在哪能点」「房态点单能点的分类」保存被拒；删分区不再被「限了分区的菜」拦，顺手去掉；
//   · 点单页菜单的「能点的分区」与下单时的核对是同一份规则。
// 全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import { slotKey, type DiningMenu, type DiningZonesAdmin } from '../src/shared/dining';
import type { DishRow, DishesBoard } from '../src/shared/dishes';
import type { EmenuAdmin } from '../src/shared/emenu';
import type { CategoryRulesAdmin } from '../src/shared/menu-rules';
import { readXlsx } from '../src/server/lib/xlsx-read';
import { convertDishLocationsAtStartup } from '../src/server/modules/dish-sheet';
import { createStaff } from '../src/server/modules/staff';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;
let pad: string;
let tagNo = 0;
const item: Record<string, number> = {};
const table: Record<string, number> = {};

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;
const zones = async () => (await api<DiningZonesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/dining/zones')).body.zones;
const zoneId = async (name: string) => (await zones()).find((z) => z.name === name)!.id;
const board = async () => (await api<DishesBoard>(ctx.app, ctx.owner, 'GET', '/api/dining/dishes')).body;
const dishOf = async (name: string) => (await board()).dishes.find((d) => d.name === name)!;
const updateDish = (d: DishRow, patch: Record<string, unknown>) =>
  api(ctx.app, ctx.owner, 'PUT', `/api/dining/dishes/${d.id}`, {
    clientKey: randomUUID(),
    rev: d.rev,
    name: d.name,
    category: d.category,
    slot: slotKey(d),
    stationId: d.stationId,
    imageId: d.imageId,
    methods: d.methods,
    addons: [],
    combo: [],
    ...patch,
  });
const sessions: Record<string, number> = {};
/** 这张桌开着的台（第一次用时开台） */
const open = async (name: string) => {
  if (sessions[name]) return sessions[name];
  const r = await api(ctx.app, ctx.clerk, 'POST', '/api/dining/tables/open', { clientKey: randomUUID(), tableId: table[name], guests: 2 });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return (sessions[name] = r.body.id as number);
};
const tableOrder = (sessionId: number, lines: { itemId: number; quantity: number }[], expectedTotal: number) =>
  api(ctx.app, ctx.clerk, 'POST', `/api/dining/tables/sessions/${sessionId}/orders`, { clientKey: randomUUID(), lines, expectedTotal });
const enter = async () => {
  tagNo += 1;
  const tag = `L${String(tagNo).padStart(3, '0')}`;
  const r = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode: tag, zone: 'male' }] });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { id: r.body.visits[0].id as number, tag };
};
const wristOrder = (visitId: number, lines: { itemId: number; quantity: number }[], expectedTotal: number, extra: Record<string, unknown> = {}) =>
  api(ctx.app, ctx.clerk, 'POST', '/api/dining/orders', { clientKey: randomUUID(), visitId, lines, expectedTotal, ...extra });
const tablet = (v: { id: number; tag: string }, tableName: string, lines: { itemId: number; quantity: number }[], total: number) =>
  api(ctx.app, pad, 'POST', '/api/emenu/orders', {
    clientKey: randomUUID(),
    visitId: v.id,
    tagCode: v.tag,
    tableName,
    guests: 2,
    lines,
    avoid: [],
    serve: null,
    customNote: '',
    expectedTotal: total,
  });
const one = (name: string) => [{ itemId: item[name]!, quantity: 1 }];
/** 菜品表导出成一行行文字（比较换算前后用） */
async function exported() {
  const r = await ctx.app.inject({ method: 'GET', url: '/api/dining/dishes/sheet.xlsx', headers: { cookie: ctx.owner } });
  expect(r.statusCode, r.body).toBe(200);
  const ws = readXlsx(r.rawPayload).sheets.find((s) => s.name === 'SKU餐段矩阵')!;
  return [...ws.rows.keys()]
    .sort((a, b) => a - b)
    .map((n) => {
      const row = ws.rows.get(n)!;
      return Array.from({ length: Math.max(...row.keys()) + 1 }, (_, c) => (row.get(c)?.value ?? '').trim());
    });
}
const convert = async () => {
  const errors: unknown[] = [];
  await convertDishLocationsAtStartup(
    ctx.sql,
    () => {},
    (_m, e) => errors.push(e),
  );
  expect(errors).toEqual([]);
};
const audits = async () => (await ctx.sql`SELECT 1 FROM audit_logs WHERE action = 'dish_locations_converted'`).length;
const lineOf = async (sessionId: number) => {
  const [l] = await ctx.sql<{ name: string; final: number | null; rule: string | null }[]>`
    SELECT l.name, d.final_amount AS final, d.rule FROM bill_lines l JOIN table_sessions s ON s.bill_id = l.bill_id
    LEFT JOIN bill_line_discounts d ON d.line_id = l.id AND d.status = 'active' WHERE s.id = ${sessionId} AND l.status = 'active' ORDER BY l.id DESC LIMIT 1`;
  return l!;
};

beforeAll(async () => {
  ctx = await setup();
  await createStaff(ctx.sql, { username: 'padloc', displayName: '大厅平板', role: 'tablet', password: PASSWORD, mustChangePassword: false });
  pad = await login(ctx.app, 'padloc');
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/rules', { enabled: true, tablesEnabled: true, clearAfterCheckout: false })).status).toBe(200);
  const st = await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/stations', { name: '中厨' });
  const stationId = st.body.stations.find((s: { name: string }) => s.name === '中厨').id;
  for (const [name, price, slot] of [
    ['小炒肉', 5800, 'restaurant:餐饮'],
    ['红烧肉', 6800, 'restaurant:餐饮'],
    ['杨枝甘露', 3800, 'water:手作饮料'],
    ['柠檬水', 1200, 'water:手作饮料'],
  ] as const) {
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes', { clientKey: randomUUID(), name, category: '餐饮', slot, stationId, prices: { standard: price } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    item[name] = r.body.dish.id;
  }
  for (const [name, area] of [
    ['D1', '大厅'],
    ['D2', '大厅'],
    ['E1', '2 楼'],
    ['Z1', '自助区'],
    ['Z2', '自助区'],
  ] as const) {
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/tables', { name, area, seats: 4 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    table[name] = r.body.tables.find((t: { name: string }) => t.name === name).id;
  }
  const zid = await zoneId('自助区');
  expect((await api(ctx.app, ctx.owner, 'PUT', `/api/admin/dining/zones/${zid}`, { name: '自助区', active: true, buffet: true })).status).toBe(200);
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'L', from: 1, to: 30, width: 3, zone: 'male' })).status).toBe(200);
  // 平板菜单：两道都排上（平板只收菜单上的菜）
  const admin = async () => (await api<EmenuAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/emenu')).body;
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/emenu/rules', { rev: (await admin()).rulesRev, enabled: true })).status).toBe(200);
  const dishIds: number[] = [];
  for (const name of ['小炒肉', '杨枝甘露']) {
    const r = await api<EmenuAdmin>(ctx.app, ctx.owner, 'POST', '/api/admin/emenu/dishes', { name, specs: [{ itemId: item[name] }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    dishIds.push(r.body.dishes.find((d) => d.name === name)!.id);
  }
  const cat = await api<EmenuAdmin>(ctx.app, ctx.owner, 'POST', '/api/admin/emenu/categories', { name: '全天' });
  const c = cat.body.categories.find((x) => x.name === '全天')!;
  expect((await api(ctx.app, ctx.owner, 'PUT', `/api/admin/emenu/categories/${c.id}/pages`, { version: c.version, pages: [{ layout: 'trio_row', dishIds }] })).status).toBe(200);

  // 升级以前的设置：2 楼不卖手作饮料（分类在哪能点）、红烧肉只在大厅（能点的分区）、房态点单水吧只能点「别的」（柠檬水另说）
  const m = (await api<CategoryRulesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/dining/categories')).body;
  const e1 = await zoneId('2 楼');
  const cells = Object.fromEntries(m.slots.map((s) => [s.key, s.key === 'water:手作饮料' ? 'off' : 'on']));
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/categories', { zones: [{ zoneId: e1, cells }] })).status).toBe(200);
  expect((await updateDish(await dishOf('红烧肉'), { zoneIds: [await zoneId('大厅')] })).status).toBe(200);
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/room-order-config', { outlets: { water: { categories: ['别的'] }, fruit: { categories: null } } })).status).toBe(200);
});
afterAll(async () => ctx?.close());

test('升级时换算（SM28「更新版本就换」）', async ({ step }) => {
  await step('换算前后导出的菜品表一模一样；只换一次（再启动不重复，审计一条）', async () => {
    const before = await exported();
    expect(await audits()).toBe(0);
    // 换算前：2 楼点不了手作饮料（老规则）
    const s0 = await open('E1');
    expect(code(await tableOrder(s0, one('杨枝甘露'), 3800))).toBe('DISH_NOT_IN_ZONE');

    await convert();
    expect(await audits()).toBe(1);
    const [row] = await ctx.sql<{ value: { v: number; dishes: Record<string, { zones?: number[]; rooms?: boolean }> } }[]>`
      SELECT value FROM settings WHERE key = 'dish_locations'`;
    expect(row!.value.v).toBe(1);
    // 只存和默认不一样的：红烧肉只在大厅；两道手作饮料 2 楼不卖、房间里不能点；小炒肉照默认（哪都能点）不存
    expect(row!.value.dishes[String(item['红烧肉'])]).toEqual({ zones: [await zoneId('大厅')] });
    // 手作饮料：收费的位置里去掉 2 楼（自助位置本来就不能点），房间里不能点
    const all = await zones();
    const paidBut2F = all.filter((z) => !z.buffet && z.name !== '2 楼').map((z) => z.id);
    expect(row!.value.dishes[String(item['杨枝甘露'])]).toEqual({ zones: paidBut2F, rooms: false });
    expect(paidBut2F).toContain(await zoneId('大厅'));
    expect(row!.value.dishes[String(item['小炒肉'])]).toBeUndefined();
    expect(await exported()).toEqual(before);

    await convert();
    expect(await audits()).toBe(1);
    expect(await exported()).toEqual(before);
  });
  await step('换算以后点单结果与以前一样：2 楼点不了手作饮料、红烧肉只在大厅；自助桌餐厅的菜免费、水吧的点不了', async () => {
    const e1 = await open('E1');
    const no = await tableOrder(e1, one('杨枝甘露'), 3800);
    expect(code(no)).toBe('DISH_NOT_IN_ZONE');
    expect(no.body.error.message).toBe('「杨枝甘露」在「2 楼」不能点（菜品表里这个出餐位置没勾），请换一道菜');
    expect(code(await tableOrder(e1, one('红烧肉'), 6800))).toBe('DISH_NOT_IN_ZONE');
    expect((await tableOrder(e1, one('小炒肉'), 5800)).status).toBe(200);
    const d1 = await open('D1');
    expect((await tableOrder(d1, one('杨枝甘露'), 3800)).status).toBe(200);
    expect((await tableOrder(d1, one('红烧肉'), 6800)).status).toBe(200);

    const z1 = await open('Z1');
    const ok = await tableOrder(z1, one('小炒肉'), 5800);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await lineOf(z1)).toMatchObject({ name: '小炒肉', final: 0, rule: 'buffet' });
    const drink = await tableOrder(z1, one('柠檬水'), 1200);
    expect(code(drink)).toBe('DISH_NOT_IN_ZONE');
    expect(drink.body.error.message).toBe('「柠檬水」不在自助里，自助桌不能点（要收钱的酒水、饮品请到吧台买）');
  });
  await step('房态点单：看「其他包房」那一列（原来按房态点单的分类换算）', async () => {
    const menu = (await api<DiningMenu>(ctx.app, ctx.owner, 'GET', '/api/room-center/order-menu')).body;
    expect(menu.dishes.map((d) => d.name)).not.toContain('杨枝甘露');
    expect(menu.dishes.map((d) => d.name)).not.toContain('柠檬水');
  });
  await step('被取代的设置不能再改：「分类在哪能点」「房态点单能点的分类」保存被拒', async () => {
    const m = (await api<CategoryRulesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/dining/categories')).body;
    const cells = Object.fromEntries(m.slots.map((s) => [s.key, 'on']));
    const r = await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/categories', { zones: [{ zoneId: await zoneId('2 楼'), cells }] });
    expect(r.status).toBe(409);
    expect(code(r)).toBe('CATEGORY_RULES_GONE');
    const room = await api(ctx.app, ctx.owner, 'PUT', '/api/admin/room-order-config', { outlets: { water: { categories: null }, fruit: { categories: null } } });
    expect(room.status).toBe(409);
    expect(code(room)).toBe('ROOM_ORDER_CONFIG_GONE');
    // 没改成：2 楼照样点不了
    const e1 = await open('E1');
    expect(code(await tableOrder(e1, one('杨枝甘露'), 3800))).toBe('DISH_NOT_IN_ZONE');
  });
});

test('换算以后的入口', async ({ step }) => {
  await step('平板刷手牌：收费位置的桌按位置核对；自助位置的桌不收（SM4）', async () => {
    const v = await enter();
    expect(code(await tablet(v, 'E1', one('杨枝甘露'), 3800))).toBe('DISH_NOT_IN_ZONE');
    expect((await tablet(v, 'D2', one('杨枝甘露'), 3800)).status).toBe(200);
    const buffet = await tablet(v, 'Z2', one('小炒肉'), 5800);
    expect(code(buffet)).toBe('BUFFET_TAG_ORDER');
    expect(buffet.body.error.message).toContain('「Z2」在自助位置');
  });
  await step('点单页只刷手牌：餐厅的菜一律要选桌（SM17）；水吧照常；送到客房的照常、登记了这一餐也照价（不再折成 0）', async () => {
    const v = await enter();
    const r = await wristOrder(v.id, one('小炒肉'), 5800);
    expect(code(r)).toBe('TABLE_REQUIRED');
    expect(r.body.error.message).toBe('「小炒肉」是餐厅的菜，要选桌台再点');
    expect((await wristOrder(v.id, one('柠檬水'), 1200)).status).toBe(200);
    const room = await wristOrder(v.id, one('小炒肉'), 5800, { deliverRoom: 'W301' });
    expect(room.status, JSON.stringify(room.body)).toBe(200);
    const [line] = await ctx.sql<{ final: number | null }[]>`
      SELECT d.final_amount AS final FROM bill_lines l JOIN visits v ON v.bill_id = l.bill_id
      LEFT JOIN bill_line_discounts d ON d.line_id = l.id AND d.status = 'active'
      WHERE v.id = ${v.id} AND l.name = '小炒肉' AND l.status = 'active'`;
    expect(line!.final).toBeNull();
  });
  await step('桌台功能关着的店开不了台：只刷手牌照样能点餐厅的菜（SM17 的例外，待确认）', async () => {
    const v = await enter();
    expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/rules', { tablesEnabled: false })).status).toBe(200);
    try {
      const r = await wristOrder(v.id, one('小炒肉'), 5800);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    } finally {
      expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/rules', { tablesEnabled: true })).status).toBe(200);
    }
    expect(code(await wristOrder(v.id, one('小炒肉'), 5800))).toBe('TABLE_REQUIRED');
  });
  await step('吧台刷手牌：有「水吧台」这个位置的，水吧的菜按它那一列核对（SM18）', async () => {
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/zones', { name: '水吧台' })).status).toBe(200);
    const v = await enter();
    // 杨枝甘露换算时写了位置（不含新建的水吧台）：水吧台没勾
    const no = await wristOrder(v.id, one('杨枝甘露'), 3800);
    expect(code(no)).toBe('DISH_NOT_IN_ZONE');
    expect(no.body.error.message).toBe('「杨枝甘露」在「水吧台」不能点（菜品表里这个出餐位置没勾），请换一道菜');
    // 没写位置的照默认（新建的位置能点）
    const fresh = await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes', {
      clientKey: randomUUID(),
      name: '冰美式',
      category: '餐饮',
      slot: 'water:手作饮料',
      stationId: (await dishOf('柠檬水')).stationId,
      prices: { standard: 1500 },
    });
    expect(fresh.status, JSON.stringify(fresh.body)).toBe(201);
    expect((await wristOrder(v.id, [{ itemId: fresh.body.dish.id, quantity: 1 }], 1500)).status).toBe(200);
    // 菜品管理里把水吧台勾上：能点
    const d = await dishOf('杨枝甘露');
    expect(d.zoneIds).not.toContain(await zoneId('水吧台'));
    expect((await updateDish(d, { zoneIds: [...d.zoneIds!, await zoneId('水吧台')] })).status).toBe(200);
    expect((await wristOrder(v.id, one('杨枝甘露'), 3800)).status).toBe(200);
  });
  await step('点单页菜单的「能点的分区」与下单时同一份规则：哪都能点的不带，水吧的不带自助位置', async () => {
    const menu = (await api<DiningMenu>(ctx.app, ctx.clerk, 'GET', '/api/dining/menu')).body;
    const of = (name: string) => menu.dishes.find((d) => d.name === name)!;
    expect(of('小炒肉').zoneIds).toBeUndefined();
    expect(of('红烧肉').zoneIds).toEqual([await zoneId('大厅')]);
    const all = await zones();
    const buffet = all.filter((z) => z.buffet).map((z) => z.id);
    expect(of('冰美式').zoneIds).toEqual(all.map((z) => z.id).filter((id) => !buffet.includes(id)));
  });
  await step('删分区：不再被「写了这个位置的菜」拦，删了顺手从菜的位置里去掉', async () => {
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/zones', { name: '露台' })).status).toBe(200);
    const terrace = await zoneId('露台');
    expect((await updateDish(await dishOf('红烧肉'), { zoneIds: [await zoneId('大厅'), terrace] })).status).toBe(200);
    const del = await api(ctx.app, ctx.owner, 'POST', `/api/admin/dining/zones/${terrace}/delete`, {});
    expect(del.status, JSON.stringify(del.body)).toBe(200);
    expect((await dishOf('红烧肉')).zoneIds).toEqual([await zoneId('大厅')]);
    const [row] = await ctx.sql<{ value: { dishes: Record<string, { zones?: number[] }> } }[]>`SELECT value FROM settings WHERE key = 'dish_locations'`;
    expect(row!.value.dishes[String(item['红烧肉'])]!.zones).toEqual([await zoneId('大厅')]);
  });
});
