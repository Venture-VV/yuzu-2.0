// 技师板块第 6 批：座位屏照片墙与刷手牌下单（店主 2026-12-16，docs/TECH_1216.md 第 5 节；JF14–JF17、JF21、JF23–JF25）的服务端用例：
//   绑休息大厅床位（同一个终端号、设备钥匙）；照片墙只上有照片的、今天休息的灰显；项目只列能在床位上做的、价钱按等级；
//   刷手牌只认芯片号；下单挂账 + 派点钟（钟单写床位、待上钟）；原样重提不重复记账、编号换内容拒绝；手牌已结账、同手牌第二单、
//   技师刚被派走、今天休息的拒绝；断网后按编号查回；钟房 2 分钟内撤销（作废明细、取消钟单、记原因与经办人），过了时限拒绝。
//   后台预览（#733）：店员看同一份照片墙与项目，设备账号进不来；店里没有在用的休息大厅床位时不列项目。
// 全部是合成数据。

import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import type { TerminalBindOptions, TerminalView } from '../src/shared/room-terminal';
import type { SeatItemsView, SeatOrderList, SeatOrderView, SeatView } from '../src/shared/seat-screen';
import type { SpaceLedger } from '../src/shared/spaces';
import type { CheckoutPreview } from '../src/shared/checkout';
import { createStaff } from '../src/server/modules/staff';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;
let seat = '';
let room = '';
let foot = 0;
let roomOnly = 0;
const tech: Record<string, number> = {};
const spaceId: Record<string, number> = {};
let tagNo = 0;
const seatKey = randomBytes(32).toString('base64url');
const roomKey = randomBytes(32).toString('base64url');
const withDevice = (session: string, key: string) => `${session}; yuzu_room_terminal=${key}`;
/** 1 × 1 的 PNG（合成照片） */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const SPACES_CSV = ['楼层,区域字母,编码,业态,容量(人),建议显示名,面积,编码图原始标注,备注', 'L3,F,F311,足浴,2,合成足浴一号,,合成 F311,', 'L2,L,L105,休息大厅,1,合成大厅床位 105,,合成 L105,'].join(
  '\r\n',
);

type Res<T> = { status: number; body: T & { error?: { code: string; message: string } } };
const call = <T>(cookie: string, method: 'GET' | 'POST', url: string, body?: unknown) => api(ctx.app, cookie, method, url, body) as Promise<Res<T>>;
const code = (r: Res<unknown>) => r.body.error?.code;

/** 发一张手牌（女宾），并给这张牌绑一个合成芯片号 */
const enter = async () => {
  tagNo += 1;
  const tagCode = `F${String(tagNo).padStart(3, '0')}`;
  const r = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode, zone: 'female' }] });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const uid = `A1B2C3${String(tagNo).padStart(4, '0')}`;
  await ctx.sql`UPDATE hand_tags SET card_uid = ${uid} WHERE code = ${tagCode}`;
  return { visitId: (r.body.visits as { id: number }[])[0]!.id, tagCode, uid };
};
const order = (uid: string, techNo: string, extra: Record<string, unknown> = {}) => ({
  clientKey: randomUUID(),
  cardUid: uid,
  technicianId: tech[techNo],
  itemId: foot,
  expectedTotal: 19800,
  queued: false,
  ...extra,
});
const place = (body: unknown) => call<SeatOrderView>(seat, 'POST', '/api/room-terminal/seat/orders', body);
const seatView = async () => (await call<SeatView>(seat, 'GET', '/api/room-terminal/seat')).body;
const orders = async () => (await call<SeatOrderList>(ctx.clerk, 'GET', '/api/seat-orders')).body.orders;
const activeLines = (visitId: number) =>
  ctx.sql<{ amount: number; callType: string; sessionId: number }[]>`
    SELECT l.amount, l.call_type, l.session_id FROM bill_lines l JOIN visits v ON v.bill_id = l.bill_id WHERE v.id = ${visitId} AND l.status = 'active' ORDER BY l.id`;

