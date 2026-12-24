// 团员结账收港元、预付「照原方式转记」的标记（店主 2026-12-18 CX100「汇率与找零照普通结账」，docs/CASHIER_REVAMP.md 第 15.8 节，迁移 1137 / 1138）：
//   · 港元：汇率、够不够付与普通结账同一个函数（hkdOf），对不上整笔拒绝、什么都不记；押金金额记折成人民币的收款额，实给、汇率、折合、找零记在这笔上；
//   · 原样重提拿回原结果（交班以后也一样）；同编号换内容、两个编号同时到都只成一笔；交班先拿到班次的整笔拒绝；
//   · 交班：应有港元加上实给的，应有人民币现金扣掉折成的（只少了找零）；一笔港元付几张的只在第一段记，不重复数；
//   · 团队最后一起结账：抵扣行就是普通现金抵扣，现金收退相抵、港元不动；漏带、只抵一部分照现金预付的规矩（写退给谁、退人民币）；
//     离场以后不能单独退；反结账退人民币现金、港元不动，重结要重新收；自检与日结全过；
//   · 带「照原方式转记」标记（carried）的预付这一版还没有入口：分账算它付过、不能单独退，最后结账明确拒绝（不当普通储值退回原卡）；
//     挂账的预付（on_account）不列进交班、日结的押金收退与押着的余额。
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import type { CheckoutPreview, ShiftRecord } from '@shared/checkout';
import type { VisitDetail } from '@shared/frontdesk';
import type { GroupBookingDetail, GroupPackage, TeamLeavePlan, TeamSplit } from '@shared/group-reception';
import type { SettlementSummary } from '@shared/types';
import { createStaff } from '../src/server/modules/staff';
import { api, createMember, login, PASSWORD, rechargeBody, setup, type TestContext } from './helpers';

