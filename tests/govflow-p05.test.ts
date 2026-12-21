// 业财法 P05 付款与紧急特批（docs/APPROVAL_V4.md 第 9 节，合成数据、测试库）：
// 正常付款简化（场景 11）、无合同付款拦截与高额链（场景 13、24）、紧急特批（场景 14–16）、发票先票后款与后补（场景 21）、
// 重复支付校验（剩余应付、同一发票号、银行流水号）、收款账户变更后三岗重新授权（业财法 V2.0 第 1 批）、出纳独立核验。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { test } from './steps';
import { withCreditCheck } from '../src/shared/govflow-supply';
import { authPath, consent, emergencyDraft, verifyFields, wechatAuthority } from './govflow-emergency-helpers';
import { act, setupPeople, yuan, type People } from './govflow-helpers';
import { acceptance, link, sign, signedErpContract } from './govflow-payment-fixtures';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;
let p: People;
const c = (u: string) => p.cookies[u]!;
const doc = async (id: number, cookie = c('gf_clerk')) => (await api(ctx.app, cookie, 'GET', `/api/gf/docs/${id}`)).body;
const labels = (d: { nodes: { label: string }[] }) => d.nodes.map((x) => x.label);
let code = 1;
const ACCOUNT = '6222111122223333';

async function activeSupplier(name: string, account = ACCOUNT) {
  const s = await api(ctx.app, c('gf_clerk'), 'POST', '/api/gf/suppliers', {
    clientKey: randomUUID(),
    name,
    creditCode: withCreditCheck(`91440300MA5Q${String(code++).padStart(5, '0')}`),
    categories: ['general'],
    bankName: '合成银行',
    bankAccount: account,
    accountName: name,
    qualifications: [
      { kind: 'business_license', no: 'A', expiresOn: null },
      { kind: 'bank_account_proof', no: 'B', expiresOn: null },
    ],
  });
  const a = await api(ctx.app, c('gf_clerk'), 'POST', `/api/gf/suppliers/${s.body.id}/admit`, { clientKey: randomUUID() });
  await act(ctx, c('gf_sc'), a.body.docId, 1);
  await act(ctx, c('gf_ic'), a.body.docId, 2);
  await act(ctx, c('gf_chair'), a.body.docId, 3);
  return s.body.id as number;
}
async function pendingContract(supplierId: number, exTax: number, taxIncl: number) {
  const [supplier] = await ctx.sql<{ name: string }[]>`SELECT name FROM gf_suppliers WHERE id=${supplierId}`;
  const r = await api(ctx.app, c('gf_clerk'), 'POST', '/api/gf/contracts', {
    clientKey: randomUUID(),
    type: 'service',
    title: '合成维保',
    counterparty: supplier!.name,
    supplierId,
    departmentId: p.deptId,
    performerId: p.ids.gf_perf,
    substance: { laborResult: true },
    totalExTaxCents: exTax,
    taxInclusiveCents: taxIncl,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { id: Number(r.body.docId), party: supplier!.name };
}
async function approvedContract(supplierId: number, exTax: number, taxIncl: number) {
  const { id, party } = await pendingContract(supplierId, exTax, taxIncl);
  await act(ctx, c('gf_head'), id, 1);
  await act(ctx, c('gf_perf'), id, 2);
  await act(ctx, c('gf_fin'), id, 3);
  await act(ctx, c('gf_legal'), id, 3);
  const d = await act(ctx, c('gf_chief'), id, 4);
  expect(d.body.status).toBe('to_execute');
  // 13 要求实际签署、节点和验收。仅审批通过不再满足正常付款的前提。
  await sign(ctx, p, id);
  await link(ctx, p, id, await signedErpContract(ctx, p, party, taxIncl));
  return id;
}
const pay = (body: Record<string, unknown>, cookie = c('gf_clerk')) =>
  api(ctx.app, cookie, 'POST', '/api/gf/payments', {
    clientKey: randomUUID(),
    title: '合成付款',
    departmentId: p.deptId,
    category: 'service',
    invoice: 'received',
    acceptanceBasis: '验收单 YS-001',
    ...(body.contractDocId ? { paymentNode: 'acceptance' } : {}),
    ...body,
  });
async function approveNormal(id: number) {
  await act(ctx, c('gf_head'), id, 1);
  await act(ctx, c('gf_fin'), id, 2);
  return act(ctx, c('gf_cash'), id, 3);
}

async function approveSerial(id: number) {
  for (const [i, u] of ['gf_head', 'gf_chief', 'gf_cfo'].entries()) {
    const r = await act(ctx, c(u), id, i + 1);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
}

beforeAll(async () => {
  ctx = await setup();
  p = await setupPeople(ctx);
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

describe('13 合同内正常付款（原场景 11）', () => {
  it('有效合同 + 验收依据 + 剩余应付内 + 已取票：部门负责人 → 财务 → 出纳；出纳要重新输入账号核验、流水号唯一', async () => {
    const sid = await activeSupplier('合成维保公司');
    const cid = await approvedContract(sid, yuan(5_000), yuan(5_300));
    const r = await pay({ contractDocId: cid, amountCents: yuan(3_000), invoiceNo: 'FP-11' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const application = await doc(r.body.docId);
    expect(labels(application)).toEqual(['部门负责人', '财务审核人', '出纳']);
    expect(application.payload.performance).toMatchObject({ stage: 'acceptance', version: 1 });
    expect(application.payload.performance.acceptanceId).toBeGreaterThan(0);
    expect(application.payload.acceptanceBasis).toBe('ERP 验收 #' + application.payload.performance.acceptanceId);
    const plan = async () => (await api(ctx.app, c('gf_clerk'), 'GET', '/api/gf/payment-controls/contracts/' + cid)).body.plan;
    expect(await plan()).toMatchObject({ paid: 0, inFlight: yuan(3_000), available: yuan(2_300) });
    expect((await pay({ contractDocId: cid, amountCents: 1, payeeAccount: '6222000000000000' })).body.error.code).toBe('GF_ACCOUNT_MISMATCH');
    // 超过剩余应付（5,300 − 3,000 = 2,300，在途也算）拒绝：重复支付
    expect((await pay({ contractDocId: cid, amountCents: yuan(2_300) + 1, invoiceNo: 'FP-12' })).body.error.code).toBe('GF_OVERPAY');
    // 同一收款方同一发票号只付一次
    expect((await pay({ contractDocId: cid, amountCents: yuan(100), invoiceNo: 'FP-11' })).body.error.code).toBe('GF_DUPLICATE_PAYMENT');
    // 没有验收依据（非预付）拦截
    expect((await pay({ contractDocId: cid, amountCents: yuan(100), acceptanceBasis: '' })).body.error.code).toBe('GF_PAYMENT_BLOCKED');
    const approved = await approveNormal(r.body.docId);
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const bypass = await api(ctx.app, c('gf_clerk'), 'POST', `/api/gf/docs/${r.body.docId}/execute`, { version: approved.body.version, step: 'complete' });
    expect(bypass.body.error.code).toBe('GF_PAYMENT_EXECUTE');
    expect(
      (await api(ctx.app, c('gf_clerk'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, { clientKey: randomUUID(), amountCents: yuan(3_000), bankRef: 'YH-1', accountConfirm: ACCOUNT })).status,
    ).toBe(403);
    const wrong = await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, {
      clientKey: randomUUID(),
      amountCents: yuan(3_000),
      bankRef: 'YH-1',
      accountConfirm: '6222000000000000',
    });
    expect(wrong.body.error.code).toBe('GF_ACCOUNT_MISMATCH');
    const partKey = randomUUID();
    const part = await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, { clientKey: partKey, amountCents: yuan(1_000), bankRef: 'YH-1', accountConfirm: ACCOUNT });
    expect(part.body.paidCents).toBe(yuan(1_000));
    expect(await plan()).toMatchObject({ paid: yuan(1_000), inFlight: yuan(2_000), available: yuan(2_300) });
    // 同一编号原样重提不再付；换了金额、流水号的拒绝，不当成已付（2026-12-09 同类排查：锁里按编号查到要核对内容）
    const replay = await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, { clientKey: partKey, amountCents: yuan(1_000), bankRef: 'YH-1', accountConfirm: ACCOUNT });
    expect(replay.body.paidCents).toBe(yuan(1_000));
    const reused = await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, { clientKey: partKey, amountCents: yuan(2_000), bankRef: 'YH-2', accountConfirm: ACCOUNT });
    expect(reused.status).toBe(409);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await doc(r.body.docId)).status).toBe('executing');
    expect(
      (await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, { clientKey: randomUUID(), amountCents: yuan(2_000), bankRef: 'YH-1', accountConfirm: ACCOUNT })).body.error
        .code,
    ).toBe('GF_DUPLICATE_PAYMENT');
    expect(
      (await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, { clientKey: randomUUID(), amountCents: yuan(2_000) + 1, bankRef: 'YH-2', accountConfirm: ACCOUNT })).body.error
        .code,
    ).toBe('GF_OVERPAY');
    await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, { clientKey: randomUUID(), amountCents: yuan(2_000), bankRef: 'YH-2', accountConfirm: ACCOUNT });
    expect((await doc(r.body.docId)).status).toBe('completed');
    expect(await plan()).toMatchObject({ paid: yuan(3_000), inFlight: 0, available: yuan(2_300) });
  });

  it('已批后验收不通过即停付，再次合格也不能沿用旧验收，原申请继续占用额度', async () => {
    const account = '6222111122223300';
    const sid = await activeSupplier('合成复验公司', account);
    const cid = await approvedContract(sid, yuan(2_000), yuan(2_000));
    const r = await pay({ contractDocId: cid, amountCents: yuan(1_000), invoiceNo: 'FP-13' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const id = r.body.docId;
    expect((await approveNormal(id)).status).toBe(200);
    const erp = (await doc(id)).payload.performance.contractId;
    const payout = () =>
      api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${id}/pay`, {
        clientKey: randomUUID(),
        amountCents: yuan(100),
        bankRef: 'YH-13',
        accountConfirm: account,
      });
    await acceptance(ctx, erp, 'fail');
    expect((await payout()).body.error.code).toBe('GF_CONTRACT_HOLD');
    await acceptance(ctx, erp, 'pass');
    expect((await payout()).body.error.code).toBe('GF_CONTRACT_STALE');
    expect(await ctx.sql`SELECT id FROM gf_payouts WHERE doc_id=${id}`).toHaveLength(0);
    const plan = await api(ctx.app, c('gf_clerk'), 'GET', '/api/gf/payment-controls/contracts/' + cid);
    expect(plan.body.plan).toMatchObject({ paid: 0, inFlight: yuan(1_000), available: yuan(1_000) });
  });
});

test('无合同付款（场景 13、24）', async ({ step }) => {
  await step('采购 / 服务 / 工程到 1 万必须签合同：9,999.99 可以，10,000.00 拦截', async () => {
    const ok = await pay({ category: 'purchase', payeeName: '合成杂货', payeeAccount: '6222555566667777', amountCents: yuan(10_000) - 1 });
    expect(ok.status).toBe(200);
    expect(labels(await doc(ok.body.docId))).toEqual(['部门负责人', '财务审核人', '出纳']);
    const no = await pay({ category: 'purchase', payeeName: '合成杂货', payeeAccount: '6222555566667777', amountCents: yuan(10_000) });
    expect(no.body.error.code).toBe('GF_CONTRACT_REQUIRED');
  });
  await step('高额（≥ 5 万）或异常的无合同付款：CFO → CEO → 董事长；49,999.99 不升级', async () => {
    const low = await pay({ category: 'tax', payeeName: '合成税务', payeeAccount: '6222999900001111', amountCents: yuan(50_000) - 1 });
    expect(labels(await doc(low.body.docId))).toEqual(['部门负责人', '财务审核人', '出纳']);
    const high = await pay({ category: 'tax', payeeName: '合成税务', payeeAccount: '6222999900001111', amountCents: yuan(50_000) });
    expect(labels(await doc(high.body.docId))).toEqual(['部门负责人', '财务审核人', 'CFO', 'CEO', '董事长', '出纳']);
    const ab = await pay({ category: 'other', payeeName: '合成杂项', payeeAccount: '6222999900002222', amountCents: yuan(100), abnormal: true });
    expect(labels(await doc(ab.body.docId))).toEqual(['部门负责人', '财务审核人', 'CFO', 'CEO', '董事长', '出纳']);
  });
});

describe('发票（场景 21）', () => {
  it('非预付不能「暂不需要」；登记后补 5 个工作日、补票后完成；预付款可以先付', async () => {
    const no = await pay({ category: 'utility', payeeName: '合成水务', payeeAccount: '6222000011110000', amountCents: yuan(500), invoice: 'not_required' });
    expect(no.body.error.code).toBe('GF_PAYMENT_BLOCKED');
    const later = await pay({ category: 'utility', payeeName: '合成水务', payeeAccount: '6222000011110000', amountCents: yuan(500), invoice: 'later' });
    const d = await doc(later.body.docId);
    expect(d.payload.invoice).toBe('later');
    await approveNormal(later.body.docId);
    await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${later.body.docId}/pay`, { clientKey: randomUUID(), amountCents: yuan(500), bankRef: 'YH-21', accountConfirm: '6222000011110000' });
    expect((await doc(later.body.docId)).status).toBe('backfill_pending');
    await api(ctx.app, c('gf_clerk'), 'POST', `/api/gf/payments/${later.body.docId}/invoice`, { invoiceNo: 'FP-21' });
    expect((await doc(later.body.docId)).status).toBe('completed');
    const pre = await pay({ category: 'other', payeeName: '合成预付', payeeAccount: '6222000011112345', amountCents: yuan(500), invoice: 'not_required', prepay: true, acceptanceBasis: '' });
    expect(pre.status).toBe(200);
  });
});

