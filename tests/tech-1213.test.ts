// 技师功能优化 1（店主 2026-12-13，docs/TECH_1213.md）第 3、4、6 条：
//   · 提成绩效：人数、岗位与名册一致；按提成板块分列；上钟数、扩钟；只给「技师提成绩效」；导出勾选的几位并记审计；
//   · 离职与复职：停用记离职日期、名册不再列；复职清掉离职日期，岗位与组别照旧；
//   · 班次结束自动下牌：规则关着不动；开了以后手上没钟的马上下牌，在钟上的记下钟后下牌、不再接新钟，
//     下钟时下牌；下钟时已进了下一个班次的留在牌上；人工下了牌的不动；每位每个班次只做一次；开关只给有权限的；
//   · 预约技师（第 5 条）：四个必填；待支付 → 待接单 → 待确认 → 待使用 → 到店；没走完的不能到店；技师邀约跳过接单；提成人按工号找；原样重提不重复建。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { test } from './steps';
import { businessDayStart } from '@shared/business-date';
import type { TechBookingList, TechBookingRow } from '@shared/tech-bookings';
import type { TechPerformance } from '@shared/technician-performance';
import type { Actor, Deps } from '../src/server/lib/context';
import { finishSession } from '../src/server/modules/clockroom';
import { sweepShiftEnds } from '../src/server/modules/technician-shift-end';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;
let spa = 0;
let tagNo = 0;
let date = '';
const tech: Record<string, number> = {};

