// 非现金押金、预付原路退（店主 2026-12-16 DL3「银行卡也要原路退」「微信支付宝也一样」，docs/CASHIER_REVAMP.md 第 10.3 节）：
//   · 手工登记的微信、支付宝、银行卡收的，结账时多出的部分、单独退的整笔，都在 POS 机或商户后台原路退回，登记退款参考号（refund_ref）；
//     没登记、格式不对拒绝（DEPOSIT_REFUND_REF），什么都不记；账上照旧按原方式退，不进钱箱应有现金；
//   · 别人付的也原路退，不再问「退给谁」；现金照旧当面退（别人付的写退给谁）；扫码的照旧自动原路退；
//   · 单独退的参考号进请求摘要：原样重提拿回原结果，同一编号换参考号明确拒绝；日报「押金 / 预付退款」那一行写参考号。
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;
let tagNo = 0;

const code = (r: { body: unknown }) => (r.body as { error?: { code: string } }).error?.code;
const enter = async () => {
  tagNo += 1;
  const r = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode: `R${String(tagNo).padStart(3, '0')}`, zone: 'male' }] });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.visits[0].id as number;
};
const total = async (visitIds: number[]) => (await api(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/checkout-preview?ids=${visitIds.join(',')}`)).body.totalAmount as number;
const quote = async (id: number) => (await api(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/visits/${id}/prepay-quote`)).body.currentDueCents as number;
const collect = async (visitId: number, amount: number, method: string, kind = 'deposit') => {
  const r = await api(ctx.app, ctx.clerk, 'POST', `/api/frontdesk/visits/${visitId}/deposits`, {
    clientKey: randomUUID(),
    amount,
    method,
    reason: kind === 'deposit' ? '外出留牌' : '预付当前消费',
    kind,
    ref: 'POS0001',
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return (r.body.deposits as { id: number; depositNo: string; status: string }[]).filter((d) => d.status === 'held').at(-1)!;
};
const row = async (depositNo: string) =>
  (
    await ctx.sql<{ status: string; refundKind: string | null; refundRef: string; method: string; amount: number; refundDate: string | null }[]>`
    SELECT status, refund_kind, refund_ref, method, amount::int AS amount, to_char(refund_business_date, 'YYYY-MM-DD') AS refund_date FROM tag_deposits WHERE deposit_no = ${depositNo}`
  )[0]!;
const refund = (id: number, body: Record<string, unknown> = {}, key = randomUUID()) => api(ctx.app, ctx.clerk, 'POST', `/api/frontdesk/deposits/${id}/refund`, { clientKey: key, ...body });
const checkout = (visitIds: number[], expectedTotal: number, payments: unknown[], extra: Record<string, unknown> = {}) =>
  api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkouts', { clientKey: randomUUID(), visitIds, expectedTotal, payments, ...extra });

beforeAll(async () => {
  ctx = await setup();
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'R', from: 1, to: 40, width: 3, zone: 'male' })).status).toBe(200);
  expect((await api(ctx.app, ctx.clerk, 'POST', '/api/shifts', { openingCash: 0 })).status).toBe(200);
}, 60_000);
afterAll(async () => ctx?.close());

test('DL3 单独退押金：手工登记的微信、支付宝、银行卡原路退回，登记退款参考号', async ({ step }) => {
  await step('银行卡收的押金：没填、格式不对都拒绝，押金照旧押着；填了（全角、小写、空格收拾好）才退，记下参考号', async () => {
    const v = await enter();
    const d = await collect(v, 5000, 'bank_card');
    expect(code(await refund(d.id))).toBe('DEPOSIT_REFUND_REF');
    expect(code(await refund(d.id, { refundRef: 'ab' }))).toBe('DEPOSIT_REFUND_REF');
    expect(await row(d.depositNo)).toMatchObject({ status: 'held', refundRef: '' });
    const key = randomUUID();
    const ok = await refund(d.id, { refundRef: 'pos 8812' }, key);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(await row(d.depositNo)).toMatchObject({ status: 'refunded', refundKind: 'manual', refundRef: 'POS8812' });
    const shown = (ok.body.deposits as { depositNo: string; refundRef?: string }[]).find((x) => x.depositNo === d.depositNo);
    expect(shown?.refundRef).toBe('POS8812');
    // 原样重提拿回原结果；同一编号换参考号明确拒绝
    expect((await refund(d.id, { refundRef: 'pos 8812' }, key)).status).toBe(200);
    expect(code(await refund(d.id, { refundRef: 'POS9999' }, key))).toBe('IDEMPOTENCY_CONFLICT');
    // 审计写明原路退回与参考号
    const [audit] = await ctx.sql<{ detail: { originalRoute?: boolean; refundRef?: string } }[]>`
      SELECT detail FROM audit_logs WHERE action = 'tag_deposit_refunded' AND detail->>'depositNo' = ${d.depositNo}`;
    expect(audit!.detail).toMatchObject({ originalRoute: true, refundRef: 'POS8812' });
    // 日报「押金 / 预付退款」那一行写参考号
    const date = (await row(d.depositNo)).refundDate!;
    const report = (await api(ctx.app, ctx.owner, 'GET', `/api/reports/sensitive-ops?date=${date}`)).body as {
      groups?: { kind: string; items: { description: string }[] }[];
    };
    const line = report.groups?.find((g) => g.kind === 'deposit_refund')?.items.find((i) => i.description.includes('退押金'));
    expect(line?.description).toContain('原路退回，退款参考号 POS8812');
  });
  await step('微信、支付宝手工登记的同样要参考号；现金照旧一键退，不用填', async () => {
    const v = await enter();
    const wx = await collect(v, 3000, 'wechat');
    expect(code(await refund(wx.id))).toBe('DEPOSIT_REFUND_REF');
    expect((await refund(wx.id, { refundRef: 'WXR12345' })).status).toBe(200);
    const ali = await collect(v, 2000, 'alipay');
    expect(code(await refund(ali.id))).toBe('DEPOSIT_REFUND_REF');
    expect((await refund(ali.id, { refundRef: 'ZFBR6789' })).status).toBe(200);
    const cash = await collect(v, 1000, 'cash');
    expect((await refund(cash.id)).status).toBe(200);
    expect(await row(cash.depositNo)).toMatchObject({ status: 'refunded', refundRef: '' });
  });
});

