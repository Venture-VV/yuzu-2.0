// 店主 2026-12-15 第 3 批 3b（docs/ROOM_BILLING_1215.md 第 4.2 节，迁移 694）：技师服务房「开始计费 / 撤销计费」接上数据库走一遍。
//   · 门店开关「新房费计价」默认关：关着的、打开以前开的房照原来的规矩，不能开始计费（FJ47）；
//   · 开始计费：先把起开费（双人足浴房 2 小时 ¥176）挂进先登记那位的手牌（FJ7、FJ40），重提同一个编号不重复挂；在计费的不能撤房；
//   · 撤销计费：15 分钟内店员能撤，超过要值班经理及以上（FJ13）；写原因，起开费作废、账单合计跟着减，审计记下是不是超时；
//   · 房间结束：房态退房、换房以后在新房退房、收银台最后一位结账，按用的时间挂余下的或差额（只收一次）；
//   · 计费中的房下钟以后不自动转待清（FJ5）；没开始计费的照常自动转待清、不收房费；
//   · 没有「钟房派钟」的岗位开始不了、撤销不了，只看房态的看板上没有房费；
//   · 康美部靠「房间调度」（店主 2026-12-16，迁移 762）换在计费的房、退房，计费单照样跟着走、退房收尾，预览只给房费；
//   · 房费与账单的自检（room_charges）照常通过。
// 时间用改库里的时刻模拟（登记、计费单、钟单往前挪）。全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import type { RoomCategoriesAdmin, RoomCenterBoard, RoomCheckoutPreview, RoomHistory } from '../src/shared/room-center';
import type { RoomCenterRules } from '../src/shared/room-center-rules';
import type { RoomFeePlan } from '../src/shared/room-fees';
import type { SpaceLedger } from '../src/shared/spaces';
import { frontdeskChecks } from '../src/server/modules/frontdesk/checks';
import { sweepAutoDirty } from '../src/server/modules/room-center-auto';
import { pinBusinessDayAwayFromNow } from './business-day-pin';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;
let foot = 0;
const tech: Record<string, number> = {};
const spaceId: Record<string, number> = {};
let tagNo = 0;
/** 第一次打开「新房费计价」的时刻（关掉以后留着） */
let onSince = '';

const SPACES_CSV = [
  '楼层,区域字母,编码,业态,容量(人),建议显示名,面积,编码图原始标注,备注',
  'L3,F,F311,足浴,2,合成足浴一号,,合成 F311,',
  'L3,F,F312,足浴,2,合成足浴二号,,合成 F312,',
  'L3,F,F313,足浴,2,合成足浴三号,,合成 F313,',
].join('\r\n');

/** 双人足浴房：按小时 ¥88，起开 2 小时，整点后 10 分钟内不加收 */
const HOURLY: RoomFeePlan = {
  mode: 'hourly',
  hourPrice: 8800,
  minHours: 2,
  graceMinutes: 10,
  autoPackage: false,
  nightPrice: null,
  packages: [],
  openAsk: 'ask',
  freeForService: true,
  corkage: false,
  capacityBlock: false,
};

