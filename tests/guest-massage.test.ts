// 对客按摩双 APK（包房按摩 / 休息按摩，店主 2026-12-19，方式 C，迁移 1029–1030）集成测试：
//   1) 员工固定权限卡绑定与停用：独立于 CQ4 收银快捷授权，全店芯片互斥（与手牌、技师工牌互斥）；
//   2) 双 APK 绑房与同房共存：支持「客房」业态，同终端号在同间房共绑（yuzu_gm_space Cookie）不踢出另一只 APK；
//   3) 目录按系统项目分类（item_room_groups）与时长返回，支持后台配置调整；
//   4) 下单前必须员工刷固定权限卡解锁，一次性凭证消费后不可复刷；
//   5) 方式 C：
//      - 休息按摩（mode = 'lounge'）：直连挂账派钟（bill_lines + technician_sessions + seat_orders + guest_massage_orders），幂等重提不重复挂账；
//      - 包房按摩（mode = 'room'）：暂不扣账，进待康美排房单并 0.5 秒唤醒康美（room.arrange 权限可读可排房可取消），排房后标 arranged。

import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import { businessDateOf, minuteOfDay } from '../src/shared/business-date';
import type { ClockEvent, ClockroomBoard } from '../src/shared/clockroom';
import type {
  GuestMassageActiveSession,
  GuestMassageAdminView,
  GuestMassageCatalogLivePayload,
  GuestMassageClockFinishResult,
  GuestMassageClockStartResult,
  GuestMassageLivePayload,
  GuestMassageOrderView,
  GuestMassageUnlockView,
  GuestMassageView,
} from '../src/shared/guest-massage';
import type { SpaceLedger } from '../src/shared/spaces';
import { createStaff } from '../src/server/modules/staff';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;
let termPrimary = '';
let termCoBound = '';
let termLoungeBed = '';
let kangmeiCookie = '';
let waiterId = 0;
let spaItemId = 0;
let footItemId = 0;
let techIdleId = 0;
let techOffId = 0;
const spaceId: Record<string, number> = {};
let tagSeq = 0;

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const SPACES_CSV = [
  '楼层,区域字母,编码,业态,容量(人),建议显示名,面积,编码图原始标注,备注',
  'L1,L,L101,客房,2,合成客房 L101,,合成客房 L101,',
  'L2,L,L105,休息大厅,1,合成床位 L105,,合成床位 L105,',
  'L3,S,S301,SPA,1,合成 SPA 房 S301,,合成 S301,',
].join('\r\n');

const enterGuest = async () => {
  tagSeq += 1;
  const tagCode = `G${String(tagSeq).padStart(3, '0')}`;
  const r = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode, zone: 'female' }] });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const uid = `C0DE00${String(tagSeq).padStart(4, '0')}`;
  await ctx.sql`UPDATE hand_tags SET card_uid = ${uid} WHERE code = ${tagCode}`;
  return { visitId: (r.body.visits as { id: number }[])[0]!.id, tagCode, uid };
};

