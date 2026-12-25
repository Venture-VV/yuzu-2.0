// 开票防错（docs/WALLET_LOTS.md 第 8 节，CZT13）：退过储值的充值不能全额开、已开的标「要红冲」；还有效的发票给退储值核对用
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MemberRefundPlan } from '../src/shared/member-refunds';
import type { MembershipRules } from '../src/shared/membership';
import { activeRechargeInvoices } from '../src/server/modules/sales-invoices';
import { api, createMember, PASSWORD, rechargeBody, setup, type TestContext } from './helpers';

let ctx: TestContext;
let today: string;
const yuan = (n: number) => n * 100;

beforeAll(async () => {
  ctx = await setup();
  const r = (await api(ctx.app, ctx.clerk, 'GET', '/api/membership/rules')).body as MembershipRules;
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/membership/rules', { ...r, firstRechargeMinCents: yuan(100), topUpMinCents: yuan(100) })).status).toBe(200);
  today = (await api(ctx.app, ctx.owner, 'GET', '/api/auth/me')).body.today;
}, 60_000);
afterAll(async () => ctx?.close());

const recharge = async (memberId: number, paid: number) => {
  const r = await api(ctx.app, ctx.clerk, 'POST', '/api/recharges', rechargeBody(memberId, paid));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.recharge as { id: number; docNo: string };
};
const refund = async (memberId: number, amount: number) => {
  const g = await api(ctx.app, ctx.clerk, 'POST', '/api/auth/authorize', { username: 'owner', password: PASSWORD, purpose: 'member_refund', scope: { memberId, amount } });
  const p = (await api(ctx.app, ctx.clerk, 'GET', `/api/members/${memberId}/refund-plan?amount=${amount}`)).body as MemberRefundPlan;
  const r = await api(ctx.app, ctx.clerk, 'POST', `/api/members/${memberId}/refunds`, {
    clientKey: randomUUID(),
    amount: p.amount,
    expectedBonus: p.bonus,
    lines: p.lines.map((l) => ({ source: l.source, id: l.id, method: l.method ?? 'cash', amount: l.amount, ref: l.method && l.method !== 'cash' ? `REF-${l.id}` : '' })),
    reason: '会员搬家，退卡',
    grantId: g.body.grantId,
  });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
};
const ask = (sourceId: number, amountCents: number) =>
  api(ctx.app, ctx.clerk, 'POST', '/api/invoice-requests', { clientKey: randomUUID(), sourceType: 'recharge', sourceId, amountCents, titleType: 'personal', title: '王先生' });
const issue = (id: number, invoiceNo: string, version = 1) => api(ctx.app, ctx.owner, 'POST', `/api/erp/sales-invoices/${id}/issue`, { version, invoiceNo, invoiceDate: today });
const requested = async (sourceId: number, amountCents: number) => {
  const r = await ask(sourceId, amountCents);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.request.id as number;
};

describe('退过储值的充值', () => {
  it('可开金额减去已退的；申请以后才退的登记不了，已开以后才退的标「要红冲」', async () => {
    const m = await createMember(ctx, '退卡开票');
    const rc = await recharge(m.id, yuan(500));
    const first = await requested(rc.id, yuan(500));
    await refund(m.id, yuan(200));
    const info = (await api(ctx.app, ctx.clerk, 'GET', `/api/invoice-requests/source?type=recharge&id=${rc.id}`)).body;
    expect(info.invoiceableCents).toBe(yuan(300));
    expect(info.basis.join('')).toContain('已退储值 ¥200.00');
    expect((await issue(first, '26440000000000000201')).body.error.code).toBe('SOURCE_CHANGED');
    expect((await api(ctx.app, ctx.owner, 'POST', `/api/erp/sales-invoices/${first}/reject`, { version: 1, reason: '退了储值，按现在的金额重开' })).status).toBe(200);
    expect((await ask(rc.id, yuan(500))).body.error.code).toBe('AMOUNT_OVER');
    const again = await requested(rc.id, yuan(300));
    expect((await issue(again, '26440000000000000202')).body).toMatchObject({ status: 'issued', sourceReduced: false });
    await refund(m.id, yuan(100));
    const red = (await api(ctx.app, ctx.owner, 'GET', '/api/erp/sales-invoices?status=red')).body;
    expect((red.rows as { id: number }[]).find((r) => r.id === again)).toMatchObject({ sourceReduced: true, sourceVoided: false });
    expect(red.counts.redFlag).toBe(1);
  });
});

describe('activeRechargeInvoices', () => {
  it('已开、冲红中、已交服务商等结果的算有效；只申请的、驳回的、作废的不算', async () => {
    const m = await createMember(ctx, '有效发票');
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) ids.push((await recharge(m.id, yuan(100 + i))).id);
    const [issued, onlyAsked, voided, sending] = ids as [number, number, number, number];
    const a = await requested(issued, yuan(100));
    expect((await issue(a, '26440000000000000301')).status).toBe(200);
    await requested(onlyAsked, yuan(100));
    const v = await requested(voided, yuan(100));
    expect((await issue(v, '26440000000000000302')).status).toBe(200);
    expect((await api(ctx.app, ctx.owner, 'POST', `/api/erp/sales-invoices/${v}/void`, { version: 2, reason: '开错了抬头' })).status).toBe(200);
    const s = await requested(sending, yuan(100));
    await ctx.sql`UPDATE invoice_requests SET issued_via = 'sending' WHERE id = ${s}`;
    expect(await activeRechargeInvoices(ctx.sql, ids)).toEqual([
      expect.objectContaining({ rechargeId: issued, requestId: a, state: 'issued', invoiceNo: '26440000000000000301', invoiceDate: today, amountCents: yuan(100) }),
      expect.objectContaining({ rechargeId: sending, requestId: s, state: 'sending', invoiceNo: null }),
    ]);
    await ctx.sql`UPDATE invoice_requests SET reverse_requested_at = now(), reverse_reason = '测试冲红', reverse_requested_by = ${ctx.ownerId} WHERE id = ${a}`;
    expect((await activeRechargeInvoices(ctx.sql, [issued]))[0]!.state).toBe('reversing');
    expect(await activeRechargeInvoices(ctx.sql, [])).toEqual([]);
  });
});