const board = async () => (await api(ctx.app, ctx.clerk, 'GET', '/api/room-center')).body as RoomCenterBoard;
const room = async (code: string) => (await board()).rooms.find((r) => r.code === code)!;
const on = (code: string, action: string) => `/api/room-center/rooms/${spaceId[code]}/${action}`;
const errCode = (r: { body: unknown }) => (r.body as { error?: { code?: string } }).error?.code;
const enter = async (n = 1) => {
  const guests = Array.from({ length: n }, () => {
    tagNo += 1;
    return { tagCode: `F${String(tagNo).padStart(3, '0')}`, zone: 'female' as const };
  });
  const r = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return (r.body.visits as { id: number }[]).map((v, i) => ({ visitId: v.id, tagCode: guests[i]!.tagCode }));
};
const register = async (code: string, tagCode: string, techNo: string, join = false) => {
  const r = await api(ctx.app, ctx.clerk, 'POST', on(code, 'register'), {
    clientKey: randomUUID(),
    itemId: foot,
    tier: 'standard',
    quantity: 1,
    callType: 'designated',
    sellerNo: 'clerk',
    note: '',
    start: 'now',
    expectedTotal: 19800,
    tagCode,
    technicianId: tech[techNo],
    ...(join ? { join: true } : {}),
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const act = async (code: string, action: string, body: Record<string, unknown> = {}, cookie = ctx.clerk) =>
  api(ctx.app, cookie, 'POST', on(code, action), { clientKey: randomUUID(), expectedVersion: (await room(code)).version, ...body });
const bill = async (visitId: number) =>
  (await api(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/visits/${visitId}`)).body as {
    bill: { amountCents: number };
    lines: { id: number; name: string; status: string; amount: number; voidReason?: string | null }[];
  };
/** 这位客人账上的房费明细（有效的、作废的） */
const feeLines = async (visitId: number) => (await bill(visitId)).lines.filter((l) => l.name.includes('房费'));
const finish = (sessionId: number) => api(ctx.app, ctx.clerk, 'POST', `/api/clockroom/sessions/${sessionId}/finish`);
const finishAll = async (code: string) => {
  for (const g of (await room(code)).guests) for (const s of g.sessions) if (s.status === 'serving') expect((await finish(s.id)).status).toBe(200);
};
const preview = async (code: string) => (await api(ctx.app, ctx.clerk, 'GET', on(code, 'checkout-preview'))).body as RoomCheckoutPreview;
const history = async (code: string) => (await api(ctx.app, ctx.clerk, 'GET', on(code, 'history'))).body as RoomHistory;
const rules = async (patch: Record<string, unknown>) => {
  const cur = (await api(ctx.app, ctx.owner, 'GET', '/api/admin/room-center-rules')).body as RoomCenterRules;
  const r = await api(ctx.app, ctx.owner, 'PUT', '/api/admin/room-center-rules', { ...cur, ...patch });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as RoomCenterRules;
};
const runs = (code: string) =>
  ctx.sql<{ id: number; spaceId: number; status: string; segments: unknown[]; revokeReason: string | null; visitId: number }[]>`
    SELECT id, space_id, status, segments, revoke_reason, visit_id FROM room_fee_runs WHERE space_id = ${spaceId[code]!} ORDER BY id`;
/** 这间房开房、开始计费已经过了 minutes 分钟：登记（有触发器拦着，临时关掉）、计费单开始与每段的时刻一起往前挪 */
const age = (code: string, minutes: number) =>
  ctx.sql.begin(async (tx) => {
    await tx`ALTER TABLE room_registrations DISABLE TRIGGER USER`;
    await tx`UPDATE room_registrations SET opened_at = opened_at - make_interval(mins => ${minutes}) WHERE space_id = ${spaceId[code]!} AND status = 'open'`;
    await tx`ALTER TABLE room_registrations ENABLE TRIGGER USER`;
    await tx`
      UPDATE room_fee_runs SET started_at = started_at - make_interval(mins => ${minutes}),
        segments = (SELECT jsonb_agg(jsonb_set(s, '{at}', to_jsonb(to_char(((s->>'at')::timestamptz - make_interval(mins => ${minutes})) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) ORDER BY n)
                    FROM jsonb_array_elements(segments) WITH ORDINALITY AS t(s, n))
      WHERE space_id = ${spaceId[code]!} AND status = 'running'`;
  });
/** 已下钟的钟单往前挪（模拟下钟后过了多久） */
const ageEnd = (code: string, minutes: number) =>
  ctx.sql`UPDATE technician_sessions SET ended_at = ended_at - make_interval(mins => ${minutes}), started_at = started_at - make_interval(mins => ${minutes})
          WHERE space_id = ${spaceId[code]!} AND status = 'done'`;
const checkout = async (code: string) => {
  const p = await preview(code);
  const r = await act(code, 'checkout', { seenUnpaid: p.unpaidTotal, inHouse: true, seenRoomFee: p.roomFee ? p.roomFee.amount : null });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return p;
};
const clean = async (code: string) => {
  if ((await room(code)).status === 'dirty') expect((await act(code, 'cleaned')).status).toBe(200);
};
const pay = async (visitId: number) => {
  const p = (await api(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/checkout-preview?ids=${visitId}`)).body;
  const r = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkouts', {
    clientKey: randomUUID(),
    visitIds: [visitId],
    expectedTotal: p.totalAmount,
    payments: [{ method: 'cash', amount: p.totalAmount }],
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const selfCheck = async () => {
  const c = (await frontdeskChecks(ctx.sql)).find((x) => x.key === 'room_charges')!;
  expect(c.ok, c.detail).toBe(true);
};

beforeAll(async () => {
  ctx = await setup();
  await pinBusinessDayAwayFromNow(ctx);
  const imp = await api(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/imports', { kind: 'spaces', fileName: 'spaces.csv', csv: SPACES_CSV, encoding: 'UTF-8', clientKey: randomUUID() });
  expect(imp.status, JSON.stringify(imp.body)).toBe(201);
  for (const s of ((await api(ctx.app, ctx.owner, 'GET', '/api/admin/spaces')).body as SpaceLedger).spaces) spaceId[s.code] = s.id;
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'F', from: 1, to: 60, width: 3, zone: 'female' })).status).toBe(200);
  const item = await api(ctx.app, ctx.owner, 'POST', '/api/items', { name: '足疗', category: '足疗', durationMinutes: 90, technicianRequired: true, price: 19800 });
  foot = item.body.items.find((i: { name: string }) => i.name === '足疗').id;
  for (const no of ['01', '02', '03', '04']) {
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/technicians', { techNo: no, name: `技师${no}`, gender: 'female', grade: 'professional' });
    tech[no] = r.body.technicians.find((t: { techNo: string }) => t.techNo === no).id;
  }
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/technicians/rules', { enabled: true })).status).toBe(200);
  for (const no of Object.keys(tech)) expect((await api(ctx.app, ctx.clerk, 'POST', `/api/clockroom/technicians/${tech[no]}/state`, { action: 'sign_in' })).status).toBe(200);
  // 开房即上钟（技师到房核对另见 room-center-v8237.test.ts）
  await rules({ tagCheck: false });
  // 足浴这个业态归的房型设成按小时收
  const cats = ((await api(ctx.app, ctx.owner, 'GET', '/api/admin/room-categories')).body as RoomCategoriesAdmin).categories;
  const cat = cats.find((c) => c.active && c.businessTypes.includes('足浴'));
  expect(cat, JSON.stringify(cats.map((c) => [c.name, c.businessTypes]))).toBeTruthy();
  const fp = await api(ctx.app, ctx.owner, 'PUT', `/api/admin/room-categories/${cat!.id}/fee-plan`, HOURLY);
  expect(fp.status, JSON.stringify(fp.body)).toBe(200);
});
afterAll(async () => ctx?.close());

test('新房费计价：开始计费、撤销计费、房间结束补差', async ({ step }) => {
  await step('开关默认关：开了房也不能开始计费、卡片上没有房费；打开以前开的房照旧（FJ47）', async () => {
    const r0 = (await api(ctx.app, ctx.owner, 'GET', '/api/admin/room-center-rules')).body as RoomCenterRules;
    expect(r0.newRoomFee).toEqual({ enabled: false, since: null });
    const [g] = await enter();
    await register('F311', g!.tagCode, '01');
    expect((await room('F311')).fee ?? null).toBeNull();
    const off = await act('F311', 'fee-start');
    expect([off.status, errCode(off)]).toEqual([422, 'NEW_ROOM_FEE_OFF']);
    // 店员不能改开关
    const cur = (await api(ctx.app, ctx.owner, 'GET', '/api/admin/room-center-rules')).body as RoomCenterRules;
    expect((await api(ctx.app, ctx.clerk, 'PUT', '/api/admin/room-center-rules', { ...cur, newRoomFee: { enabled: true } })).status).toBe(403);
    await age('F311', 5);
    const r1 = await rules({ newRoomFee: { enabled: true } });
    onSince = r1.newRoomFee.since!;
    expect(r1.newRoomFee.enabled).toBe(true);
    expect(Date.parse(r1.newRoomFee.since!)).toBeGreaterThan(Date.now() - 60_000);
    // 再存一遍不改打开的时刻
    expect((await rules({ tagCheck: false })).newRoomFee).toEqual(r1.newRoomFee);
    expect((await room('F311')).fee ?? null).toBeNull();
    const later = await act('F311', 'fee-start');
    expect([later.status, errCode(later)]).toEqual([422, 'NEW_ROOM_FEE_LATER']);
    await finishAll('F311');
    expect((await checkout('F311')).roomFee).toBeNull();
    await clean('F311');
  });

  await step('开始计费：起开 2 小时 ¥176 挂进先登记的那位；重提同一个编号不重复挂；在计费不能再开始、不能撤房', async () => {
    const [g, h] = await enter(2);
    await register('F311', g!.tagCode, '01');
    await register('F311', h!.tagCode, '02', true);
    const card = (await room('F311')).fee;
    expect(card).toMatchObject({ status: 'off', runId: null, choices: [] });
    expect(card!.startText).toContain('¥176');
    const key = randomUUID();
    const version = (await room('F311')).version;
    const body = { clientKey: key, expectedVersion: version, choice: '' };
    const first = await api(ctx.app, ctx.clerk, 'POST', on('F311', 'fee-start'), body);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const again = await api(ctx.app, ctx.clerk, 'POST', on('F311', 'fee-start'), body);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect((await feeLines(g!.visitId)).map((l) => [l.status, l.amount])).toEqual([['active', 17600]]);
    expect(await feeLines(h!.visitId)).toEqual([]);
    expect((await bill(g!.visitId)).bill.amountCents).toBe(19800 + 17600);
    const [run] = await runs('F311');
    expect(run).toMatchObject({ status: 'running', visitId: g!.visitId });
    expect(run!.segments).toHaveLength(1);
    expect((await room('F311')).fee).toMatchObject({ status: 'running', runId: run!.id, amount: 17600 });
    const dup = await act('F311', 'fee-start');
    expect([dup.status, errCode(dup)]).toEqual([409, 'FEE_RUNNING']);
    const revokeRoom = await act('F311', 'revoke', { reason: '开错了' });
    expect([revokeRoom.status, errCode(revokeRoom)]).toEqual([409, 'FEE_RUNNING']);
    // 开始计费、挂起开费都记成「房费」房间事件
    const texts = (await history('F311')).rows.filter((x) => x.kind === 'room_fee').map((x) => x.text);
    expect(
      texts.some((t) => t.startsWith('开始计费 · 房费挂手牌') && t.includes('先挂 ¥176')),
      JSON.stringify(texts),
    ).toBe(true);
    expect(
      texts.some((t) => t.includes('房费 ¥176')),
      JSON.stringify(texts),
    ).toBe(true);
    await selfCheck();
  });

  await step('没有「钟房派钟」的岗位开始不了、撤销不了；只看房态的看板上没有房费', async () => {
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/staff', { username: 'km_fee', displayName: 'km_fee', position: 'kangmei.staff', password: PASSWORD });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    await ctx.sql`UPDATE staff SET must_change_password = false WHERE username = 'km_fee'`;
    const km = await login(ctx.app, 'km_fee');
    const card = await room('F311');
    expect((await act('F311', 'fee-revoke', { runId: card.fee!.runId, reason: '客人不续房' }, km)).status).toBe(403);
    expect((await act('F311', 'fee-start', {}, km)).status).toBe(403);
    const seen = ((await api(ctx.app, km, 'GET', '/api/room-center')).body as RoomCenterBoard).rooms.find((x) => x.code === 'F311')!;
    expect(seen.fee ?? null).toBeNull();
    expect((await runs('F311')).map((x) => x.status)).toEqual(['running']);
  });

  await step('15 分钟内店员能撤销计费：要写原因；起开费作废、账单减回去，卡片回到未计费；审计记下', async () => {
    const r = await room('F311');
    const g = r.guests[0]!;
    const short = await act('F311', 'fee-revoke', { runId: r.fee!.runId, reason: '错' });
    expect(short.status).toBe(400);
    const wrongRun = await act('F311', 'fee-revoke', { runId: r.fee!.runId! + 999, reason: '客人不续房' });
    expect([wrongRun.status, errCode(wrongRun)]).toEqual([409, 'FEE_NOT_RUNNING']);
    const ok = await act('F311', 'fee-revoke', { runId: r.fee!.runId, reason: '客人不续房' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((await feeLines(g.visitId)).map((l) => [l.status, l.amount])).toEqual([['voided', 17600]]);
    expect((await bill(g.visitId)).bill.amountCents).toBe(19800);
    expect((await runs('F311')).map((x) => [x.status, x.revokeReason])).toEqual([['revoked', '客人不续房']]);
    expect((await room('F311')).fee).toMatchObject({ status: 'off' });
    const [audit] = await ctx.sql<{ detail: { late: boolean; amount: number; reason: string } }[]>`
      SELECT detail FROM audit_logs WHERE action = 'room_fee_revoke' ORDER BY id DESC LIMIT 1`;
    expect(audit!.detail).toMatchObject({ late: false, amount: 17600, reason: '客人不续房' });
    expect((await history('F311')).rows.some((x) => x.kind === 'room_fee' && x.text.startsWith('撤销计费') && x.text.includes('原因：客人不续房'))).toBe(true);
    await selfCheck();
  });

  await step('超过 15 分钟店员撤不了，要值班经理及以上；房态退房按用的时间补差（用了 2 小时 30 分 = 3 小时 ¥264，补 ¥88）', async () => {
    expect((await act('F311', 'fee-start')).status).toBe(200);
    await age('F311', 20);
    const r = await room('F311');
    const late = await act('F311', 'fee-revoke', { runId: r.fee!.runId, reason: '客人不续房' });
    expect(late.status).toBe(403);
    await age('F311', 130);
    await finishAll('F311');
    const p = await preview('F311');
    expect(p.roomFee).toMatchObject({ mode: 'plan', amount: 8800, alreadyCharged: 17600, tagCode: r.guests[0]!.tagCode });
    // 没带看过的房费不许退
    const blind = await act('F311', 'checkout', { seenUnpaid: p.unpaidTotal, inHouse: true });
    expect(errCode(blind)).toBe('ROOM_FEE_CONFIRM');
    await checkout('F311');
    const g = r.guests[0]!;
    expect((await feeLines(g.visitId)).filter((l) => l.status === 'active').map((l) => l.amount)).toEqual([17600, 8800]);
    expect((await bill(g.visitId)).bill.amountCents).toBe(19800 + 17600 + 8800);
    expect((await runs('F311')).map((x) => x.status)).toEqual(['revoked', 'ended']);
    await selfCheck();
    await clean('F311');
  });

  await step('值班经理及以上超时也能撤，审计记「超时」', async () => {
    const [g] = await enter();
    await register('F311', g!.tagCode, '03');
    expect((await act('F311', 'fee-start')).status).toBe(200);
    await age('F311', 30);
    const r = await room('F311');
    const ok = await act('F311', 'fee-revoke', { runId: r.fee!.runId, reason: '店长同意免房费' }, ctx.owner);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const [audit] = await ctx.sql<{ detail: { late: boolean } }[]>`SELECT detail FROM audit_logs WHERE action = 'room_fee_revoke' ORDER BY id DESC LIMIT 1`;
    expect(audit!.detail.late).toBe(true);
    expect(await feeLines(g!.visitId)).toEqual([expect.objectContaining({ status: 'voided', amount: 17600 })]);
    // 没在计费的房退房不收房费
    await finishAll('F311');
    expect((await checkout('F311')).roomFee).toBeNull();
    expect((await feeLines(g!.visitId)).filter((l) => l.status === 'active')).toEqual([]);
    await clean('F311');
  });

  await step('换房：计费单跟着客人走（分段），在新房退房补差，旧房转待清', async () => {
    const [g] = await enter();
    await register('F312', g!.tagCode, '01');
    expect((await act('F312', 'fee-start')).status).toBe(200);
    await age('F312', 60);
    const mv = await act('F312', 'move', { toSpaceId: spaceId.F313, note: '' });
    expect(mv.status, JSON.stringify(mv.body)).toBe(200);
    expect((await room('F312')).fee ?? null).toBeNull();
    const after = await runs('F313');
    expect(after.map((x) => [x.status, x.segments.length])).toEqual([['running', 2]]);
    expect((await room('F313')).fee).toMatchObject({ status: 'running', runId: after[0]!.id });
    await age('F313', 90);
    await finishAll('F313');
    const p = await checkout('F313');
    expect(p.roomFee).toMatchObject({ mode: 'plan', amount: 8800, alreadyCharged: 17600 });
    expect((await feeLines(g!.visitId)).filter((l) => l.status === 'active').map((l) => l.amount)).toEqual([17600, 8800]);
    expect((await runs('F313')).map((x) => x.status)).toEqual(['ended']);
    await clean('F312');
    await clean('F313');
    await selfCheck();
  });

  await step('康美部靠「房间调度」（店主 2026-12-16，迁移 762）换在计费的房、退房：计费单照样跟着走、退房补差收尾；预览只给房费', async () => {
    const km = await login(ctx.app, 'km_fee');
    const [g] = await enter();
    await register('F312', g!.tagCode, '02');
    expect((await act('F312', 'fee-start')).status).toBe(200);
    await age('F312', 60);
    const mv = await act('F312', 'move', { toSpaceId: spaceId.F313, note: '' }, km);
    expect(mv.status, JSON.stringify(mv.body)).toBe(200);
    expect((await runs('F313')).filter((x) => x.status === 'running').map((x) => x.segments.length)).toEqual([2]);
    await age('F313', 90);
    await finishAll('F313');
    const p = (await api(ctx.app, km, 'GET', on('F313', 'checkout-preview'))).body as RoomCheckoutPreview;
    expect(p.statusOnly).toBe(true);
    expect(p.roomFee).toMatchObject({ mode: 'plan', amount: 8800, alreadyCharged: 17600 });
    expect(p.roomFee!.overnight).toBeUndefined();
    expect([p.unpaidTotal, p.guests[0]!.billAmount]).toEqual([0, 0]);
    const out = await act('F313', 'checkout', { seenUnpaid: p.unpaidTotal, inHouse: true, seenRoomFee: p.roomFee!.amount }, km);
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect((await feeLines(g!.visitId)).filter((l) => l.status === 'active').map((l) => l.amount)).toEqual([17600, 8800]);
    expect((await runs('F313')).map((x) => x.status)).toEqual(['ended', 'ended']);
    await clean('F312');
    await clean('F313');
    await selfCheck();
  });

  await step('计费中的房下钟以后不自动转待清（FJ5）；没开始计费的照常自动转待清、不收房费', async () => {
    await rules({ autoDirtyMinutes: 20 });
    const [g] = await enter();
    const [h] = await enter();
    await register('F311', g!.tagCode, '01');
    await register('F312', h!.tagCode, '02');
    expect((await act('F311', 'fee-start')).status).toBe(200);
    await finishAll('F311');
    await finishAll('F312');
    await ageEnd('F311', 60);
    await ageEnd('F312', 60);
    const sweep = () => sweepAutoDirty({ sql: ctx.sql, config: ctx.config }, new Date());
    await sweep();
    await sweep();
    expect((await room('F311')).status).toBe('in_use');
    expect((await room('F311')).autoDirtyAt ?? null).toBeNull();
    expect((await room('F312')).status).toBe('dirty');
    expect(await feeLines(h!.visitId)).toEqual([]);
    await clean('F312');
    // 收银台：最后一位结账时按用的时间补差，房间转待清
    await age('F311', 150);
    const cp = (await api(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/checkout-preview?ids=${g!.visitId}`)).body as {
      visits: { visitId: number; roomFees: { amount: number }[] }[];
    };
    expect(cp.visits[0]!.roomFees.map((f) => f.amount)).toEqual([8800]);
    await pay(g!.visitId);
    expect((await feeLines(g!.visitId)).filter((l) => l.status === 'active').map((l) => l.amount)).toEqual([17600, 8800]);
    expect((await runs('F311')).at(-1)!.status).toBe('ended');
    expect((await room('F311')).status).toBe('dirty');
    await clean('F311');
    await selfCheck();
  });

  await step('关掉开关：新开的房回到原来的规矩，卡片上没有房费', async () => {
    const r = await rules({ newRoomFee: { enabled: false } });
    // 关掉留着打开的时刻（打开过的店结账还要照计费单收完在计费的房）；再打开记新的时刻
    expect(r.newRoomFee).toEqual({ enabled: false, since: onSince });
    const again = await rules({ newRoomFee: { enabled: true } });
    expect(Date.parse(again.newRoomFee.since!)).toBeGreaterThan(Date.parse(onSince));
    expect((await rules({ newRoomFee: { enabled: false } })).newRoomFee).toEqual({ enabled: false, since: again.newRoomFee.since });
    const [g] = await enter();
    await register('F311', g!.tagCode, '01');
    expect((await room('F311')).fee ?? null).toBeNull();
    const off = await act('F311', 'fee-start');
    expect([off.status, errCode(off)]).toEqual([422, 'NEW_ROOM_FEE_OFF']);
    await finishAll('F311');
    expect((await checkout('F311')).roomFee).toBeNull();
    await clean('F311');
  });
});