beforeAll(async () => {
  ctx = await setup();
  const imp = await api(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/imports', { kind: 'spaces', fileName: 'spaces.csv', csv: SPACES_CSV, encoding: 'UTF-8', clientKey: randomUUID() });
  expect(imp.status, JSON.stringify(imp.body)).toBe(201);
  for (const s of ((await api(ctx.app, ctx.owner, 'GET', '/api/admin/spaces')).body as SpaceLedger).spaces) spaceId[s.code] = s.id;
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'F', from: 1, to: 60, width: 3, zone: 'female' })).status).toBe(200);
  const a = await api(ctx.app, ctx.owner, 'POST', '/api/items', { name: '足疗', category: '足疗', durationMinutes: 90, technicianRequired: true, price: 19800 });
  foot = a.body.items.find((i: { name: string }) => i.name === '足疗').id;
  const b = await api(ctx.app, ctx.owner, 'POST', '/api/items', { name: '精油开背', category: '足疗', durationMinutes: 60, technicianRequired: true, price: 26800 });
  roomOnly = b.body.items.find((i: { name: string }) => i.name === '精油开背').id;
  // 合成配置：精油开背只能在技师房 F311 做（「项目与房间」），座位屏上不列
  await ctx.sql`UPDATE service_items SET room_space_ids = ${[spaceId.F311!]}::bigint[] WHERE id = ${roomOnly}`;
  for (const no of ['01', '02', '03', '04']) {
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/technicians', { techNo: no, name: `技师${no}`, gender: 'female', grade: 'professional', customerVisible: true });
    tech[no] = r.body.technicians.find((t: { techNo: string }) => t.techNo === no).id;
  }
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/technicians/rules', { enabled: true })).status).toBe(200);
  // 合成数据没有钟数：上榜钟数改成 0（第 5 批的口径，默认至少 1 钟），三张榜照样排得出
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/technician-ranking', { minClocks: 0 })).status).toBe(200);
  // 01、02、03 上牌；04 今天没上牌（今天休息）
  for (const no of ['01', '02', '03']) expect((await api(ctx.app, ctx.clerk, 'POST', `/api/clockroom/technicians/${tech[no]}/state`, { action: 'sign_in' })).status).toBe(200);
  // 01、02、04 有照片；03 没照片（不上对客屏，JF14）
  for (const no of ['01', '02', '04']) {
    const p = await api(ctx.app, ctx.owner, 'PUT', `/api/admin/technicians/${tech[no]}/photo`, { mime: 'image/png', data: PNG, version: 0 });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
  }
  await createStaff(ctx.sql, { username: 'rt0001', displayName: '终端号', role: 'room_terminal', password: PASSWORD, mustChangePassword: false });
  seat = withDevice(await login(ctx.app, 'rt0001'), seatKey);
  room = withDevice(await login(ctx.app, 'rt0001'), roomKey);
});
afterAll(async () => ctx.close());

test('座位屏绑床位与照片墙', async ({ step }) => {
  await step('绑定时休息大厅的床位单独一组「座位屏 · L1排」，排在技师房后面；绑上以后整页的房间是床位', async () => {
    const o = (await call<TerminalBindOptions>(seat, 'GET', '/api/room-terminal/rooms')).body;
    expect(o.types.map((t) => t.label)).toEqual(['足浴房', '座位屏 · L1排']);
    const ok = await call<TerminalView>(seat, 'POST', '/api/room-terminal/bind', { deviceKey: seatKey, spaceId: spaceId.L105 });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.room).toMatchObject({ code: 'L105', businessType: '休息大厅' });
    expect((await call(room, 'POST', '/api/room-terminal/bind', { deviceKey: roomKey, spaceId: spaceId.F311 })).status).toBe(200);
  });
  await step('座位屏接口只给绑床位的设备：包房终端、店员都进不来', async () => {
    const r = await call(room, 'GET', '/api/room-terminal/seat');
    expect(r.status).toBe(409);
    expect(code(r)).toBe('NOT_SEAT_SCREEN');
    expect((await call(ctx.clerk, 'GET', '/api/room-terminal/seat')).status).toBe(403);
    expect((await call(seat, 'GET', '/api/seat-orders')).status).toBe(403);
  });
  await step('照片墙：没照片的不上（JF14），今天没上牌的灰显「今天休息」（JF25），照片走座位屏自己的地址', async () => {
    const v = await seatView();
    expect(v.bed.label).toBe('L105');
    expect(v.techs.map((t) => [t.techNo, t.status]).sort()).toEqual([
      ['01', 'idle'],
      ['02', 'idle'],
      ['04', 'off'],
    ]);
    const photo = v.techs[0]!.photos[0]!;
    expect(photo).toMatch(/^\/api\/room-terminal\/seat\/photos\/\d+$/);
    const img = await ctx.app.inject({ method: 'GET', url: photo, headers: { cookie: seat } });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
  });
  await step('项目只列这位技师会做、能在床位上做的（JF21），价钱按等级、不算折扣（JF24）', async () => {
    const r = await call<SeatItemsView>(seat, 'GET', `/api/room-terminal/seat/techs/${tech['01']}/items`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.items.map((i) => [i.name, i.priceCents, i.durationMinutes])).toEqual([['足疗', 19800, 90]]);
    expect(r.body.roomOnly).toBe(1);
    // 不在墙上的（没照片）
    expect((await call(seat, 'GET', `/api/room-terminal/seat/techs/${tech['03']}/items`)).status).toBe(404);
  });
});