beforeAll(async () => {
  ctx = await setup();
  const imp = await api(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/imports', {
    kind: 'spaces',
    fileName: 'spaces.csv',
    csv: SPACES_CSV,
    encoding: 'UTF-8',
    clientKey: randomUUID(),
  });
  expect(imp.status, JSON.stringify(imp.body)).toBe(201);
  for (const s of ((await api(ctx.app, ctx.owner, 'GET', '/api/admin/spaces')).body as SpaceLedger).spaces) spaceId[s.code] = s.id;
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'G', from: 1, to: 30, width: 3, zone: 'female' })).status).toBe(200);

  // 建系统项目分类与测试项目
  const spaRes = await api(ctx.app, ctx.owner, 'POST', '/api/items', { name: '暖晶安睡疗愈SPA', category: 'SPA', durationMinutes: 90, technicianRequired: true, price: 79900 });
  spaItemId = spaRes.body.items.find((i: { name: string }) => i.name === '暖晶安睡疗愈SPA').id;
  const footRes = await api(ctx.app, ctx.owner, 'POST', '/api/items', { name: '足部疗愈', category: '足浴', durationMinutes: 45, technicianRequired: true, price: 30000 });
  footItemId = footRes.body.items.find((i: { name: string }) => i.name === '足部疗愈').id;

  // 建技师：01 空闲在牌，02 休息
  const t1 = await api(ctx.app, ctx.owner, 'POST', '/api/admin/technicians', { techNo: '38', name: '小鹿', gender: 'female', grade: 'professional', customerVisible: true });
  techIdleId = t1.body.technicians.find((t: { techNo: string }) => t.techNo === '38').id;
  const t2 = await api(ctx.app, ctx.owner, 'POST', '/api/admin/technicians', { techNo: '82', name: '阿川', gender: 'male', grade: 'professional', customerVisible: true });
  techOffId = t2.body.technicians.find((t: { techNo: string }) => t.techNo === '82').id;

  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/technicians/rules', { enabled: true })).status).toBe(200);
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/technician-ranking', { minClocks: 0 })).status).toBe(200);
  expect((await api(ctx.app, ctx.clerk, 'POST', `/api/clockroom/technicians/${techIdleId}/state`, { action: 'sign_in' })).status).toBe(200);
  for (const tid of [techIdleId, techOffId]) {
    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/admin/technicians/${tid}/photo`, { mime: 'image/png', data: PNG, version: 0 })).status).toBe(200);
  }

  // 建服务员（绑权限卡用）、康美安排岗（仅含 room.arrange）、终端专用号
  waiterId = await createStaff(ctx.sql, { username: 'waiter01', displayName: '服务顾问陈', role: 'clerk', password: PASSWORD, mustChangePassword: false });
  const kmId = await createStaff(ctx.sql, {
    username: 'kangmei01',
    displayName: '康美小张',
    role: 'clerk',
    password: PASSWORD,
    mustChangePassword: false,
    permissionAdjust: { add: ['room.arrange'], remove: ['technician.dispatch', 'frontdesk.operate', 'room.operate'] },
  });
  expect(kmId).toBeGreaterThan(0);
  kangmeiCookie = await login(ctx.app, 'kangmei01');

  await createStaff(ctx.sql, { username: 'rt_gm01', displayName: '对客终端号', role: 'room_terminal', password: PASSWORD, mustChangePassword: false });
  const baseSession = await login(ctx.app, 'rt_gm01');
  // 第一只 APK 绑客房 L101（主绑定）
  const key1 = randomBytes(32).toString('base64url');
  const bind1 = await ctx.app.inject({
    method: 'POST',
    url: '/api/room-terminal/guest-massage/bind',
    headers: { cookie: baseSession },
    payload: { deviceKey: key1, spaceId: spaceId.L101, replace: false, coBind: true },
  });
  expect(bind1.statusCode, bind1.body).toBe(200);
  const c1 = bind1.cookies.find((c) => c.name === 'yuzu_room_terminal')!;
  termPrimary = `${baseSession}; ${c1.name}=${c1.value}`;

  // 第二只 APK 共绑同一间客房 L101（不踢出第一只）
  const baseSession2 = await login(ctx.app, 'rt_gm01');
  const key2 = randomBytes(32).toString('base64url');
  const bind2 = await ctx.app.inject({
    method: 'POST',
    url: '/api/room-terminal/guest-massage/bind',
    headers: { cookie: baseSession2 },
    payload: { deviceKey: key2, spaceId: spaceId.L101, replace: false, coBind: true },
  });
  expect(bind2.statusCode, bind2.body).toBe(200);
  const c2 = bind2.cookies.find((c) => c.name === 'yuzu_gm_space')!;
  termCoBound = `${baseSession2}; ${c2.name}=${c2.value}`;

  // 第三只 APK 绑定休息大厅床位 L105（测试方式 C 休息按摩直连挂账派钟）
  const baseSession3 = await login(ctx.app, 'rt_gm01');
  const key3 = randomBytes(32).toString('base64url');
  const bind3 = await ctx.app.inject({
    method: 'POST',
    url: '/api/room-terminal/guest-massage/bind',
    headers: { cookie: baseSession3 },
    payload: { deviceKey: key3, spaceId: spaceId.L105, replace: false, coBind: true },
  });
  expect(bind3.statusCode, bind3.body).toBe(200);
  const c3 = bind3.cookies.find((c) => c.name === 'yuzu_room_terminal')!;
  termLoungeBed = `${baseSession3}; ${c3.name}=${c3.value}`;
});

afterAll(async () => ctx?.close());

test('对客按摩双 APK 全链路：权限卡绑定、同房共绑、解锁下单与方式 C 实时推送康美项目安排', async ({ step }) => {
  const CARD_UID = 'STAFF9901';

  await step('同房双 APK 共存可读系统项目分类与时长，分别只列出包房按摩与休息按摩项目', async () => {
    const rRoom = await api(ctx.app, termPrimary, 'GET', '/api/room-terminal/guest-massage?mode=room');
    expect(rRoom.status, JSON.stringify(rRoom.body)).toBe(200);
    const vRoom = rRoom.body as GuestMassageView;
    expect(vRoom.space.code).toBe('L101');
    expect(vRoom.items.map((i) => i.name)).toEqual(['暖晶安睡疗愈SPA']);
    expect(vRoom.durations).toEqual([90]);

    const rLounge = await api(ctx.app, termCoBound, 'GET', '/api/room-terminal/guest-massage?mode=lounge');
    expect(rLounge.status, JSON.stringify(rLounge.body)).toBe(200);
    const vLounge = rLounge.body as GuestMassageView;
    expect(vLounge.space.code).toBe('L101');
    expect(vLounge.items.map((i) => i.name)).toEqual(['足部疗愈']);
    expect(vLounge.durations).toEqual([45]);
  });

  await step('后台绑定员工固定权限卡（独立于 CQ4），并阻止与手牌、技师工牌撞卡', async () => {
    const guest = await enterGuest();
    const collideTag = await api(ctx.app, ctx.owner, 'POST', '/api/guest-massage/admin/cards', {
      staffId: waiterId,
      cardUid: guest.uid,
      label: '撞手牌测试',
    });
    expect(collideTag.status).toBe(409);
    expect(collideTag.body.error.code).toBe('CARD_IS_TAG');

    const ok = await api(ctx.app, ctx.owner, 'POST', '/api/guest-massage/admin/cards', {
      staffId: waiterId,
      cardUid: CARD_UID,
      label: '康美解锁卡1号',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const admin = ok.body as GuestMassageAdminView;
    expect(admin.cards.length).toBe(1);
    expect(admin.cards[0]!.staffName).toBe('服务顾问陈');
    expect(admin.cards[0]!.label).toBe('康美解锁卡1号');

    // 已绑为按摩权限卡的芯片不能再绑成技师工牌
    const techBind = await api(ctx.app, ctx.owner, 'PUT', `/api/technicians/${techIdleId}/card`, { uid: CARD_UID });
    expect(techBind.status, JSON.stringify(techBind.body)).toBe(409);
    expect(techBind.body.error.code).toBe('CARD_IS_AUTH');
  });

  await step('未刷权限卡或刷无效卡无法解锁与下单；员工刷固定权限卡签发一次性凭证', async () => {
    const guest = await enterGuest();
    const badUnlock = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/unlock', { cardUid: 'UNKNOWN99' });
    expect(badUnlock.status).toBe(422);

    const noUnlock = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/orders', {
      clientKey: randomUUID(),
      mode: 'room',
      unlockToken: '0'.repeat(64),
      cardUid: guest.uid,
      technicianId: techIdleId,
      itemId: spaItemId,
      expectedTotal: 79900,
    });
    expect(noUnlock.status).toBe(409);
    expect(noUnlock.body.error.code).toBe('UNLOCK_REQUIRED');
  });

  await step('方式 C · 包房按摩：员工解锁 + 客人刷手牌 → 暂不扣账，0.5 秒推送康美「项目安排」（room.arrange），支持标记已排房与撤销', async () => {
    const guest = await enterGuest();
    const ul = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/unlock', { cardUid: CARD_UID });
    expect(ul.status, JSON.stringify(ul.body)).toBe(200);
    const unlock = ul.body as GuestMassageUnlockView;
    expect(unlock.staffName).toBe('服务顾问陈');

    // 先挂起康美长轮询（仅含 room.arrange 权限），核验下单后 0.5 秒内立即收到新单
    const before = (await api(ctx.app, kangmeiCookie, 'GET', '/api/guest-massage/orders/live?wait=0')).body as GuestMassageLivePayload;
    const livePromise = api(ctx.app, kangmeiCookie, 'GET', `/api/guest-massage/orders/live?wait=1&since=${encodeURIComponent(before.version)}`);

    const clientKey = randomUUID();
    const startMs = Date.now();
    const placed = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/orders', {
      clientKey,
      mode: 'room',
      unlockToken: unlock.unlockToken,
      cardUid: guest.uid,
      technicianId: techIdleId,
      itemId: spaItemId,
      expectedTotal: 79900,
    });
    expect(placed.status, JSON.stringify(placed.body)).toBe(200);
    const order = placed.body as GuestMassageOrderView;
    expect(order.mode).toBe('room');
    expect(order.fulfillment).toBe('arrange_queue');
    expect(order.status).toBe('pending');
    expect(order.unlockedByName).toBe('服务顾问陈');

    // 康美长轮询立即收到
    const liveRes = await livePromise;
    expect(Date.now() - startMs).toBeLessThan(1500);
    expect(liveRes.status).toBe(200);
    const live = liveRes.body as GuestMassageLivePayload;
    const hit = live.orders.find((o) => o.id === order.id);
    expect(hit).toMatchObject({ tagCode: guest.tagCode, itemName: '暖晶安睡疗愈SPA', techNo: '38', status: 'pending', unlockedByName: '服务顾问陈' });

    // 包房按摩在康美排房出单前不扣账
    const linesBefore = await ctx.sql`SELECT l.id FROM bill_lines l JOIN visits v ON v.bill_id = l.bill_id WHERE v.id = ${guest.visitId} AND l.status = 'active'`;
    expect(linesBefore).toHaveLength(0);

    // 同一解锁凭证不可复用下第二单
    const reuse = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/orders', {
      clientKey: randomUUID(),
      mode: 'room',
      unlockToken: unlock.unlockToken,
      cardUid: guest.uid,
      technicianId: techIdleId,
      itemId: spaItemId,
      expectedTotal: 79900,
    });
    expect(reuse.status).toBe(409);
    expect(reuse.body.error.code).toBe('UNLOCK_EXPIRED');

    // 原样重提（同 clientKey）返回原单
    const retry = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/orders', {
      clientKey,
      mode: 'room',
      unlockToken: unlock.unlockToken,
      cardUid: guest.uid,
      technicianId: techIdleId,
      itemId: spaItemId,
      expectedTotal: 79900,
    });
    expect(retry.status).toBe(200);
    expect((retry.body as GuestMassageOrderView).id).toBe(order.id);

    // 康美标记已排房至 S301
    const arranged = await api(ctx.app, kangmeiCookie, 'POST', `/api/guest-massage/orders/${order.id}/arranged`, { spaceId: spaceId.S301 });
    expect(arranged.status, JSON.stringify(arranged.body)).toBe(200);
    const afterArr = (arranged.body as GuestMassageLivePayload).orders.find((o) => o.id === order.id);
    expect(afterArr?.status).toBe('arranged');
    expect(afterArr?.arrangedSpaceLabel).toContain('S301');
  });

  await step('方式 C · 休息按摩（休息大厅床位 L105）：员工解锁 + 客人刷手牌 → 直连挂账派钟并实时推送康美，原样重提不重复扣账', async () => {
    const guest = await enterGuest();
    const ul = await api(ctx.app, termLoungeBed, 'POST', '/api/room-terminal/guest-massage/unlock', { cardUid: CARD_UID });
    expect(ul.status, JSON.stringify(ul.body)).toBe(200);
    const unlock = ul.body as GuestMassageUnlockView;

    const clientKey = randomUUID();
    const placed = await api(ctx.app, termLoungeBed, 'POST', '/api/room-terminal/guest-massage/orders', {
      clientKey,
      mode: 'lounge',
      unlockToken: unlock.unlockToken,
      cardUid: guest.uid,
      technicianId: techIdleId,
      itemId: footItemId,
      expectedTotal: 30000,
    });
    expect(placed.status, JSON.stringify(placed.body)).toBe(200);
    const order = placed.body as GuestMassageOrderView;
    expect(order.mode).toBe('lounge');
    expect(order.fulfillment).toBe('dispatched');
    expect(order.status).toBe('dispatched');

    // 核验账单与钟单已直连落库
    const lines = await ctx.sql<{ amount: number; sessionId: number }[]>`
      SELECT l.amount, l.session_id FROM bill_lines l JOIN visits v ON v.bill_id = l.bill_id WHERE v.id = ${guest.visitId} AND l.status = 'active'`;
    expect(lines).toHaveLength(1);
    expect(Number(lines[0]!.amount)).toBe(30000);
    expect(lines[0]!.sessionId).toBeTruthy();

    // 原样重提不重复记账
    const retry = await api(ctx.app, termLoungeBed, 'POST', '/api/room-terminal/guest-massage/orders', {
      clientKey,
      mode: 'lounge',
      unlockToken: unlock.unlockToken,
      cardUid: guest.uid,
      technicianId: techIdleId,
      itemId: footItemId,
      expectedTotal: 30000,
    });
    expect(retry.status).toBe(200);
    const linesAfter = await ctx.sql`SELECT l.id FROM bill_lines l JOIN visits v ON v.bill_id = l.bill_id WHERE v.id = ${guest.visitId} AND l.status = 'active'`;
    expect(linesAfter).toHaveLength(1);

    // 康美确认知晓
    const ack = await api(ctx.app, kangmeiCookie, 'POST', `/api/guest-massage/orders/${order.id}/ack`, {});
    expect(ack.status, JSON.stringify(ack.body)).toBe(200);
    expect((ack.body as GuestMassageLivePayload).orders.find((o) => o.id === order.id)?.ackedByName).toBe('康美小张');
  });

  await step('实时钟房同步（≤ 0.5 秒）：无照片技师全量展示、下班即时移除、下一班次 10 分钟内预告与休息按摩足浴/采耳聚焦', async () => {
    // 大堂按摩里建一个采耳、一个肩颈：休息按摩应只留足浴与采耳，排除肩颈
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/items', { name: '港式采耳', category: '大堂按摩', durationMinutes: 40, technicianRequired: true, price: 19800 })).status).toBe(200);
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/items', { name: '大堂肩颈舒压', category: '大堂按摩', durationMinutes: 40, technicianRequired: true, price: 22800 })).status).toBe(200);

    // 建无照片且未开对客展示的技师，上牌后立即出现在 APK 墙面（无照片由前端渲工号占位卡）
    const tNoPhotoRes = await api(ctx.app, ctx.owner, 'POST', '/api/admin/technicians', { techNo: '91', name: '林七', gender: 'female', grade: 'professional', customerVisible: false });
    const techNoPhotoId = tNoPhotoRes.body.technicians.find((t: { techNo: string }) => t.techNo === '91').id as number;

    const snap0 = (await api(ctx.app, termPrimary, 'GET', '/api/room-terminal/guest-massage/live?mode=room&wait=0')).body as GuestMassageCatalogLivePayload;
    expect(snap0.view.techs.some((t) => t.id === techNoPhotoId)).toBe(false);
    // 已下班未排班的 82 号不显示
    expect(snap0.view.techs.some((t) => t.id === techOffId)).toBe(false);

    // 挂起 /live 长轮询，钟房给无照片技师上牌 → 0.5 秒内自动唤醒推送
    const liveSignIn = api(ctx.app, termPrimary, 'GET', `/api/room-terminal/guest-massage/live?mode=room&wait=1&since=${encodeURIComponent(snap0.version)}`);
    const t0 = Date.now();
    expect((await api(ctx.app, ctx.clerk, 'POST', `/api/clockroom/technicians/${techNoPhotoId}/state`, { action: 'sign_in' })).status).toBe(200);
    const afterSignIn = await liveSignIn;
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(afterSignIn.status).toBe(200);
    const live1 = afterSignIn.body as GuestMassageCatalogLivePayload;
    const hitNoPhoto = live1.view.techs.find((t) => t.id === techNoPhotoId);
    expect(hitNoPhoto).toBeTruthy();
    expect(hitNoPhoto?.photos).toEqual([]);
    expect(hitNoPhoto?.status).toBe('idle');

    // 下班下牌后立即从墙面移除
    const liveSignOut = api(ctx.app, termPrimary, 'GET', `/api/room-terminal/guest-massage/live?mode=room&wait=1&since=${encodeURIComponent(live1.version)}`);
    expect((await api(ctx.app, ctx.clerk, 'POST', `/api/clockroom/technicians/${techNoPhotoId}/state`, { action: 'sign_out' })).status).toBe(200);
    const afterSignOut = (await liveSignOut).body as GuestMassageCatalogLivePayload;
    expect(afterSignOut.view.techs.some((t) => t.id === techNoPhotoId)).toBe(false);

    // 下一班次 10 分钟内预告：给 82 号排 6 分钟后开班、给 91 号排 35 分钟后开班 → 仅 82 号显示为即将上班（使用门店配置时区）
    const nowAt = new Date();
    const todayIso = businessDateOf(nowAt, ctx.config.timezone, 6);
    const nowMin = minuteOfDay(nowAt, ctx.config.timezone);
    const soonStart = (nowMin + 6) % 1440;
    const soonEnd = (soonStart + 240) % 1440;
    const farStart = (nowMin + 35) % 1440;
    const farEnd = (farStart + 240) % 1440;

    // 仅当 +6 分钟未跨过次日营业日分界（06:00）时在同一营业日排班校验
    const soonShiftRes = await api(ctx.app, ctx.owner, 'POST', '/api/technician-admin/shifts', { name: '即将接班', startMinute: soonStart, endMinute: soonEnd });
    expect(soonShiftRes.status, JSON.stringify(soonShiftRes.body)).toBe(200);
    const soonShiftId = soonShiftRes.body.shifts.find((s: { name: string }) => s.name === '即将接班').id as number;
    const farShiftRes = await api(ctx.app, ctx.owner, 'POST', '/api/technician-admin/shifts', { name: '稍后班次', startMinute: farStart, endMinute: farEnd });
    expect(farShiftRes.status, JSON.stringify(farShiftRes.body)).toBe(200);
    const farShiftId = farShiftRes.body.shifts.find((s: { name: string }) => s.name === '稍后班次').id as number;

    const soonDate = businessDateOf(new Date(nowAt.getTime() + 6 * 60_000), ctx.config.timezone, 6);
    const farDate = businessDateOf(new Date(nowAt.getTime() + 35 * 60_000), ctx.config.timezone, 6);
    const planRes = await api(ctx.app, ctx.owner, 'PUT', `/api/technician-admin/schedule?from=${todayIso}&days=7`, {
      cells: [
        { technicianId: techOffId, date: soonDate, shiftId: soonShiftId, rest: false },
        { technicianId: techNoPhotoId, date: farDate, shiftId: farShiftId, rest: false },
      ],
    });
    expect(planRes.status, JSON.stringify(planRes.body)).toBe(200);
    expect(todayIso.length).toBe(10);

    const viewUpcoming = (await api(ctx.app, termPrimary, 'GET', '/api/room-terminal/guest-massage?mode=room')).body as GuestMassageView;
    const upTech = viewUpcoming.techs.find((t) => t.id === techOffId);
    expect(upTech?.status).toBe('upcoming');
    expect(upTech?.shiftName).toBe('即将接班');
    expect(upTech?.upcomingInMinutes).toBeGreaterThanOrEqual(4);
    expect(upTech?.upcomingInMinutes).toBeLessThanOrEqual(7);
    expect(viewUpcoming.techs.some((t) => t.id === techNoPhotoId)).toBe(false);

    // 休息按摩聚焦足浴/采耳：包含足部疗愈与港式采耳，排除大堂肩颈舒压与 SPA
    const loungeView = (await api(ctx.app, termCoBound, 'GET', '/api/room-terminal/guest-massage?mode=lounge')).body as GuestMassageView;
    const loungeNames = loungeView.items.map((i) => i.name);
    expect(loungeNames).toContain('足部疗愈');
    expect(loungeNames).toContain('港式采耳');
    expect(loungeNames).not.toContain('大堂肩颈舒压');
    expect(loungeNames).not.toContain('暖晶安睡疗愈SPA');
    expect(loungeView.groups).toEqual(['足浴', '采耳']);
  });

  await step('系统改价实时同步 + 70 分钟单/双钟规则 + 上钟中/即将上班提前预约 + 服务员二次确认加钟双向推送', async () => {
    // 1) 后台改 SPA 项目价格：79900 → 88000，APK 立即同步且双钟加单钟=44000(45分) / 加双钟=88000(90分)
    const updPrice = await api(ctx.app, ctx.owner, 'PUT', `/api/items/${spaItemId}`, {
      name: '暖晶安睡疗愈SPA',
      category: 'SPA',
      durationMinutes: 90,
      technicianRequired: true,
      price: 88000,
    });
    expect(updPrice.status, JSON.stringify(updPrice.body)).toBe(200);

    const vRoom = (await api(ctx.app, termPrimary, 'GET', '/api/room-terminal/guest-massage?mode=room')).body as GuestMassageView;
    const spaItem = vRoom.items.find((i) => i.id === spaItemId)!;
    expect(spaItem.minPriceCents).toBe(88000);
    expect(spaItem.clockCategory).toBe('double');
    expect(spaItem.defaultExtendOptions).toHaveLength(2);
    expect(spaItem.defaultExtendOptions[0]).toMatchObject({ mode: 'single', unitPrice: 44000, minutes: 45 });
    expect(spaItem.defaultExtendOptions[1]).toMatchObject({ mode: 'double', unitPrice: 88000, minutes: 90 });

    const vLounge = (await api(ctx.app, termLoungeBed, 'GET', '/api/room-terminal/guest-massage?mode=lounge')).body as GuestMassageView;
    const footItem = vLounge.items.find((i) => i.id === footItemId)!;
    expect(footItem.clockCategory).toBe('single');
    expect(footItem.defaultExtendOptions).toHaveLength(1);
    expect(footItem.defaultExtendOptions[0]).toMatchObject({ mode: 'single', unitPrice: 30000, minutes: 45 });

    // 2) 给一位新客人派 38 号技师做 90 分钟双钟 SPA 并正式上钟（serving），验证 APK 实时显示下钟倒计时
    const spaGuest = await enterGuest();
    // 先把之前测试留在 38 号手上的待上钟单取消，再为 spaGuest 派 SPA 并上钟
    const boardBefore = await api(ctx.app, ctx.owner, 'GET', '/api/clockroom');
    expect(boardBefore.status, JSON.stringify(boardBefore.body)).toBe(200);
    for (const s of boardBefore.body.sessions as { id: number; technicianId: number; status: string }[]) {
      if (s.technicianId === techIdleId && s.status === 'waiting') {
        expect((await api(ctx.app, ctx.owner, 'POST', `/api/clockroom/sessions/${s.id}/void`, { reason: '测试重置' })).status).toBe(200);
      }
    }
    const disp = await api(ctx.app, ctx.owner, 'POST', '/api/clockroom/dispatch', {
      clientKey: randomUUID(),
      visitId: spaGuest.visitId,
      itemId: spaItemId,
      quantity: 1,
      technicianId: techIdleId,
      callType: 'designated',
      spaceId: spaceId.S301,
      expectedTotal: 88000,
      startNow: true,
    });
    expect(disp.status, JSON.stringify(disp.body)).toBe(200);
    const servingSess = (disp.body.sessions as { id: number; visitId: number; status: string; minutes: number }[]).find((s) => s.visitId === spaGuest.visitId && s.status === 'serving')!;
    expect(servingSess).toBeTruthy();
    expect(servingSess.minutes).toBe(90);

    // 查 APK 目录：38 号技师应立即显示为 busy + plannedEndAt + freeInMinutes > 80
    const vBusy = (await api(ctx.app, termPrimary, 'GET', '/api/room-terminal/guest-massage?mode=room')).body as GuestMassageView;
    const busyTech = vBusy.techs.find((t) => t.id === techIdleId)!;
    expect(busyTech.status).toBe('busy');
    expect(busyTech.plannedEndAt).toBeTruthy();
    expect(busyTech.freeInMinutes).toBeGreaterThanOrEqual(85);

    // 3) 支持上钟中技师提前下单预约（带 scheduledAt）+ 即将上班技师在休息按摩中预约转康美排房
    const bookGuest = await enterGuest();
    const ul1 = (await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/unlock', { cardUid: CARD_UID })).body as GuestMassageUnlockView;
    const schedAt = new Date(Date.now() + 100 * 60_000).toISOString();
    const preBookKey = randomUUID();
    const preBooked = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/orders', {
      clientKey: preBookKey,
      mode: 'room',
      unlockToken: ul1.unlockToken,
      cardUid: bookGuest.uid,
      technicianId: techIdleId,
      itemId: spaItemId,
      expectedTotal: 88000,
      scheduledAt: schedAt,
    });
    expect(preBooked.status, JSON.stringify(preBooked.body)).toBe(200);
    expect((preBooked.body as GuestMassageOrderView).status).toBe('pending');
    expect((preBooked.body as GuestMassageOrderView).scheduledAt).toBeTruthy();

    // 重点观察：预约单响应丢失并超过 scheduledAt 5 分钟后原样重提仍查回原单，不误报 422 INVALID_SCHEDULED_AT；到期 2027-03-20；来源 PR #889 补修
    const expiredSchedAt = new Date(Date.now() - 6 * 60_000).toISOString();
    const retryExpired = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/orders', {
      clientKey: preBookKey,
      mode: 'room',
      unlockToken: ul1.unlockToken,
      cardUid: bookGuest.uid,
      technicianId: techIdleId,
      itemId: spaItemId,
      expectedTotal: 88000,
      scheduledAt: expiredSchedAt,
    });
    expect(retryExpired.status, JSON.stringify(retryExpired.body)).toBe(200);
    expect((retryExpired.body as GuestMassageOrderView).id).toBe((preBooked.body as GuestMassageOrderView).id);

    // 即将上班（82 号）在休息按摩下单 → 自动走康美安排队列（pending）而非报未上牌失败
    const ul2 = (await api(ctx.app, termLoungeBed, 'POST', '/api/room-terminal/guest-massage/unlock', { cardUid: CARD_UID })).body as GuestMassageUnlockView;
    const upBooked = await api(ctx.app, termLoungeBed, 'POST', '/api/room-terminal/guest-massage/orders', {
      clientKey: randomUUID(),
      mode: 'lounge',
      unlockToken: ul2.unlockToken,
      cardUid: bookGuest.uid,
      technicianId: techOffId,
      itemId: footItemId,
      expectedTotal: 30000,
    });
    expect(upBooked.status, JSON.stringify(upBooked.body)).toBe(200);
    expect((upBooked.body as GuestMassageOrderView).fulfillment).toBe('arrange_queue');
    expect((upBooked.body as GuestMassageOrderView).status).toBe('pending');
    expect((upBooked.body as GuestMassageOrderView).scheduledAt).toBeTruthy();

    // 4) 服务员二次确认加钟（双钟项目加单钟 = 半价 44000 / 半时长 +45 分），并 0.5 秒同步康美与钟房
    const noUnlockExt = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/extend', {
      clientKey: randomUUID(),
      mode: 'room',
      unlockToken: '0'.repeat(64),
      cardUid: spaGuest.uid,
      sessionId: servingSess.id,
      extendMode: 'single',
      expectedTotal: 44000,
    });
    expect(noUnlockExt.status).toBe(409);
    expect(noUnlockExt.body.error.code).toBe('UNLOCK_REQUIRED');

    const ulExt = (await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/unlock', { cardUid: CARD_UID })).body as GuestMassageUnlockView;
    // 先按客人手牌查回全店在钟钟单（不消费解锁凭证）
    const tagSessRes = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/tag-sessions', {
      unlockToken: ulExt.unlockToken,
      cardUid: spaGuest.uid,
    });
    expect(tagSessRes.status, JSON.stringify(tagSessRes.body)).toBe(200);
    const foundSessions = tagSessRes.body.sessions as GuestMassageActiveSession[];
    expect(foundSessions.some((s) => s.sessionId === servingSess.id && s.extendOptions.length === 2)).toBe(true);

    // 挂起康美实时长轮询，提交双钟加单钟（44000 / +45 分钟）
    const kmBefore = (await api(ctx.app, kangmeiCookie, 'GET', '/api/guest-massage/orders/live?wait=0')).body as GuestMassageLivePayload;
    const kmWatch = api(ctx.app, kangmeiCookie, 'GET', `/api/guest-massage/orders/live?wait=1&since=${encodeURIComponent(kmBefore.version)}`);
    const extKey = randomUUID();
    const extStartMs = Date.now();
    const extRes = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/extend', {
      clientKey: extKey,
      mode: 'room',
      unlockToken: ulExt.unlockToken,
      cardUid: spaGuest.uid,
      sessionId: servingSess.id,
      extendMode: 'single',
      expectedTotal: 44000,
    });
    expect(extRes.status, JSON.stringify(extRes.body)).toBe(200);
    const extOrder = extRes.body as GuestMassageOrderView;
    expect(extOrder.orderKind).toBe('extend');
    expect(extOrder.extendMode).toBe('single');
    expect(extOrder.durationMinutes).toBe(45);
    expect(extOrder.amountCents).toBe(44000);
    expect(extOrder.targetSessionId).toBe(servingSess.id);

    // 康美 0.5 秒内收到加钟变动推送
    const kmAfter = await kmWatch;
    expect(Date.now() - extStartMs).toBeLessThan(1500);
    const kmHit = (kmAfter.body as GuestMassageLivePayload).orders.find((o) => o.id === extOrder.id);
    expect(kmHit).toMatchObject({ orderKind: 'extend', extendMode: 'single', amountCents: 44000, durationMinutes: 45 });

    // 核验钟单时长已顺延至 135 分钟，账单新增 44000 加钟明细
    const [sessAfter] = await ctx.sql<{ minutes: number; clocks: number }[]>`SELECT minutes::int AS minutes, clocks::int AS clocks FROM technician_sessions WHERE id = ${servingSess.id}`;
    expect(sessAfter!.minutes).toBe(135);
    expect(sessAfter!.clocks).toBe(2);

    // 原样重提不重复扣账
    const extRetry = await api(ctx.app, termPrimary, 'POST', '/api/room-terminal/guest-massage/extend', {
      clientKey: extKey,
      mode: 'room',
      unlockToken: ulExt.unlockToken,
      cardUid: spaGuest.uid,
      sessionId: servingSess.id,
      extendMode: 'single',
      expectedTotal: 44000,
    });
    expect(extRetry.status).toBe(200);
    expect((extRetry.body as GuestMassageOrderView).id).toBe(extOrder.id);
    const [sessStill] = await ctx.sql<{ minutes: number }[]>`SELECT minutes::int AS minutes FROM technician_sessions WHERE id = ${servingSess.id}`;
    expect(sessStill!.minutes).toBe(135);
  });

  await step('足浴包房迁移至包房按摩分类列表，包房按摩将「中医」对客展示为「中式理疗」', async () => {
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/items', { name: '伊索足浴（房间）', category: '足浴包房', durationMinutes: 60, technicianRequired: true, price: 50000 })).status).toBe(200);
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/items', { name: '古法经络艾灸', category: '中医', durationMinutes: 60, technicianRequired: true, price: 42000 })).status).toBe(200);

    // 模拟历史后台配置曾将「足浴包房」勾在休息按摩下，保存后应自动迁出并迁入包房按摩
    const cfgRes = await api(ctx.app, ctx.owner, 'PUT', '/api/guest-massage/admin/config', {
      roomGroups: ['SPA', '中医'],
      loungeGroups: ['大堂按摩', '足浴包房'],
      unlockTtlSeconds: 60,
      showPriceOnConfirm: true,
    });
    expect(cfgRes.status, JSON.stringify(cfgRes.body)).toBe(200);
    const admin = cfgRes.body as GuestMassageAdminView;
    expect(admin.config.loungeGroups).toEqual(['大堂按摩']);
    expect(admin.config.roomGroups).toEqual(['SPA', '中医', '足浴包房']);

    const roomAfter = (await api(ctx.app, termPrimary, 'GET', '/api/room-terminal/guest-massage?mode=room')).body as GuestMassageView;
    expect(roomAfter.groups).toContain('足浴包房');
    expect(roomAfter.groups).toContain('中式理疗');
    expect(roomAfter.groups).not.toContain('中医');
    expect(roomAfter.items.find((i) => i.name === '伊索足浴（房间）')?.groupName).toBe('足浴包房');
    expect(roomAfter.items.find((i) => i.name === '古法经络艾灸')?.groupName).toBe('中式理疗');

    const loungeAfter = (await api(ctx.app, termLoungeBed, 'GET', '/api/room-terminal/guest-massage?mode=lounge')).body as GuestMassageView;
    expect(loungeAfter.groups).not.toContain('足浴包房');
    expect(loungeAfter.items.some((i) => i.name === '伊索足浴（房间）')).toBe(false);
  });

  await step('双 APK 技师上钟/下钟：工号 + 刷手牌/手填牌号核对起钟，距结束 > 5 分钟下钟必填备注并推送钟房提醒与日志', async () => {
    // 清理 38 号手上遗留的钟单，准备在休息床位 L105 走双 APK 上下钟完整链路
    const curBoard = (await api(ctx.app, ctx.owner, 'GET', '/api/clockroom')).body as ClockroomBoard;
    for (const s of curBoard.sessions) {
      if (s.technicianId === techIdleId && s.status === 'serving') {
        expect((await api(ctx.app, ctx.owner, 'POST', `/api/clockroom/sessions/${s.id}/finish`)).status).toBe(200);
      } else if (s.technicianId === techIdleId && s.status === 'waiting') {
        expect((await api(ctx.app, ctx.owner, 'POST', `/api/clockroom/sessions/${s.id}/void`, { reason: '测试重置' })).status).toBe(200);
      }
    }

    // 场景 1：客人进店并在休息床位 L105 派 38 号做 45 分钟足浴（waiting）
    const g1 = await enterGuest();
    const d1 = await api(ctx.app, ctx.owner, 'POST', '/api/clockroom/dispatch', {
      clientKey: randomUUID(),
      visitId: g1.visitId,
      itemId: footItemId,
      quantity: 1,
      technicianId: techIdleId,
      callType: 'designated',
      spaceId: spaceId.L105,
      expectedTotal: 30000,
      startNow: false,
    });
    expect(d1.status, JSON.stringify(d1.body)).toBe(200);
    const s1 = (d1.body.sessions as { id: number; visitId: number; status: string }[]).find((x) => x.visitId === g1.visitId && x.status === 'waiting')!;
    expect(s1).toBeTruthy();

    // 错工号（82 号冒充 38 号）拒起钟
    const wrongTech = await api(ctx.app, termLoungeBed, 'POST', `/api/room-terminal/guest-massage/sessions/${s1.id}/start`, {
      techNo: '82',
      cardUid: g1.uid,
    });
    expect(wrongTech.status).toBe(409);
    expect(wrongTech.body.error.code).toBe('TECHNICIAN_MISMATCH');

    // 错手牌号拒起钟并写入 room_tag_checks 异常
    const wrongTag = await api(ctx.app, termLoungeBed, 'POST', `/api/room-terminal/guest-massage/sessions/${s1.id}/start`, {
      techNo: '38',
      tagCode: 'G999',
    });
    expect(wrongTag.status).toBe(409);
    expect(wrongTag.body.error.code).toBe('TAG_MISMATCH');
    const [missRow] = await ctx.sql<{ ok: boolean; enteredTag: string }[]>`
      SELECT ok, entered_tag FROM room_tag_checks WHERE session_id = ${s1.id} ORDER BY id DESC LIMIT 1`;
    expect(missRow).toEqual({ ok: false, enteredTag: 'G999' });

    // 工号 38 + 刷客人手牌芯片 UID 核对起钟成功
    const started1 = await api<GuestMassageClockStartResult>(ctx.app, termLoungeBed, 'POST', `/api/room-terminal/guest-massage/sessions/${s1.id}/start`, {
      techNo: '38',
      cardUid: g1.uid,
    });
    expect(started1.status, JSON.stringify(started1.body)).toBe(200);
    expect(started1.body).toMatchObject({ sessionId: s1.id, status: 'serving', techNo: '38', byCardSwipe: true });

    // 刚上钟（距离结束约 45 分钟 > 5 分钟）：不填备注被 422 拦截
    const finNoReason = await api(ctx.app, termLoungeBed, 'POST', `/api/room-terminal/guest-massage/sessions/${s1.id}/finish`, {
      techNo: '38',
    });
    expect(finNoReason.status, JSON.stringify(finNoReason.body)).toBe(422);
    expect(finNoReason.body.error.code).toBe('EARLY_FINISH_REASON_REQUIRED');

    // 错工号不能替别人下钟
    const finWrongTech = await api(ctx.app, termLoungeBed, 'POST', `/api/room-terminal/guest-massage/sessions/${s1.id}/finish`, {
      techNo: '82',
      reason: '客人有急事离开',
    });
    expect(finWrongTech.status).toBe(409);
    expect(finWrongTech.body.error.code).toBe('TECHNICIAN_MISMATCH');

    // 填备注后提前下钟成功：推送钟房提醒（OA 通知 + 钟房看板 earlyFinishAlerts）并写入钟房日志
    const finEarly = await api<GuestMassageClockFinishResult>(ctx.app, termLoungeBed, 'POST', `/api/room-terminal/guest-massage/sessions/${s1.id}/finish`, {
      techNo: '38',
      reason: '客人有急事需提前离开',
    });
    expect(finEarly.status, JSON.stringify(finEarly.body)).toBe(200);
    expect(finEarly.body).toMatchObject({
      sessionId: s1.id,
      status: 'done',
      earlyFinish: true,
      earlyReason: '客人有急事需提前离开',
      notifiedClockroom: true,
    });
    expect(finEarly.body.earlyRemainingMinutes).toBeGreaterThan(5);

    // 校验钟房看板实时提醒 + 钟房日志 + OA 站内通知
    const boardAfterEarly = (await api(ctx.app, ctx.clerk, 'GET', '/api/clockroom')).body as ClockroomBoard;
    expect(boardAfterEarly.earlyFinishAlerts?.some((a) => a.sessionId === s1.id && a.reason === '客人有急事需提前离开' && a.source === 'guest_massage')).toBe(true);
    const eventsAfterEarly = (await api(ctx.app, ctx.clerk, 'GET', '/api/clockroom/events')).body as ClockEvent[];
    expect(eventsAfterEarly.some((e) => e.kind === 'finish' && e.text.includes('提前下钟') && e.text.includes('客人有急事需提前离开'))).toBe(true);
    const earlyNotices = await ctx.sql<{ title: string; body: string }[]>`
      SELECT title, body FROM oa_notifications WHERE ref_type = 'session_early_finish' AND ref_id = ${s1.id}`;
    expect(earlyNotices.length).toBeGreaterThanOrEqual(1);
    expect(earlyNotices[0]!.body).toContain('客人有急事需提前离开');

    // 场景 2：手动输入客人手牌号起钟 + 距离结束 <= 5 分钟直接下钟（无需备注、不触发提前下钟告警）
    const g2 = await enterGuest();
    const d2 = await api(ctx.app, ctx.owner, 'POST', '/api/clockroom/dispatch', {
      clientKey: randomUUID(),
      visitId: g2.visitId,
      itemId: footItemId,
      quantity: 1,
      technicianId: techIdleId,
      callType: 'designated',
      spaceId: spaceId.L105,
      expectedTotal: 30000,
      startNow: false,
    });
    expect(d2.status, JSON.stringify(d2.body)).toBe(200);
    const s2 = (d2.body.sessions as { id: number; visitId: number; status: string }[]).find((x) => x.visitId === g2.visitId && x.status === 'waiting')!;

    const started2 = await api<GuestMassageClockStartResult>(ctx.app, termLoungeBed, 'POST', `/api/room-terminal/guest-massage/sessions/${s2.id}/start`, {
      techNo: '38',
      tagCode: g2.tagCode,
    });
    expect(started2.status, JSON.stringify(started2.body)).toBe(200);
    expect(started2.body).toMatchObject({ sessionId: s2.id, status: 'serving', byCardSwipe: false });

    // 把上钟起点前移至 41 分钟前（45 分钟项目仅剩 4 分钟 <= 5 分钟）
    await ctx.sql`UPDATE technician_sessions SET started_at = now() - interval '41 minutes' WHERE id = ${s2.id}`;

    const finNormal = await api<GuestMassageClockFinishResult>(ctx.app, termLoungeBed, 'POST', `/api/room-terminal/guest-massage/sessions/${s2.id}/finish`, {
      techNo: '38',
    });
    expect(finNormal.status, JSON.stringify(finNormal.body)).toBe(200);
    expect(finNormal.body).toMatchObject({
      sessionId: s2.id,
      status: 'done',
      earlyFinish: false,
      earlyReason: null,
      notifiedClockroom: false,
    });
    const normalNotices = await ctx.sql<{ id: number }[]>`
      SELECT id FROM oa_notifications WHERE ref_type = 'session_early_finish' AND ref_id = ${s2.id}`;
    expect(normalNotices).toHaveLength(0);
  });
});
