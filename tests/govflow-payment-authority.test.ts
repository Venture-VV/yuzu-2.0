import { paymentFixture } from './govflow-payout-fixture';
// 14、15、40 / X03、X04。仅合成数据，按门店自然日。
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { api, setup, type TestContext } from './helpers';
import { act, okShot, setupPeople, type People } from './govflow-helpers';
import { authPath, consent, emergencyDraft, numberA, verifyFields, wechatAuthority } from './govflow-emergency-helpers';
import { dateIn } from '../src/server/lib/dates';
import { addWorkdays } from '../src/shared/govflow';

let ctx: TestContext;
let p: People;
beforeAll(async () => {
  ctx = await setup();
  p = await setupPeople(ctx);
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});
const { c, post, read, document, wx, apply, url, payout, payment } = paymentFixture(
  () => ctx,
  () => p,
);
async function approve(id: number) {
  for (const [i, name] of ['gf_head', 'gf_chief', 'gf_cfo'].entries()) {
    const r = await act(ctx, c(name), id, i + 1);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
}
it('14 先核真实事项、原岗位、本人回避与确认时间。登记本身不能放款，出纳独立核对', async () => {
  const { bizNo, id } = await emergencyDraft(ctx, p);
  expect((await post(authPath, wx('伪造业务号'))).status).toBe(404);
  expect((await post(authPath, wx(bizNo), 'gf_clerk2')).status).toBe(403);
  expect((await post(authPath, { ...wx(bizNo), confirmations: consent(p).slice(1) })).status).toBe(400);
  for (const [index, change, code] of [
    [1, { staffId: p.ids.gf_head }, 'GF_SPECIAL_SELF'],
    [1, { staffId: p.ids.gf_clerk }, 'GF_SPECIAL_SELF'],
    [1, { staffId: p.ids.gf_fin }, 'GF_SPECIAL_CONFIRMERS'],
    [1, { at: consent(p)[0]!.at.replace(/^\d{4}/, '2000') }, 'GF_SPECIAL_TIME'],
    [2, { at: new Date(Date.now() + 60000).toISOString() }, 'GF_SPECIAL_TIME'],
  ] as const) {
    const data = wx(bizNo);
    Object.assign(data.confirmations[index]!, change);
    expect((await post(authPath, data)).body.error.code).toBe(code);
  }
  expect((await document(id)).status).toBe('draft');
  const first = { ...wx(bizNo), clientKey: randomUUID() };
  expect((await post(authPath, first)).status).toBe(200);
  expect((await post(authPath, { ...first, confirmations: first.confirmations.slice().reverse() })).status).toBe(409);
  expect((await apply(bizNo)).body.error.code).toBe('GF_NOT_APPROVED');
  expect((await post(authPath, verifyFields(bizNo), 'gf_chief')).status).toBe(403);
  expect((await post(authPath, verifyFields(bizNo, '622288889999'), 'gf_cash')).body.error.code).toBe('GF_ACCOUNT_MISMATCH');
  expect((await read(authPath, 'gf_cash')).find((a: { id: number }) => a.id === id).canVerify).toBe(true);
  expect((await post(authPath, verifyFields(bizNo), 'gf_cash')).status).toBe(200);
  expect((await post(authPath, { channel: 'oa', bizNo })).status).toBe(200);
  expect((await post(authPath, first)).status).toBe(200);
  expect((await document(id)).actions).toHaveLength(3);
  expect(await ctx.sql`SELECT staff_id FROM oa_notifications WHERE ref_type='gf_wx_signed' AND staff_id=ANY(${consent(p).map((x) => x.staffId)}::bigint[])`).toHaveLength(3);
  expect((await api(ctx.app, c('gf_cash'), 'GET', `/api/gf/docs/${id}`)).status).toBe(200);
  expect((await api(ctx.app, c('gf_clerk2'), 'GET', `/api/gf/docs/${id}`)).status).toBe(403);
  expect((await read(authPath)).find((a: { id: number }) => a.id === id)).toMatchObject({ verified: true, approved: true, availableCents: 2000000 });
  expect(JSON.stringify(await document(id))).not.toContain(numberA);
  expect((await apply(bizNo, 30000, { title: '用途变了' })).body.error.code).toBe('GF_AUTH_STALE');
  expect((await apply(bizNo, 30000, { prepay: true })).body.error.code).toBe('GF_AUTH_STALE');
  expect((await apply(bizNo, 30000, { paymentNode: '改变付款节点' })).body.error.code).toBe('GF_AUTH_STALE');
  expect((await apply(bizNo, 30000, { departmentId: p.dept2Id })).status).toBe(409);
  expect((await apply(bizNo, 30000, { payeeName: '其他户名' })).status).toBe(409);
});
it('40 OA 先行，微信只补证。并发申请、同号换内容和分付不会增加在途或实付', async () => {
  const { bizNo, id } = await emergencyDraft(ctx, p);
  expect((await post(authPath, { channel: 'oa', bizNo })).status).toBe(200);
  await approve(id);
  const original = await document(id);
  const wechat = wx(bizNo);
  expect((await post(authPath, wechat)).status).toBe(200);
  expect((await apply(bizNo)).status).toBe(409);
  expect((await post(authPath, verifyFields(bizNo), 'gf_cash')).status).toBe(200);
  expect((await document(id)).actions).toEqual(original.actions);
  const competing = await Promise.all([apply(bizNo, 1_200_000), apply(bizNo, 1_200_000)]);
  expect(competing.map((r) => r.status).sort()).toEqual([200, 409]);
  const first = competing.find((r) => r.status === 200)!.body.docId;
  expect((await act(ctx, c('gf_cash'), first, 1)).status).toBe(200);
  const key = randomUUID();
  const second = await Promise.all([apply(bizNo, 800000, { clientKey: key }), apply(bizNo, 800000, { clientKey: key })]);
  expect(second.map((r) => r.status)).toEqual([200, 200]);
  expect(second[0]!.body.docId).toBe(second[1]!.body.docId);
  const op = { clientKey: randomUUID(), bankRef: randomUUID() };
  const race = await Promise.all([payout(first, 600001, op), payout(first, 600002, op)]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  const paid = race.find((r) => r.status === 200)!.body.paidCents;
  expect((await payout(first, paid, op)).status).toBe(200);
  expect((await payout(first, paid, { ...op, accountConfirm: '622277779999' })).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  expect((await payout(first, 600000)).body.error.code).toBe('GF_OVERPAY');
  const v = await read(url(first));
  expect(v.authorization).toMatchObject({ paidCents: paid, pendingCents: 2_000_000 - paid, availableCents: 0 });
  expect(v.payouts).toHaveLength(1);
  const d = await document(second[0]!.body.docId);
  expect((await api(ctx.app, c('gf_clerk'), 'POST', `/api/gf/docs/${d.id}/withdraw`, { version: d.version })).status).toBe(200);
  expect((await read(url(first))).authorization.availableCents).toBe(800000);
});
it('15 首笔实付后改户，所有兄弟申请与未用余额失效，旧回单保留，签齐仅能付本申请余款', async () => {
  const { bizNo } = await wechatAuthority(ctx, p);
  const first = await payment(bizNo),
    second = await payment(bizNo);
  const accountConfirm = '6222111122228888';
  expect((await payout(first, 10000)).status).toBe(200);
  const body = { clientKey: randomUUID(), reason: '银行换户', payeeAccount: accountConfirm };
  expect((await post(url(first) + '/reauthorize', body)).status).toBe(200);
  expect((await payout(second, 1)).body.error.code).toBe('GF_ACCOUNT_CHANGED');
  expect((await apply(bizNo, 1)).body.error.code).toBe('GF_AUTH_STALE');
  expect((await post(url(first) + '/reconfirm', {}, 'gf_fin')).status).toBe(409);
  expect((await payout(first, 1, { accountConfirm })).body.error.code).toBe('GF_NOT_APPROVED');
  await approve(first);
  expect((await post(url(first) + '/reauthorize', body)).status).toBe(200);
  expect((await payout(first, 20001, { accountConfirm })).body.error.code).toBe('GF_OVERPAY');
  const result = await payout(first, 20000, { accountConfirm });
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  expect(result.body.authorization).toMatchObject({ revision: 2, availableCents: 0, paidCents: 30000, pendingCents: 30000 });
  expect(result.body.payouts.map((r: { payeeAccount: string }) => r.payeeAccount.slice(-4))).toEqual(['9999', '8888']);
  expect((await payout(second, 1)).status).toBe(409);
  expect((await post(url(first) + '/payouts/' + result.body.payouts[0].id + '/return', { reason: '银行退汇' }, 'gf_cash')).status).toBe(200);
  const later = await read(url(first));
  expect(later.paidCents).toBe(30000);
  expect(later.payouts[0].returnNote).toBe('银行退汇');
  expect(later.history.map((r: { action: string }) => r.action)).toContain('invalidate');
});
it('40 原零采多项超限同时命中，微信先行或 OA 先行均只冻结一次，保留申请日', async () => {
  for (const first of ['wechat', 'oa']) {
    const supplierName = '合成供应商' + first;
    const amountCents = 6_000_000;
    const r = await post('/api/gf/petty', {
      departmentId: p.deptId,
      urgent: true,
      qty: 1,
      items: '合成物资',
      supplierName,
      amountCents,
      quoteNote: '三家报价',
      necessityNote: '缺货',
      splitNote: '未拆单',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = await document(r.body.docId);
    if (first === 'oa') await approve(d.id);
    const signs = wx(d.bizNo);
    expect((await post(authPath, signs)).status).toBe(200);
    const verify = { channel: 'verify', bizNo: d.bizNo, nameConfirm: supplierName, accountConfirm: null, amountCents, consentChecked: true };
    expect((await post(authPath, verify, 'gf_cash')).status).toBe(200);
    expect((await post(authPath, verify, 'gf_cash')).status).toBe(200);
    expect((await post(authPath, signs)).status).toBe(200);
    const row = (await read(authPath)).find((x: { id: number }) => x.id === d.id);
    expect(row.reasons).toEqual(expect.arrayContaining(['部门日限', '部门月限', '供应商日限']));
    expect((await document(d.id)).actions).toHaveLength(3);
    const [l] = await ctx.sql`SELECT sum(amount_cents) AS frozen,min(biz_date)::text AS day FROM gf_quota_ledger WHERE doc_id=${d.id} AND kind='freeze'`;
    expect(l).toMatchObject({ frozen: amountCents, day: d.payload.day });
    expect((await apply(d.bizNo, 1)).status).toBe(422);
  }
});
it('14 任务入库模拟失败时整笔回滚；原号可接续。已有支付历史拒绝回退结构', async () => {
  const { bizNo } = await wechatAuthority(ctx, p);
  const id = await payment(bizNo);
  const req = { clientKey: randomUUID(), bankRef: randomUUID() };
  await ctx.sql`CREATE FUNCTION gf_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '合成故障' USING ERRCODE = 'XX000'; END $$`;
  await ctx.sql`CREATE TRIGGER gf_test_fail BEFORE INSERT ON gf_payout_tasks FOR EACH ROW EXECUTE FUNCTION gf_test_fail()`;
  try {
    // 普通 RAISE 默认 P0001，会被 http-kit 按 IMMUTABLE 处理。这里明确模拟数据库内部错误。
    const failure = await payout(id, 100, req);
    expect(failure.status).toBe(500);
    expect(failure.body.error.code).toBe('INTERNAL');
    expect(await ctx.sql`SELECT id FROM gf_payouts WHERE doc_id=${id}`).toHaveLength(0);
    expect(await ctx.sql`SELECT id FROM gf_payment_events WHERE client_key=${req.clientKey}`).toHaveLength(0);
    expect((await document(id)).status).toBe('to_execute');
  } finally {
    await ctx.sql`DROP TRIGGER gf_test_fail ON gf_payout_tasks`;
    await ctx.sql`DROP FUNCTION gf_test_fail()`;
  }
  const ok = await payout(id, 100, req);
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  expect(ok.body.payouts[0].evidence.dueOn).toBe(addWorkdays(dateIn(ok.body.payouts[0].paidAt, ctx.config.timezone), 5));
  const rollback = readFileSync(new URL('../docs/rollback/1046_gf_payment_authority.down.sql', import.meta.url), 'utf8');
  await expect(
    ctx.sql.begin(async (tx) => {
      await tx.unsafe(rollback);
    }),
  ).rejects.toThrow('存在业务记录');
  expect((await read(url(id))).paidCents).toBe(100);
});

it('14、15 OA 单独顺签，同号更换户名也停用原授权，签齐才允许余款按新户名实付', async () => {
  const source = await emergencyDraft(ctx, p, numberA, { amountCents: 30000 });
  expect((await post(authPath, { bizNo: source.bizNo, channel: 'oa' })).status).toBe(200);
  await approve(source.id);
  const id = await payment(source.bizNo);
  const first = await payout(id, 100);
  expect(first.body.payouts[0].evidence).toBeNull();
  expect((await document(source.id)).status).toBe('executing');
  expect((await post(authPath, wx(source.bizNo))).body.error.code).toBe('GF_EXECUTED');
  const name = '合成抢修队新户名';
  const r = await post(url(id) + '/reauthorize', { accountName: name, payeeAccount: numberA, reason: '户名变更' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body.reauth).toMatchObject({ status: 'pending', accountName: name });
  await approve(id);
  expect((await payout(id, 29900)).body.error.code).toBe('GF_ACCOUNT_MISMATCH');
  const last = await payout(id, 29900, { nameConfirm: name });
  expect(last.body).toMatchObject({ paidCents: 30000, accountName: name, authorization: { pendingCents: 0, paidCents: 30000, availableCents: 0 } });
  expect((await document(source.id)).status).toBe('completed');
  expect((await read(url(id))).payouts).toHaveLength(2);
});
it('14 旧双人入口不能登记付款、挂紧急原单或形成付款依据，非付款特批仍可用', async () => {
  const source = await emergencyDraft(ctx, p);
  const data = { title: '合成特批', amountCents: 10000, reason: '合成原因', confirmedAt: new Date().toISOString(), okScreenshot: okShot(), confirmerIds: [p.ids.gf_head, p.ids.gf_chief] };
  expect((await post('/api/gf/specials', { ...data, payeeAccount: numberA })).body.error.code).toBe('GF_REAUTH_REQUIRED');
  expect((await post('/api/gf/specials', { ...data, docId: source.id })).body.error.code).toBe('GF_REAUTH_REQUIRED');
  const ordinary = await post('/api/gf/specials', data);
  expect(ordinary.status, JSON.stringify(ordinary.body)).toBe(200);
  expect(ordinary.body.id).toBeGreaterThan(0);
  expect((await apply(source.bizNo, 10, { specialId: ordinary.body.id })).body.error.code).toBe('GF_REAUTH_REQUIRED');
  expect((await document(source.id)).status).toBe('draft');
});

it('14 付款申请已批后补记微信，实付日不得回填到出纳微信核验之前', async () => {
  const source = await emergencyDraft(ctx, p);
  expect((await post(authPath, { bizNo: source.bizNo, channel: 'oa' })).status).toBe(200);
  let id: number;
  const old = new Date(Date.now() - 3600000);
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(old);
    await approve(source.id);
    id = await payment(source.bizNo);
  } finally {
    vi.useRealTimers();
  }
  expect((await post(authPath, wx(source.bizNo))).status).toBe(200);
  expect((await payout(id, 100)).status).toBe(409);
  expect((await post(authPath, verifyFields(source.bizNo), 'gf_cash')).status).toBe(200);
  expect((await payout(id, 100, { paidAt: new Date(old.getTime() + 60000).toISOString() })).body.error.code).toBe('GF_PAY_TIME');
  const paid = await payout(id, 100);
  expect(paid.status, JSON.stringify(paid.body)).toBe(200);
  expect(paid.body.payouts).toHaveLength(1);
  expect(paid.body.payouts[0].evidence.closedAt).toBeNull();
});