test('后台预览座位屏（#733）', async ({ step }) => {
  await step('店员（钟房）看得到同一份照片墙：项目按店里最前的休息大厅床位，照片走第 5 批的地址、店员取得到', async () => {
    const r = await call<SeatView>(ctx.clerk, 'GET', '/api/seat-screen/preview');
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.bed).toEqual({ spaceId: spaceId.L105, label: 'L105' });
    const wall = await seatView();
    expect(r.body.techs.map((t) => [t.techNo, t.status])).toEqual(wall.techs.map((t) => [t.techNo, t.status]));
    expect(r.body.boards).toEqual(wall.boards);
    const photo = r.body.techs[0]!.photos[0]!;
    expect(photo).toMatch(/^\/api\/technician-photos\/\d+$/);
    const img = await ctx.app.inject({ method: 'GET', url: photo, headers: { cookie: ctx.clerk } });
    expect(img.statusCode).toBe(200);
  });
  await step('预览的项目与床位上的座位屏一样；不在墙上的 404', async () => {
    const r = await call<SeatItemsView>(ctx.clerk, 'GET', `/api/seat-screen/preview/techs/${tech['01']}/items`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toEqual((await call<SeatItemsView>(seat, 'GET', `/api/room-terminal/seat/techs/${tech['01']}/items`)).body);
    expect((await call(ctx.clerk, 'GET', `/api/seat-screen/preview/techs/${tech['03']}/items`)).status).toBe(404);
  });
  await step('设备账号（座位屏、包房终端）进不了预览：只给维护名册、钟房派钟、上钟轮播的员工', async () => {
    expect((await call(seat, 'GET', '/api/seat-screen/preview')).status).toBe(403);
    expect((await call(seat, 'GET', `/api/seat-screen/preview/techs/${tech['01']}/items`)).status).toBe(403);
  });
  await step('店里没有在用的休息大厅床位：照片墙照常，项目一个不列；不在墙上的照样 404（#740 留下没测的分支）', async () => {
    const before = (await call<SeatView>(ctx.clerk, 'GET', '/api/seat-screen/preview')).body;
    await ctx.sql`UPDATE spaces SET active = false WHERE id = ${spaceId.L105!}`;
    try {
      const r = await call<SeatView>(ctx.clerk, 'GET', '/api/seat-screen/preview');
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.bed).toEqual({ spaceId: 0, label: '' });
      expect(r.body.techs.map((t) => [t.techNo, t.status])).toEqual(before.techs.map((t) => [t.techNo, t.status]));
      expect(r.body.boards).toEqual(before.boards);
      const items = await call<SeatItemsView>(ctx.clerk, 'GET', `/api/seat-screen/preview/techs/${tech['01']}/items`);
      expect(items.status, JSON.stringify(items.body)).toBe(200);
      expect(items.body).toEqual({ technicianId: tech['01'], items: [], roomOnly: 0 });
      expect((await call(ctx.clerk, 'GET', `/api/seat-screen/preview/techs/${tech['03']}/items`)).status).toBe(404);
    } finally {
      await ctx.sql`UPDATE spaces SET active = true WHERE id = ${spaceId.L105!}`;
    }
    expect((await call<SeatView>(ctx.clerk, 'GET', '/api/seat-screen/preview')).body.bed).toEqual({ spaceId: spaceId.L105, label: 'L105' });
  });
});

