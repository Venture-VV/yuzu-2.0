// 防并发第二期 BK15（docs/PENDING_DECISIONS.md「防并发」）：别处刚结完账、撤销、锁了单、加了东西，被拒绝的那一处写明是谁、什么时候、做了什么。
//   员工姓名只写给员工的页面（带 SETTLING_SEEN_HEADER 的）；客人自助、旧页面照旧写原来那一句。
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SETTLING_SEEN_HEADER } from '../src/shared/desk-presence';
import { formatYuan } from '../src/shared/money';
import { createStaff } from '../src/server/modules/staff';
import { api, login, mapItems, PASSWORD, setup, type TestContext } from './helpers';
import { pinBusinessDayAwayFromNow } from './business-day-pin';

let ctx: TestContext;
let li: string;
let clerkElsewhere: string;
let tagNo = 0;
let tableNo = 0;
let scrub = 0;
let tea = 0;

type Reply = { status: number; body: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
const send = async (cookie: string, url: string, payload: object, staffPage = true): Promise<Reply> => {
  const res = await ctx.app.inject({ method: 'POST', url, headers: { cookie, ...(staffPage ? { [SETTLING_SEEN_HEADER]: '0' } : {}) }, payload });
  return { status: res.statusCode, body: res.json() };
};
const ok = async (r: Promise<Reply>) => {
  const x = await r;
  expect(x.status, JSON.stringify(x.body)).toBeLessThan(300);
  return x.body;
};
const refusal = (r: Reply) => [r.status, r.body.error?.code, r.body.error?.message];
const charge = (cookie: string, visitId: number, staffPage = true, itemId = scrub, price = 6800) =>
  send(cookie, `/api/frontdesk/visits/${visitId}/charges`, { clientKey: randomUUID(), lines: [{ itemId, quantity: 1 }], expectedTotal: price }, staffPage);
const cash = (amount: number) => (amount ? [{ method: 'cash', amount }] : []);
const settle = (cookie: string, visitIds: number[], expectedTotal: number) =>
  send(cookie, '/api/frontdesk/checkouts', { clientKey: randomUUID(), visitIds, expectedTotal, expectedLineDiscount: 0, payments: cash(expectedTotal) });
/** 离了店的来访、已经挂上的明细都不许改：测试里要把时间往前挪，这一句里先不走触发器 */
const unguarded = (query: string) =>
  ctx.sql.begin(async (tx) => {
    await tx`SET LOCAL session_replication_role = replica`;
    await tx.unsafe(query);
  });
const backdate = (visitId: number, set: string) => unguarded(`UPDATE visits SET ${set} WHERE id = ${visitId}`);
const preview = (cookie: string, visitId: number): Promise<Reply> => api(ctx.app, cookie, 'GET', `/api/frontdesk/checkout-preview?ids=${visitId}`);
/** 现在应收多少（连门票） */
const due = async (visitId: number) => (await ok(preview(ctx.clerk, visitId))).totalAmount as number;
const enter = async (who = ctx.clerk) => {
  tagNo += 1;
  const tag = `W${String(tagNo).padStart(3, '0')}`;
  const r = await ok(send(who, '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode: tag, zone: 'male' }] }));
  return { tag, id: r.visits[0].id as number };
};
const openTable = async (who = ctx.clerk) => {
  tableNo += 1;
  const name = `W${tableNo}`;
  const made = await ok(send(ctx.owner, '/api/admin/dining/tables', { name, seats: 4 }));
  const tableId = made.tables.find((t: { name: string }) => t.name === name).id;
  return { name, id: (await ok(send(who, '/api/dining/tables/open', { clientKey: randomUUID(), tableId, guests: 2 }))).id as number };
};
const order = (cookie: string, sessionId: number, staffPage = true) =>
  send(cookie, `/api/dining/tables/sessions/${sessionId}/orders`, { clientKey: randomUUID(), lines: [{ itemId: tea, quantity: 1 }], expectedTotal: 1500 }, staffPage);
const lines = async (visitId: number) => (await api(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/visits/${visitId}`)).body.lines.length as number;

beforeAll(async () => {
  ctx = await setup();
  await pinBusinessDayAwayFromNow(ctx);
  await createStaff(ctx.sql, { username: 'wli', displayName: '小李', role: 'clerk', password: PASSWORD, mustChangePassword: false });
  li = await login(ctx.app, 'wli');
  clerkElsewhere = await login(ctx.app, 'clerk');
  await ok(send(ctx.owner, '/api/frontdesk/tags/batch', { prefix: 'W', from: 1, to: 40, width: 3, zone: 'male' }));
  const add = async (body: Record<string, unknown>) => (await ok(send(ctx.owner, '/api/items', body))).items.find((i: { name: string }) => i.name === body.name).id as number;
  scrub = await add({ name: '搓澡', category: '洗浴', price: 6800 });
  tea = await add({ name: '柠檬茶', category: '饮品', price: 1500 });
  const st = await ok(send(ctx.owner, '/api/admin/dining/stations', { name: '水吧' }));
  await mapItems(ctx, [{ id: tea, stationId: st.stations.find((s: { name: string }) => s.name === '水吧').id }]);
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/rules', { enabled: true, tablesEnabled: true })).status).toBe(200);
}, 60_000);
afterAll(async () => ctx?.close());

describe('加单被拒绝：写明谁刚做了什么', () => {
  it('手牌刚被别人结了账、过了一会儿、过了一小时', async () => {
    const v = await enter();
    await ok(charge(ctx.clerk, v.id));
    await ok(settle(ctx.clerk, [v.id], await due(v.id)));
    const before = await lines(v.id);
    const say = (when: string) => [409, 'VISIT_CLOSED', `测试店员${when}给手牌 ${v.tag} 结了账，这次没有加上`];
    expect(refusal(await charge(li, v.id))).toEqual(say('刚'));
    await backdate(v.id, "closed_at = closed_at - interval '3 minutes'");
    expect(refusal(await charge(li, v.id))).toEqual(say(' 3 分钟前'));
    await backdate(v.id, "closed_at = closed_at - interval '3 days'");
    expect(refusal(await charge(li, v.id))[2]).toMatch(new RegExp(`^测试店员 \\d\\d-\\d\\d \\d\\d:\\d\\d 给手牌 ${v.tag} 结了账，这次没有加上$`));
    expect(await lines(v.id)).toBe(before);
  });

  it('手牌刚被撤销', async () => {
    const v = await enter(li);
    await ok(send(li, `/api/frontdesk/visits/${v.id}/cancel`, { reason: '发错了' }));
    expect(refusal(await charge(ctx.clerk, v.id))).toEqual([409, 'VISIT_CLOSED', `小李刚撤销了手牌 ${v.tag}，这次没有加上`]);
  });

  it('账单刚被锁了：写明谁锁的、去哪解', async () => {
    const v = await enter();
    await ok(charge(ctx.clerk, v.id));
    await ok(send(ctx.clerk, '/api/frontdesk/visits/bill-lock', { clientKey: randomUUID(), visitIds: [v.id] }));
    expect(refusal(await charge(li, v.id))).toEqual([409, 'BILL_LOCKED', `测试店员刚锁了手牌 ${v.tag} 的账单（客人核对过预打单），这次没有加上；要加先在收银台解锁`]);
  });

  it('桌台刚被结了账、撤了台', async () => {
    const [paid, cancelled] = [await openTable(), await openTable(li)];
    await ok(order(ctx.clerk, paid.id));
    await ok(send(ctx.clerk, '/api/dining/tables/checkout', { clientKey: randomUUID(), sessionIds: [paid.id], expectedTotal: 1500, payments: cash(1500) }));
    expect(refusal(await order(li, paid.id))).toEqual([409, 'TABLE_CLOSED', `测试店员刚给桌 ${paid.name} 结了账，这次没有加上`]);
    await ok(send(li, `/api/dining/tables/sessions/${cancelled.id}/cancel`, { reason: '客人走了' }));
    expect(refusal(await order(ctx.clerk, cancelled.id))).toEqual([409, 'TABLE_CLOSED', `小李刚撤了桌 ${cancelled.name} 的台，这次没有加上`]);
  });

  it('钟房补派：手牌刚被结了账', async () => {
    const care = (await ok(send(ctx.owner, '/api/items', { name: '足疗', category: '足疗', price: 12800, technicianRequired: true }))).items.find((i: { name: string }) => i.name === '足疗').id;
    const v = await enter();
    const line = (await ok(charge(ctx.clerk, v.id, true, care, 12800))).lines.find((l: { name: string }) => l.name === '足疗');
    await ok(settle(ctx.clerk, [v.id], await due(v.id)));
    const assign = (staffPage: boolean) => send(li, `/api/clockroom/lines/${line.id}/assign`, { clientKey: randomUUID(), technicianId: 1, callType: 'rotation', startNow: true }, staffPage);
    expect(refusal(await assign(true))).toEqual([409, 'VISIT_CLOSED', `测试店员刚给手牌 ${v.tag} 结了账，这次没有派钟`]);
    expect(JSON.stringify((await assign(false)).body)).not.toContain('测试店员');
  });

  it('没带请求头的（客人自助、旧页面）照旧写原来那一句，不带员工姓名', async () => {
    const v = await enter();
    await ok(send(ctx.clerk, `/api/frontdesk/visits/${v.id}/cancel`, { reason: '发错了' }));
    const t = await openTable();
    await ok(send(ctx.clerk, `/api/dining/tables/sessions/${t.id}/cancel`, { reason: '客人走了' }));
    for (const r of [await charge(li, v.id, false), await order(li, t.id, false)]) {
      expect(r.status).toBe(409);
      expect(JSON.stringify(r.body)).not.toContain('测试店员');
    }
  });

  it('没记是谁结的（升级以前的）：照旧写原来那一句', async () => {
    const v = await enter();
    await ok(send(ctx.clerk, `/api/frontdesk/visits/${v.id}/cancel`, { reason: '发错了' }));
    const old = refusal(await charge(li, v.id, false));
    await backdate(v.id, 'closed_by = NULL');
    expect(refusal(await charge(li, v.id))).toEqual(old);
  });
});

describe('结账被拒绝：写明谁刚做了什么', () => {
  it('两个人同时结同一张手牌：只成一笔，另一个看得到是谁结的', async () => {
    const v = await enter();
    await ok(charge(ctx.clerk, v.id));
    const total = await due(v.id);
    const both = await Promise.all([settle(ctx.clerk, [v.id], total), settle(li, [v.id], total)]);
    expect(both.filter((r) => r.status < 300)).toHaveLength(1);
    const lost = both.findIndex((r) => r.status >= 300);
    expect(refusal(both[lost]!)).toEqual([409, 'VISIT_CLOSED', `${lost === 0 ? '小李' : '测试店员'}刚给手牌 ${v.tag} 结了账，这次没有再结`]);
    // 结账前的核对也写明
    expect(refusal(await preview(ctx.clerk, v.id))[2]).toContain(`刚给手牌 ${v.tag} 结了账，请刷新后重新选择`);
  });

  it('应收对不上：列出别处刚加、刚退的；自己这处加的不列', async () => {
    const v = await enter();
    const ticket = await due(v.id);
    const first = await ok(charge(ctx.clerk, v.id));
    const changed = async (cookie: string, expected: number) => refusal(await settle(cookie, [v.id], expected));
    const say = (total: number, why: string) => [409, 'PRICE_CHANGED', `应收合计刚刚变为 ${formatYuan(ticket + total)}（${why}），请核对后重新确认`];
    const plain = '门票可能刚刚跳档，或账单明细有变化';
    // 只有自己这处加的：照旧写原来那一句
    expect(await changed(ctx.clerk, ticket)).toEqual(say(6800, plain));
    const withTea = await ok(charge(li, v.id, true, tea, 1500));
    expect(await changed(ctx.clerk, ticket + 6800)).toEqual(say(8300, '小李刚加了柠檬茶 ×1'));
    // 同一个账号的另一处登录算别处
    expect(await changed(clerkElsewhere, ticket)).toEqual(say(8300, '小李刚加了柠檬茶 ×1、测试店员刚加了搓澡 ×1'));
    // 别人刚退的也写（退自己加的那一项）
    const lineOf = (x: { lines: { id: number; name: string }[] }, name: string) => x.lines.find((l) => l.name === name)!.id;
    await ok(send(li, `/api/frontdesk/lines/${lineOf(withTea, '柠檬茶')}/void`, { reason: '客人不要了' }));
    expect(await changed(ctx.clerk, ticket + 8300)).toEqual(say(6800, '小李刚退了柠檬茶 ×1'));
    // 过了十分钟的不当线索
    await unguarded(
      `UPDATE bill_lines SET posted_at = posted_at - interval '11 minutes', voided_at = voided_at - interval '11 minutes' WHERE id IN (${lineOf(first, '搓澡')}, ${lineOf(withTea, '柠檬茶')})`,
    );
    expect(await changed(li, ticket + 8300)).toEqual(say(6800, plain));
    await ok(settle(ctx.clerk, [v.id], ticket + 6800));
  });

  it('桌台结账：刚被别人结了、别处刚加了东西', async () => {
    const t = await openTable();
    await ok(order(ctx.clerk, t.id));
    await ok(order(li, t.id));
    const pay = (cookie: string, expectedTotal: number) => send(cookie, '/api/dining/tables/checkout', { clientKey: randomUUID(), sessionIds: [t.id], expectedTotal, payments: cash(expectedTotal) });
    expect(refusal(await pay(ctx.clerk, 1500))).toEqual([409, 'PRICE_CHANGED', '应收合计刚刚变为 ¥30.00（小李刚加了柠檬茶 ×1），请核对后重新确认']);
    await ok(pay(li, 3000));
    expect(refusal(await pay(ctx.clerk, 3000))).toEqual([409, 'TABLE_CLOSED', `小李刚给桌 ${t.name} 结了账，这次没有再结`]);
  });
});

it('前台规则「没加上的单」：默认开，关掉以后登录信息里也是关的（页面照它列不列）', async () => {
  const session = async () => (await api(ctx.app, li, 'GET', '/api/auth/me')).body.unplacedReminder;
  expect(await session()).toBe(true);
  const set = async (unplacedReminder: boolean) => expect((await api(ctx.app, ctx.owner, 'PUT', '/api/frontdesk/rules', { unplacedReminder })).body).toMatchObject({ unplacedReminder });
  await set(false);
  expect(await session()).toBe(false);
  await set(true);
  expect(await session()).toBe(true);
});