let ctx: TestContext;
let duty: string;
let today: string;
let fruit = 0;
let packageId = 0;
const PRICE: Record<number, number> = {};
const RATE = 920_000; // 1 港元 = 0.92 人民币
/** 自己付 ¥88，客人给 HK$100：折 ¥92，找 ¥4 */
const HKD100 = { method: 'cash', amount: 8800, ref: '', hkd: { tendered: 10000, ratePpm: RATE } };

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;
let teams = 0;
/** 一个团：第一张是主手牌；门票挂主，果盘团员自己付（每位团员挂一份 ¥88） */
const team = async (codes: string[], post: string[] = codes.slice(1)) => {
  teams += 1;
  const b = await api<GroupBookingDetail>(ctx.app, ctx.owner, 'POST', '/api/group-bookings', {
    clientKey: randomUUID(),
    businessDate: today,
    leaderName: '负责人',
    teamName: `港元团${teams}`,
    expectedCount: codes.length,
    packageId,
  });
  expect(b.status, JSON.stringify(b.body)).toBe(200);
  const r = await api<{ visits: { id: number; tagCode: string }[] }>(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', {
    clientKey: randomUUID(),
    guests: codes.map((tagCode) => ({ tagCode, zone: 'male' })),
    groupBookingId: b.body.id,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  const ids = Object.fromEntries(r.body.visits.map((v) => [v.tagCode, v.id])) as Record<string, number>;
  for (const c of post) {
    const x = await api<VisitDetail>(ctx.app, ctx.clerk, 'POST', `/api/frontdesk/visits/${ids[c]}/charges`, {
      clientKey: randomUUID(),
      lines: [{ itemId: fruit, quantity: 1 }],
      expectedTotal: PRICE[fruit],
    });
    expect(x.status, JSON.stringify(x.body)).toBe(200);
  }
  return codes.map((c) => ids[c]!);
};
const plan = async (ids: number[]) => (await api<{ plan: TeamLeavePlan }>(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/team-leave-plan?ids=${ids.join(',')}`)).body.plan;
const split = async (visitId: number) => (await api<{ split: TeamSplit }>(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/visits/${visitId}/team-split`)).body.split;
/** 团员结账离场：照收银台页面发的（一张不带 with） */
const leave = (p: TeamLeavePlan, payments: unknown[], key = randomUUID()) => {
  const [lead, ...rest] = p.splits;
  return api<VisitDetail>(ctx.app, ctx.clerk, 'POST', `/api/frontdesk/visits/${lead!.visitId}/team-leave`, {
    clientKey: key,
    expectedMaster: lead!.masterAmount,
    expectedSelf: lead!.selfAmount,
    ...(rest.length ? { with: rest.map((s) => ({ visitId: s.visitId, expectedMaster: s.masterAmount, expectedSelf: s.selfAmount })) } : {}),
    ...(payments.length ? { payments } : {}),
  });
};
interface Dep {
  id: number;
  depositNo: string;
  amount: number;
  method: string;
  status: string;
  carried: boolean;
  fxCurrency: string | null;
  fxTendered: number | null;
  fxRatePpm: number | null;
  fxWorth: number | null;
  fxChange: number | null;
}
const deposits = (visitId: number) =>
  ctx.sql<Dep[]>`
    SELECT id::int AS id, deposit_no, amount::int AS amount, method, status, carried, fx_currency, fx_tendered, fx_rate_ppm, fx_worth, fx_change
    FROM tag_deposits WHERE visit_id = ${visitId} ORDER BY id`;
const fx100 = { fxCurrency: 'HKD', fxTendered: 10000, fxRatePpm: RATE, fxWorth: 9200, fxChange: 400 };
const noFx = { fxCurrency: null, fxTendered: null, fxRatePpm: null, fxWorth: null, fxChange: null };
const leftAt = async (visitId: number) => (await ctx.sql<{ at: string | null }[]>`SELECT team_left_at AS at FROM visits WHERE id = ${visitId}`)[0]!.at;
const shift = async (cookie = ctx.clerk) => (await api<{ shift: ShiftRecord }>(ctx.app, cookie, 'GET', '/api/shifts/current')).body.shift;
const hkdOf = (s: ShiftRecord) => s.summary.hkd ?? { count: 0, expected: 0, worth: 0 };
const closeShift = (s: ShiftRecord) =>
  api(ctx.app, ctx.clerk, 'POST', `/api/shifts/${s.id}/close`, {
    countedCash: Math.max(0, s.summary.cash.expected),
    expectedCash: s.summary.cash.expected,
    ...(s.summary.hkd ? { countedHkd: s.summary.hkd.expected, expectedHkd: s.summary.hkd.expected } : {}),
  });
const openShift = async () => expect((await api(ctx.app, ctx.clerk, 'POST', '/api/shifts', { openingCash: 100000 })).status).toBe(200);
type Offset = { method: string; amount: number; ref: string; depositNo: string };
/** 最后一起结账：抵扣行照页面带（change 改这几行：漏带、只抵一部分），剩下的收现金 */
const settle = async (ids: number[], change: (offsets: Offset[]) => Offset[] = (x) => x, extra: object = {}, cookie = ctx.clerk) => {
  const p = (await api<CheckoutPreview>(ctx.app, cookie, 'GET', `/api/frontdesk/checkout-preview?ids=${ids.join(',')}`)).body;
  const due = p.totalAmount - (p.lineDiscountAmount ?? 0);
  const offsets = change((p.deposits ?? []).filter((d) => d.method === 'cash').map((d) => ({ method: d.method, amount: d.amount, ref: `预付 ${d.depositNo} 抵扣`, depositNo: d.depositNo })));
  const cash = due - offsets.reduce((n, o) => n + o.amount, 0);
  const res = await api(ctx.app, cookie, 'POST', '/api/frontdesk/checkouts', {
    clientKey: randomUUID(),
    visitIds: ids,
    expectedTotal: p.totalAmount,
    expectedLineDiscount: p.lineDiscountAmount,
    payments: [...offsets, ...(cash > 0 ? [{ method: 'cash', amount: cash }] : [])],
    ...extra,
  });
  return { res, due, cash };
};
/** 前台自检与今天日结的核对全部通过 */
const booksOk = async () => {
  const checks = (await api<{ checks?: { name?: string; ok: boolean }[] }>(ctx.app, ctx.owner, 'GET', '/api/frontdesk/checks')).body;
  const list = (Array.isArray(checks) ? checks : checks.checks) as { ok: boolean }[];
  expect(list.length).toBeGreaterThan(0);
  expect(list.filter((c) => !c.ok)).toEqual([]);
  const s = (await api<SettlementSummary>(ctx.app, ctx.owner, 'GET', `/api/settlements/${today}`)).body;
  expect(s.checks.filter((c) => !c.ok)).toEqual([]);
};
/** 在单独连接里开一个事务持锁，返回释放函数（写法同 tests/shift-boundary.test.ts） */
async function hold(statement: (tx: typeof ctx.sql) => Promise<unknown>) {
  const conn = await ctx.sql.reserve();
  await conn.unsafe('BEGIN');
  await statement(conn as unknown as typeof ctx.sql);
  return async () => {
    await conn.unsafe('ROLLBACK');
    conn.release();
  };
}
async function waitForLockWaiters(n: number) {
  for (let i = 0; i < 100; i++) {
    const [row] = await ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (row!.n >= n) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error(`等待 ${n} 个锁等待者超时`);
}
/** 卡住这张手牌：离场的几笔都排在它后面 */
const holdTag = (tagCode: string) => hold((tx) => tx`SELECT id FROM hand_tags WHERE code = ${tagCode} FOR UPDATE`);

beforeAll(async () => {
  ctx = await setup();
  await createStaff(ctx.sql, { username: 'duty', displayName: '值班经理', role: 'duty_manager', password: PASSWORD, mustChangePassword: false });
  duty = await login(ctx.app, 'duty');
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'K', from: 1, to: 99, width: 3, zone: 'male' })).status).toBe(200);
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/items', { name: '果盘', category: '饮品', price: 8800 });
  fruit = r.body.items.find((i: { name: string }) => i.name === '果盘').id as number;
  PRICE[fruit] = 8800;
  const pk = await api<GroupPackage[]>(ctx.app, ctx.owner, 'POST', '/api/group-packages', {
    defaultPayMode: 'partial_self',
    code: 'HKD-A',
    name: '门票挂主',
    rules: { coverTicket: true, includedCategories: [] },
  });
  expect(pk.status, JSON.stringify(pk.body)).toBe(200);
  packageId = pk.body.find((p) => p.code === 'HKD-A')!.id;
  await openShift();
  today = (await api<{ date: string }>(ctx.app, ctx.clerk, 'GET', '/api/group-bookings')).body.date;
}, 60_000);
afterAll(async () => ctx?.close());