test('紧急特批（场景 14–16）', async ({ step }) => {
  await step('三岗微信签齐后出纳核验；分次累计不超特批金额；换账户要重新特批', async () => {
    const s = await wechatAuthority(ctx, p);
    const base = { category: 'service', payeeName: '合成抢修队', payeeAccount: '6222777788889999', authorizationNo: s.bizNo, acceptanceBasis: '' };
    // 旧双人编号即使与已签三岗业务号同时传入，也不能用来申请。
    expect((await pay({ ...base, specialId: s.id, amountCents: 1 })).body.error.code).toBe('GF_REAUTH_REQUIRED');
    const p1 = await pay({ ...base, amountCents: yuan(12_000) });
    expect(p1.status, JSON.stringify(p1.body)).toBe(200);
    const d = await doc(p1.body.docId);
    expect(labels(d)).toEqual(['出纳']);
    expect(d.entityId).toBe((await doc(s.id)).entityId);
    expect(d.entityId).toBeGreaterThan(0);
    expect(d.payload.performance).toBeUndefined();
    // 14：未实付不开始补登计时。
    expect(d.status).toBe('reviewing');
    expect(d.overdue).toBe(false);
    // 累计超特批：12,000 + 8,000.01
    expect((await pay({ ...base, amountCents: yuan(8_000) + 1 })).body.error.code).toBe('GF_SPECIAL_EXCEEDED');
    const p2 = await pay({ ...base, amountCents: yuan(8_000) });
    expect(p2.status).toBe(200);
    // 换账户
    expect((await pay({ ...base, payeeAccount: '6222000000009999', amountCents: yuan(1) })).body.error.code).toBe('GF_SPECIAL_ACCOUNT');
    // 出纳核验付款、分次补登
    expect((await act(ctx, c('gf_cash'), p1.body.docId, 1)).status).toBe(200);
    // 原授权与本单的出纳审批分别复核。即使本单未改，原授权的责任人已变也不能登记。
    await ctx.sql`UPDATE departments SET head_id=${p.ids.gf_clerk2!} WHERE id=${p.deptId}`;
    try {
      const old = await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${p1.body.docId}/pay`, {
        clientKey: randomUUID(),
        bankRef: 'YH-14',
        amountCents: 1,
        nameConfirm: base.payeeName,
        accountConfirm: base.payeeAccount,
        consentChecked: true,
      });
      expect(old.body.error.code).toBe('GF_AUTH_STALE');
      expect(await ctx.sql`SELECT id FROM gf_payouts WHERE doc_id=${p1.body.docId}`).toHaveLength(0);
    } finally {
      await ctx.sql`UPDATE departments SET head_id=${p.ids.gf_head!} WHERE id=${p.deptId}`;
    }
    const paid = await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${p1.body.docId}/pay`, {
      clientKey: randomUUID(),
      amountCents: yuan(10_000),
      bankRef: 'YH-14',
      nameConfirm: '合成抢修队',
      consentChecked: true,
      accountConfirm: '6222777788889999',
    });
    expect(paid.status, JSON.stringify(paid.body)).toBe(200);
    expect((await doc(p1.body.docId)).status).toBe('special_backfill');
    expect(paid.body.payouts[0].evidence.closedAt).toBeNull();
    expect(paid.body.authorization).toMatchObject({ paidCents: yuan(10_000), pendingCents: yuan(10_000), availableCents: 0 });
    expect(paid.body).toMatchObject({ paidCents: yuan(10_000), specialRemainingCents: yuan(10_000) });
  });
  await step('非三岗拒绝；供应商已入库且合同有效的不用紧急特批', async () => {
    const source = await emergencyDraft(ctx, p);
    const wrong = consent(p);
    wrong[2]!.staffId = p.ids.gf_ceo!;
    const bad = await api(ctx.app, c('gf_clerk'), 'POST', authPath, { clientKey: randomUUID(), bizNo: source.bizNo, channel: 'wechat', confirmations: wrong });
    expect(bad.body.error.code).toBe('GF_SPECIAL_CONFIRMERS');
    expect((await pay({ authorizationNo: source.bizNo, amountCents: 100, payeeName: '合成抢修队', payeeAccount: '6222777788889999' })).body.error.code).toBe('GF_NOT_APPROVED');
    const sid = await activeSupplier('合成正常供应商', '6222333344445555');
    const cid = await approvedContract(sid, yuan(1_000), yuan(1_060));
    const sp = await wechatAuthority(ctx, p, '6222333344445555');
    expect((await pay({ contractDocId: cid, authorizationNo: sp.bizNo, amountCents: yuan(100) })).body.error.code).toBe('GF_NOT_EMERGENCY');
  });
});

