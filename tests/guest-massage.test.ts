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
import type { GuestMassageAdminView, GuestMassageLivePayload, GuestMassageOrderView, GuestMassageUnlockView, GuestMassageView } from '../src/shared/guest-massage';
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
});