test('照原方式转记的预付（carried）与挂账的预付', async ({ step }) => {
  /** 押金的保护触发器只许「押着 → 已退」：这里直接造一笔这一版还没有入口的记录 */
  const asIs = async (run: () => Promise<unknown>) => {
    await ctx.sql`ALTER TABLE tag_deposits DISABLE TRIGGER tag_deposits_guard`;
    try {
      await run();
    } finally {
      await ctx.sql`ALTER TABLE tag_deposits ENABLE TRIGGER tag_deposits_guard`;
    }
  };
  await step('团员离场时用会员卡付的（只会由更新的版本记下）：不能单独退，最后结账明确拒绝、余额与押着的都不动', async () => {
    const member = await createMember(ctx, '团员甲', '19900100001');
    const top = await api(ctx.app, ctx.clerk, 'POST', '/api/recharges', rechargeBody(member.id, 50000, 0));
    expect(top.status, JSON.stringify(top.body)).toBe(200);
    const [master, a, b] = await team(['K061', 'K062', 'K063']);
    // 挂会员只认刷卡、扫码（CX60）：给会员发一张卡（直接写库），按卡挂
    await ctx.sql`INSERT INTO member_cards (card_no, member_id, issued_by, client_key, request_hash) VALUES ('CX100CARD1', ${member.id}, ${ctx.ownerId}, ${randomUUID()}, 'test')`;
    expect((await api(ctx.app, ctx.clerk, 'POST', `/api/frontdesk/visits/${a}/member`, { via: 'card', cardNo: 'CX100CARD1' })).status).toBe(200);
    const paid = await api(ctx.app, ctx.clerk, 'POST', `/api/frontdesk/visits/${a}/deposits`, {
      clientKey: randomUUID(),
      amount: 8800,
      method: 'wallet',
      reason: '预付当前消费',
      kind: 'current_bill_prepay',
      expectedSplit: { principal: 8800, bonus: 0 },
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    // 储值扣的预付不带标记：分账里不算付过（结账时退回原卡）；带了标记：算付过
    expect(await split(a!)).toMatchObject({ prepaid: 0, needPrepay: 8800 });
    await asIs(() => ctx.sql`UPDATE tag_deposits SET carried = true WHERE visit_id = ${a!}`);
    expect(await split(a!)).toMatchObject({ prepaid: 8800, needPrepay: 0 });
    expect((await leave((await plan([a!]))!, [])).status).toBe(200);
    const [d] = await deposits(a!);
    const refund = await api(ctx.app, ctx.clerk, 'POST', `/api/frontdesk/deposits/${d!.id}/refund`, { clientKey: randomUUID() });
    expect([refund.status, code(refund)]).toEqual([409, 'TEAM_LEFT']);
    const balance = async () => (await ctx.sql<{ b: number }[]>`SELECT principal_balance::int AS b FROM members WHERE id = ${member.id}`)[0]!.b;
    expect(await balance()).toBe(41200);
    const r = await settle([master!, a!, b!]);
    expect([r.res.status, code(r.res)]).toEqual([409, 'DEPOSIT_CARRY_UNSUPPORTED']);
    expect(JSON.stringify(r.res.body)).toContain(d!.depositNo);
    expect(await balance()).toBe(41200);
    expect((await deposits(a!))[0]).toMatchObject({ status: 'held', carried: true });
  });
  await step('挂账的预付没进钱箱：交班、日结的押金收退与押着的余额都不列', async () => {
    const [, a] = await team(['K071', 'K072', 'K073']);
    const before = await shift();
    const day = async () => (await api<SettlementSummary>(ctx.app, ctx.owner, 'GET', `/api/settlements/${today}`)).body.deposits;
    const dayBefore = await day();
    await ctx.sql.begin(async (tx) => {
      const [acc] = await tx<{ id: number }[]>`INSERT INTO ar_accounts (code, name, created_by) SELECT 'XY100', '协议单位甲', id FROM staff WHERE username = 'owner' RETURNING id`;
      await tx`
        INSERT INTO tag_deposits (deposit_no, visit_id, method, amount, reason, client_key, business_date, staff_id, shift_id, kind, payer_note, carried, ar_account_id)
        SELECT 'YJ-CX100-AR', ${a!}, 'on_account', 8800, '预付当前消费', ${randomUUID()}, ${today}, id, ${before.id}, 'current_bill_prepay', '团员离场自付', true, ${acc!.id}
        FROM staff WHERE username = 'clerk'`;
    });
    const after = await shift();
    expect(after.summary.deposits).toEqual(before.summary.deposits);
    expect(after.summary.cash).toEqual(before.summary.cash);
    expect(await day()).toEqual(dayBefore);
    await asIs(() => ctx.sql`DELETE FROM tag_deposits WHERE deposit_no = 'YJ-CX100-AR'`);
  });
});