it('14 在审合同按三岗授权付款，后补微信时实付不得早于出纳独立核验', async () => {
  const account = '6222999900000003';
  const name = '合成抢修队';
  const supplierId = await activeSupplier(name, account);
  const { id: contractDocId } = await pendingContract(supplierId, yuan(20_000), yuan(21_200));
  const terms = { contractDocId, supplierId, prepay: true, paymentNode: '抢修预付款' };
  const source = await emergencyDraft(ctx, p, account, terms);
  const register = (input: Record<string, unknown>, user = 'gf_clerk') => api(ctx.app, c(user), 'POST', authPath, { clientKey: randomUUID(), bizNo: source.bizNo, ...input });
  expect((await register({ channel: 'oa' })).status).toBe(200);
  await approveSerial(source.id);
  const r = await pay({ ...terms, authorizationNo: source.bizNo, amountCents: yuan(100), acceptanceBasis: '' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const id = r.body.docId;
  expect((await doc(id)).payload.performance).toBeUndefined();
  expect((await act(ctx, c('gf_cash'), id, 1)).status).toBe(200);
  expect((await register({ channel: 'wechat', confirmations: consent(p) })).status).toBe(200);
  expect((await register(verifyFields(source.bizNo, account), 'gf_cash')).status).toBe(200);
  const [verification] = await ctx.sql<{ verifiedAt: string }[]>`SELECT detail->>'verifiedAt' AS verified_at FROM gf_payment_events WHERE doc_id=${source.id} AND kind='verify'`;
  const verifiedAt = verification!.verifiedAt;
  const payout = (paidAt: string) =>
    api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${id}/pay`, {
      clientKey: randomUUID(),
      amountCents: yuan(100),
      bankRef: 'YH-14-WX',
      accountConfirm: account,
      nameConfirm: name,
      consentChecked: true,
      paidAt,
    });
  expect((await payout(new Date(Date.parse(verifiedAt) - 1).toISOString())).body.error.code).toBe('GF_PAY_TIME');
  expect(await ctx.sql`SELECT id FROM gf_payouts WHERE doc_id=${id}`).toHaveLength(0);
  const paid = await payout(verifiedAt);
  expect(paid.status, JSON.stringify(paid.body)).toBe(200);
  expect(paid.body.paidCents).toBe(yuan(100));
  expect(paid.body.payouts[0].evidence.closedAt).toBeNull();
});

describe('21 普通付款收款账户变更', () => {
  it('账户变更在审时不能发起；通过后已批付款的旧授权失效，要部门负责人 → 财总 → CFO 重新授权才能付（业财法 V2.0 第 1 批，财务一人重新确认已停用）', async () => {
    const sid = await activeSupplier('合成换账户公司', '6222444455556666');
    const cid = await approvedContract(sid, yuan(2_000), yuan(2_000));
    const r = await pay({ contractDocId: cid, amountCents: yuan(1_000), invoiceNo: 'FP-77' });
    await approveNormal(r.body.docId);
    const ch = await api(ctx.app, c('gf_clerk'), 'POST', `/api/gf/suppliers/${sid}/change`, {
      clientKey: randomUUID(),
      reason: '换户',
      changes: { bankAccount: '6222444455550000', accountName: '合成换账户公司收款专户' },
    });
    expect((await pay({ contractDocId: cid, amountCents: yuan(100), invoiceNo: 'FP-78' })).body.error.code).toBe('GF_ACCOUNT_PENDING');
    const blocked = await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, {
      clientKey: randomUUID(),
      amountCents: yuan(1_000),
      bankRef: 'YH-77',
      accountConfirm: '6222444455556666',
    });
    expect(blocked.body.error.code).toBe('GF_ACCOUNT_CHANGED');
    await act(ctx, c('gf_sc'), ch.body.docId, 1);
    const done = await act(ctx, c('gf_chair'), ch.body.docId, 2);
    expect(done.body.cc.map((x: { role: string }) => x.role)).toContain('finance_reviewer');
    const v = (await api(ctx.app, c('gf_clerk'), 'GET', `/api/gf/payments/${r.body.docId}`)).body;
    expect(v.needsReconfirm).toBe(true);
    expect(v.authorization).toBeNull();
    expect(v.accountName).toBe('合成换账户公司');
    expect(await ctx.sql`SELECT id FROM oa_notifications WHERE ref_type='gf_account_change' AND ref_id=${r.body.docId} AND staff_id=${p.ids.gf_fin!}`).toHaveLength(1);
    expect(v.canReauthorize).toBe(true);
    expect(
      (await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, { clientKey: randomUUID(), amountCents: yuan(1_000), bankRef: 'YH-77', accountConfirm: '6222444455550000' }))
        .body.error.code,
    ).toBe('GF_ACCOUNT_CHANGED');
    // 原来的「财务一人重新确认」停用
    expect((await api(ctx.app, c('gf_fin'), 'POST', `/api/gf/payments/${r.body.docId}/reconfirm`, {})).body.error.code).toBe('GF_REAUTH_REQUIRED');
    expect((await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/reauthorize`, { reason: '换户' })).status).toBe(403);
    const ra = await api(ctx.app, c('gf_clerk'), 'POST', `/api/gf/payments/${r.body.docId}/reauthorize`, { reason: '供应商换开户行' });
    expect(ra.status, JSON.stringify(ra.body)).toBe(200);
    expect(labels(await doc(r.body.docId))).toEqual(['部门负责人', '财总', 'CFO']);
    expect((await doc(r.body.docId)).payload.reauth).toMatchObject({ supplierVersion: 2, accountName: '合成换账户公司收款专户' });
    expect((await act(ctx, c('gf_head'), r.body.docId, 1)).status).toBe(200);
    expect((await act(ctx, c('gf_cfo'), r.body.docId, 2)).status).toBe(403);
    expect((await act(ctx, c('gf_chief'), r.body.docId, 2)).status).toBe(200);
    expect((await act(ctx, c('gf_cfo'), r.body.docId, 3)).status).toBe(200);
    // 重签完成后，实付仍须复核这一轮的审批授权。
    await ctx.sql`UPDATE departments SET head_id=${p.ids.gf_clerk2!} WHERE id=${p.deptId}`;
    try {
      const stale = await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, {
        clientKey: randomUUID(),
        amountCents: 1,
        bankRef: 'YH-78',
        accountConfirm: '6222444455550000',
      });
      expect(stale.body.error.code).toBe('GF_AUTH_STALE');
      expect(await ctx.sql`SELECT id FROM gf_payouts WHERE doc_id=${r.body.docId}`).toHaveLength(0);
    } finally {
      await ctx.sql`UPDATE departments SET head_id=${p.ids.gf_head!} WHERE id=${p.deptId}`;
    }
    const ok = await api(ctx.app, c('gf_cash'), 'POST', `/api/gf/payments/${r.body.docId}/pay`, {
      clientKey: randomUUID(),
      amountCents: yuan(1_000),
      bankRef: 'YH-78',
      accountConfirm: '6222444455550000',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.paidCents).toBe(yuan(1_000));
    expect(ok.body).toMatchObject({ payeeName: '合成换账户公司', accountName: '合成换账户公司收款专户', needsReconfirm: false, authorization: null });
  });
});