test('刷手牌下单', async ({ step }) => {
  const g = await enter();
  let first: SeatOrderView;
  let firstBody: ReturnType<typeof order>;
  await step('刷手牌只认芯片号：认得的露后两位；不认得的、不在店的拒绝', async () => {
    const ok = await call<{ tagHint: string }>(seat, 'POST', '/api/room-terminal/seat/tag', { cardUid: g.uid });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.tagHint).toBe(`••${g.tagCode.slice(-2)}`);
    expect(code(await call(seat, 'POST', '/api/room-terminal/seat/tag', { cardUid: 'FFFF0000' }))).toBe('SEAT_TAG_UNKNOWN');
    // 手输的牌号不认（座位屏上谁都能碰）
    expect(code(await call(seat, 'POST', '/api/room-terminal/seat/tag', { cardUid: g.tagCode }))).toBe('SEAT_TAG_UNKNOWN');
  });
  await step('下单：挂一条点钟、派一张待上钟的钟单写床位、记一行座位屏单；不用员工确认', async () => {
    firstBody = order(g.uid, '01');
    const r = await place(firstBody);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    first = r.body;
    expect(first).toMatchObject({ status: 'placed', techNo: '01', itemName: '足疗', amountCents: 19800, queued: false, sessionStatus: 'waiting', tagHint: `••${g.tagCode.slice(-2)}` });
    const lines = await activeLines(g.visitId);
    expect(lines.map((l) => [l.amount, l.callType])).toEqual([[19800, 'designated']]);
    const [s] = await ctx.sql<{ status: string; spaceId: number; technicianId: number }[]>`SELECT status, space_id, technician_id FROM technician_sessions WHERE id = ${lines[0]!.sessionId}`;
    expect(s).toMatchObject({ status: 'waiting', spaceId: spaceId.L105, technicianId: tech['01'] });
    const [ev] = await ctx.sql<{ detail: { via: string; room: string } }[]>`SELECT detail FROM technician_events WHERE session_id = ${lines[0]!.sessionId} AND kind = 'dispatch'`;
    expect(ev!.detail).toMatchObject({ via: 'seat' });
  });
  await step('原样重提（回包丢了）：认出原来那一单，不重复记账；同一个编号换了内容拒绝', async () => {
    const again = await place(firstBody);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body.id).toBe(first.id);
    expect(await activeLines(g.visitId)).toHaveLength(1);
    expect(code(await place({ ...firstBody, technicianId: tech['02'] }))).toBe('IDEMPOTENCY_CONFLICT');
  });
  await step('断网查回：按编号查得到这一单；没记上的编号查不到', async () => {
    const hit = await call<SeatOrderView>(seat, 'GET', `/api/room-terminal/seat/orders/${firstBody.clientKey}`);
    expect(hit.status).toBe(200);
    expect(hit.body.id).toBe(first.id);
    expect((await call(seat, 'GET', `/api/room-terminal/seat/orders/${randomUUID()}`)).status).toBe(404);
    // 别的设备（包房终端）查不到这台座位屏的单
    expect((await call(room, 'GET', `/api/room-terminal/seat/orders/${firstBody.clientKey}`)).status).toBe(409);
  });
  await step('同一张手牌还有没开始的座位屏单：刷手牌、下单都拒绝（JF23）', async () => {
    expect(code(await call(seat, 'POST', '/api/room-terminal/seat/tag', { cardUid: g.uid }))).toBe('SEAT_ORDER_PENDING');
    expect(code(await place(order(g.uid, '02')))).toBe('SEAT_ORDER_PENDING');
    expect(await activeLines(g.visitId)).toHaveLength(1);
  });
  await step('技师刚被派走：客人看到空闲的拒绝重新确认；看到「排这位的下一钟」的照下（JF15，不收订金）', async () => {
    const h = await enter();
    // 01 刚接了上面那一单（待上钟，手上有钟）
    expect(code(await place(order(h.uid, '01')))).toBe('SEAT_TECH_JUST_TAKEN');
    const r = await place(order(h.uid, '01', { queued: true }));
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ queued: true, sessionStatus: 'waiting' });
    expect((await activeLines(h.visitId)).map((l) => l.amount)).toEqual([19800]);
  });
  await step('今天休息的、不在床位上做的项目、标价对不上的都拒绝，什么都不记', async () => {
    const h = await enter();
    expect(code(await place(order(h.uid, '04', { queued: true })))).toBe('SEAT_TECH_OFF');
    expect(code(await place(order(h.uid, '02', { itemId: roomOnly, expectedTotal: 26800 })))).toBe('ROOM_NOT_FOR_ITEM');
    expect((await place(order(h.uid, '02', { expectedTotal: 9900 }))).status).toBe(409);
    expect(await activeLines(h.visitId)).toHaveLength(0);
    expect(await ctx.sql`SELECT 1 FROM seat_orders WHERE visit_id = ${h.visitId}`).toHaveLength(0);
  });
  await step('手牌已结账：刷手牌、下单都拒绝（请呼叫服务顾问）', async () => {
    const h = await enter();
    const p = (await api<CheckoutPreview>(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/checkout-preview?ids=${h.visitId}`)).body;
    const done = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkouts', {
      clientKey: randomUUID(),
      visitIds: [h.visitId],
      expectedTotal: p.totalAmount,
      payments: p.totalAmount > 0 ? [{ method: 'cash', amount: p.totalAmount }] : [],
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(code(await call(seat, 'POST', '/api/room-terminal/seat/tag', { cardUid: h.uid }))).toBe('SEAT_TAG_NOT_IN_STORE');
    expect(code(await place(order(h.uid, '02')))).toBe('SEAT_TAG_NOT_IN_STORE');
  });
});

test('钟房撤销座位屏单', async ({ step }) => {
  const g = await enter();
  const body = order(g.uid, '02');
  const r = await place(body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const id = r.body.id;
  await step('钟房看得到最近的座位屏单与撤销截止（下单后 2 分钟）', async () => {
    const o = (await orders()).find((x) => x.id === id)!;
    expect(o).toMatchObject({ tagCode: g.tagCode, techNo: '02', status: 'placed' });
    expect(new Date(o.cancellableUntil!).getTime() - new Date(o.createdAt).getTime()).toBe(120_000);
  });
  await step('撤销要原因；撤销后明细作废、钟单取消、这一单记原因与经办人；再点一次照样成功、不再动账', async () => {
    expect((await call(ctx.clerk, 'POST', `/api/seat-orders/${id}/cancel`, { reason: '' })).status).toBe(400);
    const c = await call<SeatOrderList>(ctx.clerk, 'POST', `/api/seat-orders/${id}/cancel`, { reason: '客人改主意了' });
    expect(c.status, JSON.stringify(c.body)).toBe(200);
    const o = c.body.orders.find((x) => x.id === id)!;
    expect(o).toMatchObject({ status: 'cancelled', cancelReason: '客人改主意了', cancellableUntil: null, sessionStatus: 'cancelled' });
    expect(o.cancelledBy).toBeTruthy();
    expect(await activeLines(g.visitId)).toHaveLength(0);
    const [l] = await ctx.sql<{ voidReason: string }[]>`SELECT l.void_reason FROM bill_lines l JOIN visits v ON v.bill_id = l.bill_id WHERE v.id = ${g.visitId}`;
    expect(l!.voidReason).toBe('座位屏撤销：客人改主意了');
    expect((await call(ctx.clerk, 'POST', `/api/seat-orders/${id}/cancel`, { reason: '客人改主意了' })).status).toBe(200);
    const [bill] = await ctx.sql<{ amountCents: number }[]>`SELECT b.amount_cents FROM bills b JOIN visits v ON v.bill_id = b.id WHERE v.id = ${g.visitId}`;
    expect(Number(bill!.amountCents)).toBe(0);
    // 撤销了的那一单原样重提：还是那一单（已撤销），不另记一笔
    const replay = await place(body);
    expect(replay.body).toMatchObject({ id, status: 'cancelled' });
    expect(await activeLines(g.visitId)).toHaveLength(0);
  });
  await step('撤销以后这张手牌能再点（JF23 只管没开始的单）', async () => {
    const again = await place(order(g.uid, '02'));
    expect(again.status, JSON.stringify(again.body)).toBe(200);
  });
  await step('钟单已经上钟的（同时有人点了上钟）：撤销在锁里重新核对，拒绝，账照旧', async () => {
    const h = await enter();
    const placed = await place(order(h.uid, '02', { queued: true }));
    expect(placed.status, JSON.stringify(placed.body)).toBe(200);
    const [line] = await activeLines(h.visitId);
    await ctx.sql`UPDATE technician_sessions SET status = 'serving', started_at = now(), started_by = created_by WHERE id = ${line!.sessionId}`;
    const x = await call(ctx.clerk, 'POST', `/api/seat-orders/${placed.body.id}/cancel`, { reason: '客人改主意了' });
    expect(code(x)).toBe('SEAT_ORDER_STARTED');
    expect(await activeLines(h.visitId)).toHaveLength(1);
    expect(await ctx.sql`SELECT 1 FROM seat_orders WHERE id = ${placed.body.id} AND status = 'placed'`).toHaveLength(1);
  });
  await step('过了 2 分钟的、钟单已经开始的不能在这里撤，按退钟办', async () => {
    const h = await enter();
    const late = await place(order(h.uid, '01', { queued: true }));
    expect(late.status, JSON.stringify(late.body)).toBe(200);
    await ctx.sql`UPDATE seat_orders SET created_at = created_at - interval '3 minutes' WHERE id = ${late.body.id}`;
    const x = await call(ctx.clerk, 'POST', `/api/seat-orders/${late.body.id}/cancel`, { reason: '客人改主意了' });
    expect(code(x)).toBe('SEAT_CANCEL_EXPIRED');
    expect(await activeLines(h.visitId)).toHaveLength(1);
  });
});