const board = async () => (await api(ctx.app, ctx.clerk, 'GET', '/api/clockroom')).body;
const enter = async () => {
  tagNo += 1;
  const r = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode: `M${String(tagNo).padStart(3, '0')}`, zone: 'female' }] });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.visits[0].id as number;
};
const dispatch = (body: Record<string, unknown>) => api(ctx.app, ctx.clerk, 'POST', '/api/clockroom/dispatch', { clientKey: randomUUID(), quantity: 1, startNow: true, ...body });
const sessionOf = async (visitId: number) => ((await board()).sessions as { id: number; visitId: number; techNo: string }[]).find((s) => s.visitId === visitId)!;
const served = (sessionId: number, minutes: number) => ctx.sql`UPDATE technician_sessions SET started_at = now() - make_interval(mins => ${minutes}) WHERE id = ${sessionId}`;
const pay = async (visitId: number) => {
  const preview = (await api(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/checkout-preview?ids=${visitId}`)).body;
  const r = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkouts', {
    clientKey: randomUUID(),
    visitIds: [visitId],
    expectedTotal: preview.totalAmount,
    payments: [{ method: 'cash', amount: preview.totalAmount }],
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { id: number };
};
const addTech = async (no: string, extra: Record<string, unknown> = {}) => {
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/technicians', { techNo: no, name: `技师${no}`, gender: 'female', grade: 'professional', ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  tech[no] = r.body.technicians.find((t: { techNo: string }) => t.techNo === no).id;
  return tech[no]!;
};
const signIn = async (no: string) => expect((await api(ctx.app, ctx.clerk, 'POST', `/api/clockroom/technicians/${tech[no]}/state`, { action: 'sign_in' })).status).toBe(200);
const stateOf = async (no: string) => ((await board()).technicians as { techNo: string; state: string; offAfterSession?: boolean }[]).find((t) => t.techNo === no)!;

const BOARDS = {
  boards: [
    { key: 'spa', name: 'SPA·采耳·中医', professional: 190, premium: 210 },
    { key: 'care', name: '康养·足疗', professional: 140, premium: 160 },
  ],
  categories: { SPA身体: 'spa' },
  items: {},
};

beforeAll(async () => {
  ctx = await setup();
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'M', from: 1, to: 60, width: 3, zone: 'female' })).status).toBe(200);
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/items', { technicianRequired: true, name: '瑞典按摩', category: 'SPA身体', durationMinutes: 60, price: 39800 });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  spa = r.body.items.find((i: { name: string }) => i.name === '瑞典按摩').id;
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/technicians/rules', { enabled: true })).status).toBe(200);
  date = (await board()).businessDate;
}, 90_000);
afterAll(async () => ctx.close());

describe('提成绩效（第 3 条）', () => {
  it('在职的都列、按板块分列提成；上钟数与扩钟；只给「技师提成绩效」；导出勾选的几位并记审计', async () => {
    await addTech('71', { kind: 'SPA' });
    await addTech('72', { kind: '足浴' });
    const put = await api(ctx.app, ctx.owner, 'PUT', '/api/admin/technicians/commission', { rules: { base: { kind: 'percent', rateBp: 4000 }, designatedBonus: 0, items: {}, perMinute: BOARDS } });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    await signIn('71');
    const visit = await enter();
    expect((await dispatch({ visitId: visit, itemId: spa, technicianId: tech['71'], callType: 'designated', expectedTotal: 39800 })).status).toBe(200);
    await served((await sessionOf(visit)).id, 70);
    await pay(visit);

    const perf = await api<TechPerformance>(ctx.app, ctx.owner, 'GET', `/api/technician-admin/performance?from=${date}&to=${date}`);
    expect(perf.status, JSON.stringify(perf.body)).toBe(200);
    expect(perf.body.boards).toEqual(['SPA·采耳·中医', '康养·足疗']);
    const r71 = perf.body.rows.find((r) => r.techNo === '71')!;
    expect(r71).toMatchObject({ kind: 'SPA', clocks: 1, designated: 1, extension: 0, amount: 39800, commission: 13300 });
    expect(r71.byBoard).toEqual({ 'SPA·采耳·中医': 13300 });
    // 没上钟的在职技师也列（人数与名册一致）
    expect(perf.body.rows.find((r) => r.techNo === '72')).toMatchObject({ kind: '足浴', clocks: 0, commission: 0 });
    const roster = (await api(ctx.app, ctx.owner, 'GET', '/api/admin/technicians')).body.technicians as { active: boolean }[];
    expect(perf.body.rows.filter((r) => r.active)).toHaveLength(roster.filter((t) => t.active).length);

    // 只给「技师提成绩效」：店员看不到、导不了
    expect((await api(ctx.app, ctx.clerk, 'GET', `/api/technician-admin/performance?from=${date}&to=${date}`)).status).toBe(403);
    expect((await api(ctx.app, ctx.clerk, 'GET', `/api/technician-admin/performance.csv?from=${date}&to=${date}`)).status).toBe(403);

    // 导出勾上的一位：只有这一位、岗位小计与合计；记审计
    const csv = await ctx.app.inject({ method: 'GET', url: `/api/technician-admin/performance.csv?from=${date}&to=${date}&ids=${tech['71']}`, headers: { cookie: ctx.owner } });
    expect(csv.statusCode).toBe(200);
    expect(csv.body).toContain('技师71');
    expect(csv.body).not.toContain('技师72');
    expect(csv.body).toContain('SPA小计');
    expect(csv.body).toContain('133.00');
    const [audit] = await ctx.sql<{ detail: { technicians: number; picked: boolean } }[]>`
      SELECT detail FROM audit_logs WHERE action = 'export' AND target_type = 'technician_performance' ORDER BY id DESC LIMIT 1`;
    expect(audit!.detail).toMatchObject({ technicians: 1, picked: true });
    // 勾了不在名单里的拒绝
    expect((await api(ctx.app, ctx.owner, 'GET', `/api/technician-admin/performance.csv?from=${date}&to=${date}&ids=999999`)).status).toBe(400);
  });

  it('方案 A 双口径：下钟后实时计入待结账预计提成（含加钟分摊），结账后平滑转入已结账不重复，反结账回落、退项移除', async () => {
    await signIn('72');
    const visit = await enter();
    expect((await dispatch({ visitId: visit, itemId: spa, technicianId: tech['72'], callType: 'designated', expectedTotal: 39800 })).status).toBe(200);
    const s = await sessionOf(visit);
    // 加钟 1 钟（同一钟单 2 条明细），测试实际分钟分摊不翻倍
    expect((await api(ctx.app, ctx.clerk, 'POST', `/api/clockroom/sessions/${s.id}/extend`, { clientKey: randomUUID(), quantity: 1, expectedTotal: 39800 })).status).toBe(200);
    await served(s.id, 120);

    // 1. 还在上钟中（未下钟）：不计入已结账，也不计入已下钟待结账
    const beforeFinish = await api<TechPerformance>(ctx.app, ctx.owner, 'GET', `/api/technician-admin/performance?from=${date}&to=${date}`);
    expect(beforeFinish.status).toBe(200);
    const r72Serving = beforeFinish.body.rows.find((r) => r.techNo === '72')!;
    expect(r72Serving).toMatchObject({ clocks: 0, commission: 0 });
    expect(r72Serving.unsettled).toMatchObject({ clocks: 0, commission: 0 });

    // 2. 技师下钟但客人尚未结账：立即进入 unsettled（120 分钟 × ¥1.90 = ¥228.00），已结账仍为 0
    expect((await api(ctx.app, ctx.clerk, 'POST', `/api/clockroom/sessions/${s.id}/finish`)).status).toBe(200);
    const afterFinish = await api<TechPerformance>(ctx.app, ctx.owner, 'GET', `/api/technician-admin/performance?from=${date}&to=${date}`);
    expect(afterFinish.status).toBe(200);
    const r72Done = afterFinish.body.rows.find((r) => r.techNo === '72')!;
    expect(r72Done).toMatchObject({ clocks: 0, commission: 0 });
    expect(r72Done.unsettled).toMatchObject({
      clocks: 2,
      designated: 1,
      extension: 1,
      amount: 79600,
      commission: 22800,
      byBoard: { 'SPA·采耳·中医': 22800 },
    });
    // CSV 导出：已结账列仍为 0，末尾附已下钟待结账两列（2 钟，228.00）
    const csvPending = await ctx.app.inject({ method: 'GET', url: `/api/technician-admin/performance.csv?from=${date}&to=${date}&ids=${tech['72']}`, headers: { cookie: ctx.owner } });
    expect(csvPending.statusCode).toBe(200);
    expect(csvPending.body).toContain('已下钟待结账钟数,已下钟待结账预计提成（元）');
    expect(csvPending.body).toContain(',2,228.00');

    // 3. 前台结账：unsettled 立即归零，正式已结账字段精确接棒，不重复计入
    const paid = await pay(visit);
    const afterPay = await api<TechPerformance>(ctx.app, ctx.owner, 'GET', `/api/technician-admin/performance?from=${date}&to=${date}`);
    const r72Paid = afterPay.body.rows.find((r) => r.techNo === '72')!;
    expect(r72Paid).toMatchObject({ clocks: 2, designated: 1, extension: 1, amount: 79600, commission: 22800, byBoard: { 'SPA·采耳·中医': 22800 } });
    expect(r72Paid.unsettled).toMatchObject({ clocks: 0, commission: 0 });

    // 4. 同日反结账重开（尚未重新结账）：原结账正负相抵归 0，已下钟钟单回到 unsettled 等待重结
    expect((await api(ctx.app, ctx.owner, 'POST', `/api/frontdesk/checkouts/${paid.id}/void`, { reason: '收款方式改记' })).status).toBe(200);
    const afterVoidCheckout = await api<TechPerformance>(ctx.app, ctx.owner, 'GET', `/api/technician-admin/performance?from=${date}&to=${date}`);
    const r72Reopened = afterVoidCheckout.body.rows.find((r) => r.techNo === '72')!;
    expect(r72Reopened).toMatchObject({ clocks: 0, commission: 0 });
    expect(r72Reopened.unsettled).toMatchObject({ clocks: 2, commission: 22800 });

    // 5. 未结账状态下作废其中一条明细：待结账实时减少且不报错；两条都作废后彻底归零
    const vDetail = (await api(ctx.app, ctx.owner, 'GET', `/api/frontdesk/visits/${visit}`)).body as { lines: { id: number; status: string }[] };
    const activeLines = vDetail.lines.filter((l) => l.status === 'active');
    expect(activeLines).toHaveLength(2);
    for (const l of activeLines) {
      expect((await api(ctx.app, ctx.owner, 'POST', `/api/frontdesk/lines/${l.id}/void`, { reason: '客人改项' })).status).toBe(200);
    }
    const afterVoidLines = await api<TechPerformance>(ctx.app, ctx.owner, 'GET', `/api/technician-admin/performance?from=${date}&to=${date}`);
    const r72Cleared = afterVoidLines.body.rows.find((r) => r.techNo === '72')!;
    expect(r72Cleared).toMatchObject({ clocks: 0, commission: 0 });
    expect(r72Cleared.unsettled).toMatchObject({ clocks: 0, commission: 0 });
  });
});

describe('离职与复职（第 4 条）', () => {
  it('停用记离职日期；复职清掉离职日期，岗位与组别照旧，回到名册', async () => {
    const id = await addTech('73', { kind: '按摩' });
    const g = await api(ctx.app, ctx.owner, 'POST', '/api/technician-admin/groups', { name: '一组', memberIds: [id] });
    expect(g.status, JSON.stringify(g.body)).toBe(200);
    const groupId = (g.body.groups as { id: number; name: string }[]).find((x) => x.name === '一组')!.id;
    const body = { name: '技师73', gender: 'female', grade: 'professional', skills: [], note: '', sortOrder: 0 };
    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/admin/technicians/${id}`, { ...body, active: false })).status).toBe(200);
    const [left] = await ctx.sql<{ leftOn: string | null; active: boolean }[]>`SELECT left_on::text, active FROM technicians WHERE id = ${id}`;
    expect(left).toMatchObject({ active: false, leftOn: date });
    // 店员不能复职
    expect((await api(ctx.app, ctx.clerk, 'PUT', `/api/admin/technicians/${id}`, { ...body, active: true })).status).toBe(403);
    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/admin/technicians/${id}`, { ...body, name: '技师73复', active: true })).status).toBe(200);
    const [back] = await ctx.sql<{ leftOn: string | null; active: boolean; kind: string; groupId: number; name: string }[]>`
      SELECT left_on::text, active, kind, group_id, name FROM technicians WHERE id = ${id}`;
    expect(back).toMatchObject({ active: true, leftOn: null, kind: '按摩', groupId, name: '技师73复' });
  });
});

test('班次结束自动下牌（第 6 条）', async ({ step: checkStep }) => {
  const actor = (): Actor => ({ id: ctx.ownerId, username: 'owner', displayName: '测试店主', role: 'owner', duties: [], mustChangePassword: false });
  const deps = () => ({ sql: ctx.sql, config: ctx.config }) as unknown as Deps;
  let zero = 0;
  const at = (minute: number) => new Date(zero + minute * 60_000);
  const shiftEvents = async (no: string): Promise<{ kind: string; detail: Record<string, unknown> }[]> => [
    ...(await ctx.sql<{ kind: string; detail: Record<string, unknown> }[]>`
      SELECT kind, detail FROM technician_events WHERE technician_id = ${tech[no]!} AND detail->>'auto' = 'shift_end' ORDER BY id`),
  ];

  await checkStep('规则关着不动；开关只给有权限的；开了以后按人下牌、记日志；只做一次', async () => {
    zero = businessDayStart(date, ctx.config.timezone, 0).getTime();
    // A 班 10:00–14:00，B 班 15:00–18:00
    const a = await api(ctx.app, ctx.owner, 'POST', '/api/technician-admin/shifts', { name: 'A班', startMinute: 600, endMinute: 840 });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    const b = await api(ctx.app, ctx.owner, 'POST', '/api/technician-admin/shifts', { name: 'B班', startMinute: 900, endMinute: 1080, sortOrder: 1 });
    const shifts = b.body.shifts as { id: number; name: string }[];
    const shiftA = shifts.find((s) => s.name === 'A班')!.id;
    const shiftB = shifts.find((s) => s.name === 'B班')!.id;
    for (const no of ['81', '82', '83', '84', '85']) {
      await addTech(no);
      await ctx.sql`INSERT INTO technician_schedule (technician_id, work_date, shift_id) VALUES (${tech[no]!}, ${date}, ${no === '85' ? shiftB : shiftA})`;
      await signIn(no);
    }
    const v82 = await enter();
    expect((await dispatch({ visitId: v82, itemId: spa, technicianId: tech['82'], callType: 'designated', expectedTotal: 39800 })).status).toBe(200);
    const v83 = await enter();
    expect((await dispatch({ visitId: v83, itemId: spa, technicianId: tech['83'], callType: 'designated', expectedTotal: 39800 })).status).toBe(200);
    // 84 人工下了牌：人工的为准
    expect((await api(ctx.app, ctx.clerk, 'POST', `/api/clockroom/technicians/${tech['84']}/state`, { action: 'sign_out' })).status).toBe(200);

    // 规则关着（默认）：到点也不动
    expect(await sweepShiftEnds(deps(), at(845))).toBe(0);
    expect((await stateOf('81')).state).toBe('on');

    // 开关：店员不行；店主可以，记在钟房规则里（规则中心同一份）
    expect((await api(ctx.app, ctx.clerk, 'PUT', '/api/technician-admin/shift-end-auto-off', { enabled: true })).status).toBe(403);
    const on = await api(ctx.app, ctx.owner, 'PUT', '/api/technician-admin/shift-end-auto-off', { enabled: true });
    expect(on.status, JSON.stringify(on.body)).toBe(200);
    expect(on.body.shiftEndAutoOff).toBe(true);
    expect((await api(ctx.app, ctx.owner, 'GET', '/api/technician-admin')).body.shiftEndAutoOff).toBe(true);

    // 班次还没结束：不动
    expect(await sweepShiftEnds(deps(), at(830))).toBe(0);
    // 结束后：81 手上没钟马上下牌；82、83 在钟上记下钟后下牌；84 已下牌、85 是 B 班不动
    expect(await sweepShiftEnds(deps(), at(845))).toBe(3);
    expect((await stateOf('81')).state).toBe('off');
    expect(await shiftEvents('81')).toEqual([expect.objectContaining({ kind: 'sign_out', detail: expect.objectContaining({ shift: 'A班', shiftId: shiftA, from: 'on' }) })]);
    expect((await stateOf('82')).state).toBe('on');
    expect((await stateOf('84')).state).toBe('off');
    expect(await shiftEvents('84')).toEqual([]);
    expect((await stateOf('85')).state).toBe('on');
    const events = (await api(ctx.app, ctx.clerk, 'GET', `/api/clockroom/events?date=${date}`)).body as { techNo: string | null; text: string; at: string }[];
    expect(events.find((e) => e.techNo === '81')?.text).toBe('班次结束·自动下牌（A班）');
    expect(events.find((e) => e.techNo === '82' && e.text.startsWith('班次结束'))?.text).toContain('下钟后自动下牌');

    // 只做一次：再跑不重复记
    expect(await sweepShiftEnds(deps(), at(846))).toBe(0);
    expect(await shiftEvents('81')).toHaveLength(1);

    // 记了下钟后下牌的不再接新的钟
    const v = await enter();
    const refused = await dispatch({ visitId: v, itemId: spa, technicianId: tech['82'], callType: 'designated', expectedTotal: 39800 });
    expect(refused.status).toBe(422);
    expect(refused.body.error.code).toBe('TECHNICIAN_OFF_AFTER');

    // 82 在 B 班开始前下钟：下钟即下牌，日志写班次结束
    await finishSession(deps(), (await sessionOf(v82)).id, { actor: actor(), at: at(850) });
    expect((await stateOf('82')).state).toBe('off');
    expect((await shiftEvents('82')).map((e) => e.kind)).toEqual(['roll', 'sign_out']);
    // 83 下钟时已进了 B 班：留在牌上，人工下牌
    await finishSession(deps(), (await sessionOf(v83)).id, { actor: actor(), at: at(905) });
    const s83 = await stateOf('83');
    expect(s83.state).toBe('on');
    expect(s83.offAfterSession).toBe(false);
    expect((await shiftEvents('83')).at(-1)).toMatchObject({ kind: 'roll', detail: { kept: 'B班' } });

    // 超过宽限（2 小时）才看到的不再补：B 班 18:00 结束，20:05 才跑
    expect(await sweepShiftEnds(deps(), at(1205))).toBe(0);
    expect((await stateOf('85')).state).toBe('on');
  });
  await checkStep('关掉以后回到人工下牌', async () => {
    expect((await api(ctx.app, ctx.owner, 'PUT', '/api/technician-admin/shift-end-auto-off', { enabled: false })).body.shiftEndAutoOff).toBe(false);
    expect(await sweepShiftEnds(deps(), at(1085))).toBe(0);
    expect((await stateOf('85')).state).toBe('on');
  });
});

test('预约技师（第 5 条）', async ({ step: checkStep }) => {
  let tomorrow = '';
  /** 明天这个营业日 hh:mm（店的时区）开始 */
  const startAt = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return new Date(businessDayStart(tomorrow, ctx.config.timezone, 0).getTime() + (h! * 60 + m!) * 60_000).toISOString();
  };
  const create = (body: Record<string, unknown>, cookie = ctx.owner) =>
    api<TechBookingRow>(ctx.app, cookie, 'POST', '/api/tech-bookings', {
      clientKey: randomUUID(),
      bookingType: 'store',
      technicianId: tech['71'],
      itemId: spa,
      guestName: '王女士',
      guestPhone: '13800000001',
      ...body,
    });
  const step = (b: TechBookingRow, action: string) =>
    api<TechBookingRow>(ctx.app, ctx.owner, 'POST', `/api/tech-bookings/${b.id}/step`, { clientKey: randomUUID(), action, expectedVersion: b.version });

  await checkStep('四个必填；先付款的走完四步才能到店；提成人按工号找；原样重提不重复建', async () => {
    tomorrow = new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    // 必填：姓名、电话、技师、时间
    expect((await create({ startsAt: startAt('14:00'), guestName: '' })).status).toBe(400);
    expect((await create({ startsAt: startAt('14:00'), guestPhone: '' })).status).toBe(400);
    expect((await create({ startsAt: startAt('14:00'), technicianId: undefined })).status).toBe(400);
    expect((await create({})).status).toBe(400);
    // 没有「技师预约」的不行
    expect((await create({ startsAt: startAt('14:00') }, ctx.clerk)).status).toBe(403);

    const key = randomUUID();
    const body = {
      clientKey: key,
      bookingType: 'store',
      technicianId: tech['71'],
      itemId: spa,
      guestName: '王女士',
      guestPhone: '138 0000 0001',
      startsAt: startAt('14:00'),
      tagCode: 'm7',
      creditNo: '72',
      note: '靠窗',
      payFirst: true,
    };
    const r = await api<TechBookingRow>(ctx.app, ctx.owner, 'POST', '/api/tech-bookings', body);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      bookingType: 'store',
      stage: 'unpaid',
      status: 'confirmed',
      guestPhone: '13800000001',
      tagCode: 'M7',
      creditNo: '72',
      creditName: '技师72',
      techNo: '71',
      itemTier: null,
    });
    // 原样重提：还是这一张
    const again = await api<TechBookingRow>(ctx.app, ctx.owner, 'POST', '/api/tech-bookings', body);
    expect(again.body.id).toBe(r.body.id);
    const [n] = await ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM bookings WHERE client_key = ${key}`;
    expect(n!.n).toBe(1);
    // 提成人找不到的拒绝
    expect((await create({ startsAt: startAt('16:00'), creditNo: 'nobody' })).status).toBeGreaterThanOrEqual(400);

    // 没走完的不能到店；做错一步的拒绝
    let b = r.body;
    const arrive = (x: TechBookingRow, tagCode: string) => api(ctx.app, ctx.owner, 'POST', `/api/bookings/${x.id}/change`, { clientKey: randomUUID(), action: 'arrive', tagCode });
    const early = await arrive(b, 'M007');
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('BOOKING_STAGE_NOT_READY');
    const wrong = await step(b, 'accept');
    expect(wrong.status).toBe(409);
    expect((wrong.body as unknown as { error: { code: string } }).error.code).toBe('BOOKING_STAGE');
    for (const [action, stage] of [
      ['pay', 'accepting'],
      ['accept', 'confirming'],
      ['confirm', 'ready'],
    ] as const) {
      const s = await step(b, action);
      expect(s.status, JSON.stringify(s.body)).toBe(200);
      expect(s.body.stage).toBe(stage);
      b = s.body;
    }
    expect(b.paidAt).not.toBeNull();
    expect(b.acceptedAt).not.toBeNull();
    // 版本对不上的拒绝
    expect((await step({ ...b, version: b.version - 1 }, 'confirm')).status).toBe(409);
    const audits = await ctx.sql<{ detail: { step: string } }[]>`SELECT detail FROM audit_logs WHERE action = 'booking_step' AND target_id = ${String(b.id)} ORDER BY id`;
    expect(audits.map((a) => a.detail.step)).toEqual(['登记已付款', '技师接单', '钟房确认']);
    // 走完了：接待开手牌以后到店
    const visit = await enter();
    const [tag] = await ctx.sql<{ code: string }[]>`SELECT h.code FROM visits v JOIN hand_tags h ON h.id = v.tag_id WHERE v.id = ${visit}`;
    const ok = await arrive(b, tag!.code);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.status).toBe('arrived');
    // 店主 2026-12-14（TB5）：技师预约页给已到店的写派了哪一钟——没派的为空（页面给「去派钟」），按预约派了以后是那一钟的单号
    const listed = async () => (await api<TechBookingList>(ctx.app, ctx.owner, 'GET', `/api/tech-bookings?from=${tomorrow}&to=${tomorrow}`)).body.rows.find((x) => x.id === b.id)!;
    expect((await listed()).sessionNo).toBeNull();
    const d = await dispatch({ visitId: visit, itemId: spa, technicianId: tech['71'], callType: 'designated', expectedTotal: 39800, bookingId: b.id });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    const [session] = await ctx.sql<{ sessionNo: string }[]>`SELECT session_no FROM technician_sessions WHERE booking_id = ${b.id}`;
    expect((await listed()).sessionNo).toBe(session!.sessionNo);
  });
  await checkStep('技师邀约跳过接单；不先付款的到店、店外从待接单开始；列表按日期、带组别与技师；最多查 92 天', async () => {
    const invite = await create({ bookingType: 'invite', startsAt: startAt('18:00') });
    expect(invite.status, JSON.stringify(invite.body)).toBe(200);
    expect(invite.body.stage).toBe('confirming');
    const outside = await create({ bookingType: 'outside', technicianId: tech['72'], startsAt: startAt('18:00') });
    expect(outside.body.stage).toBe('accepting');
    const list = await api<TechBookingList>(ctx.app, ctx.owner, 'GET', `/api/tech-bookings?from=${tomorrow}&to=${tomorrow}`);
    expect(list.status).toBe(200);
    expect(list.body.rows.map((x) => x.id)).toEqual(expect.arrayContaining([invite.body.id, outside.body.id]));
    expect(list.body.technicians.some((t) => t.techNo === '71')).toBe(true);
    expect(list.body.items.some((i) => i.id === spa)).toBe(true);
    expect(list.body.noShowMinutes).toBeGreaterThan(0);
    // 今天这一天没有明天的单
    const today = await api<TechBookingList>(ctx.app, ctx.owner, 'GET', `/api/tech-bookings?from=${date}&to=${date}`);
    expect(today.body.rows.some((x) => x.id === invite.body.id)).toBe(false);
    const far = new Date(Date.parse(`${date}T00:00:00Z`) + 92 * 86_400_000).toISOString().slice(0, 10);
    expect((await api(ctx.app, ctx.owner, 'GET', `/api/tech-bookings?from=${date}&to=${far}`)).status).toBe(400);
    expect((await api(ctx.app, ctx.clerk, 'GET', `/api/tech-bookings?from=${date}&to=${date}`)).status).toBe(403);
  });
});