it('15 原供应商换户再换回也不恢复微信或 OA 原授权，重签只恢复这一申请', async () => {
  const payeeName = '合成抢修队';
  const initial = '6222999900000001';
  const supplierId = await activeSupplier(payeeName, initial);
  const source = await emergencyDraft(ctx, p, initial, { supplierId });
  const a = await api(ctx.app, c('gf_clerk'), 'POST', authPath, { clientKey: randomUUID(), bizNo: source.bizNo, channel: 'oa' });
  expect(a.status, JSON.stringify(a.body)).toBe(200);
  await approveSerial(source.id);
  const input = { authorizationNo: source.bizNo, amountCents: 10000, supplierId };
  const payment = await pay(input);
  expect(payment.status, JSON.stringify(payment.body)).toBe(200);
  const id = payment.body.docId;
  expect((await act(ctx, c('gf_cash'), id, 1)).status).toBe(200);
  for (const bankAccount of ['6222999900000002', initial]) {
    const ch = await api(ctx.app, c('gf_clerk'), 'POST', `/api/gf/suppliers/${supplierId}/change`, { clientKey: randomUUID(), reason: '变更账户', changes: { bankAccount } });
    expect(ch.status, JSON.stringify(ch.body)).toBe(200);
    expect((await act(ctx, c('gf_sc'), ch.body.docId, 1)).status).toBe(200);
    expect((await act(ctx, c('gf_chair'), ch.body.docId, 2)).status).toBe(200);
  }
  expect((await pay(input)).body.error.code).toBe('GF_AUTH_STALE');
  const path = `/api/gf/payments/${id}`;
  const execution = { clientKey: randomUUID(), nameConfirm: payeeName, accountConfirm: initial, consentChecked: true, bankRef: randomUUID(), amountCents: 10000 };
  expect((await api(ctx.app, c('gf_cash'), 'POST', path + '/pay', execution)).body.error.code).toBe('GF_ACCOUNT_CHANGED');
  expect((await api(ctx.app, c('gf_fin'), 'POST', path + '/reconfirm', {})).body.error.code).toBe('GF_REAUTH_REQUIRED');
  expect((await api(ctx.app, c('gf_clerk'), 'GET', path)).body.authorization).toMatchObject({ revision: 3, availableCents: 0, pendingCents: 10000 });
  const reauth = await api(ctx.app, c('gf_clerk'), 'POST', path + '/reauthorize', { clientKey: randomUUID(), reason: '按最新资料复核' });
  expect(reauth.status, JSON.stringify(reauth.body)).toBe(200);
  const pending = await doc(id);
  expect(pending.payload.reauth).toMatchObject({ supplierVersion: 3, revision: 4, status: 'pending' });
  expect(labels(pending)).toEqual(['部门负责人', '财总', 'CFO']);
  expect((await api(ctx.app, c('gf_cash'), 'POST', path + '/pay', execution)).body.error.code).toBe('GF_NOT_APPROVED');
  await approveSerial(id);
  expect((await doc(id)).payload.authorizationRevision).toBe(4);
  const out = await api(ctx.app, c('gf_cash'), 'POST', path + '/pay', execution);
  expect(out.status, JSON.stringify(out.body)).toBe(200);
  expect(out.body.authorization).toMatchObject({ revision: 4, paidCents: 10000, pendingCents: 0, availableCents: 0 });
  expect(out.body.history.map((h: { action: string }) => h.action)).toEqual(['oa', 'reserve', 'invalidate', 'invalidate', 'invalidate', 'reauthorize', 'grant', 'pay']);
  expect((await pay(input)).body.error.code).toBe('GF_AUTH_STALE');
});