test('DL3 结账时多出：手工登记的原路退回，各笔登记退款参考号', async ({ step }) => {
  await step('自己付的银行卡预付比应收多：不填参考号拒绝、什么都不记；填了才结，备注与押金上都记着', async () => {
    const v = await enter();
    const due = await total([v]);
    const d = await collect(v, due + 500, 'bank_card', 'current_bill_prepay');
    const pays = [{ method: 'bank_card', amount: due, ref: `押金 ${d.depositNo} 抵扣`, depositNo: d.depositNo }];
    const miss = await checkout([v], due, pays);
    expect(code(miss), JSON.stringify(miss.body)).toBe('DEPOSIT_REFUND_REF');
    expect(miss.body.error.details).toMatchObject({ depositNo: d.depositNo, amount: 500 });
    expect(await row(d.depositNo)).toMatchObject({ status: 'held', refundRef: '' });
    // 别的押金编号、格式不对都拒绝
    expect(code(await checkout([v], due, pays, { depositRefundRefs: [{ depositNo: 'YJ00000000-0000', ref: 'POS5566' }] }))).toBe('DEPOSIT_CHANGED');
    expect(code(await checkout([v], due, pays, { depositRefundRefs: [{ depositNo: d.depositNo, ref: '12' }] }))).toBe('DEPOSIT_REFUND_REF');
    const ok = await checkout([v], due, pays, { depositRefundRefs: [{ depositNo: d.depositNo, ref: 'pos5566' }] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.note).toContain(`多出的预付原路退回（退款参考号）：${d.depositNo} POS5566`);
    expect(await row(d.depositNo)).toMatchObject({ status: 'refunded', refundKind: 'checkout', refundRef: 'POS5566' });
  });
  await step('抵扣正好用完的不用填；不抵（整笔退）的照样要填', async () => {
    const v = await enter();
    const due = await total([v]);
    const d = await collect(v, due, 'wechat', 'current_bill_prepay');
    const exact = await checkout([v], due, [{ method: 'wechat', amount: due, ref: `押金 ${d.depositNo} 抵扣`, depositNo: d.depositNo }]);
    expect(exact.status, JSON.stringify(exact.body)).toBe(200);
    expect(await row(d.depositNo)).toMatchObject({ status: 'refunded', refundRef: '' });
    const w = await enter();
    const wDue = await total([w]);
    const dep = await collect(w, 3000, 'alipay');
    const cash = [{ method: 'cash', amount: wDue, ref: '' }];
    expect(code(await checkout([w], wDue, cash))).toBe('DEPOSIT_REFUND_REF');
    expect((await checkout([w], wDue, cash, { depositRefundRefs: [{ depositNo: dep.depositNo, ref: 'ZFB0001' }] })).status).toBe(200);
    expect(await row(dep.depositNo)).toMatchObject({ status: 'refunded', refundRef: 'ZFB0001' });
  });
  await step('别人替付的（买单不离场，银行卡）多出来也原路退，不再问退给谁；现金的照旧要写退给谁', async () => {
    const a = await enter();
    const b = await enter();
    const due = await total([a]);
    const stay = await quote(b);
    const paid = await checkout([a], due, [{ method: 'bank_card', amount: due + stay, ref: 'POS7001' }], { stays: [{ visitId: b, amount: stay }] });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    const [d] = (await api(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/visits/${b}`)).body.deposits as { depositNo: string; method: string; payerNote: string }[];
    expect(d).toMatchObject({ method: 'bank_card' });
    expect(d!.payerNote).not.toBe('');
    const bTotal = await total([b]);
    const pays = [
      { method: 'bank_card', amount: bTotal - 100, ref: `押金 ${d!.depositNo} 抵扣`, depositNo: d!.depositNo },
      { method: 'cash', amount: 100, ref: '' },
    ];
    // 原来要写退给谁（DEPOSIT_RETURN_NOTE），现在要原路退的参考号
    expect(code(await checkout([b], bTotal, pays))).toBe('DEPOSIT_REFUND_REF');
    const ok = await checkout([b], bTotal, pays, { depositRefundRefs: [{ depositNo: d!.depositNo, ref: 'POS7002' }] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.note).not.toContain('多出的预付退给');
    expect(await row(d!.depositNo)).toMatchObject({ status: 'refunded', refundRef: 'POS7002' });
  });
  await step('现金押金填了参考号也不收（这次没有要原路退的，DEPOSIT_CHANGED）', async () => {
    const v = await enter();
    const due = await total([v]);
    const d = await collect(v, 2000, 'cash');
    const pays = [{ method: 'cash', amount: due, ref: '' }];
    expect(code(await checkout([v], due, pays, { depositRefundRefs: [{ depositNo: d.depositNo, ref: 'POS1111' }] }))).toBe('DEPOSIT_CHANGED');
    expect((await checkout([v], due, pays)).status).toBe(200);
    expect(await row(d.depositNo)).toMatchObject({ status: 'refunded', refundRef: '' });
  });
});
