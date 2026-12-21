// #940 B 14、24、38。合成授权走实际审批、付款和补证接口，后补合同始终跟随原授权。
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dateIn, todayIn } from '../src/server/lib/dates';
import { openContractDue, runContractReminders } from '../src/server/modules/govflow/contract-tasks';
import { loadDoc } from '../src/server/modules/govflow/engine';
import { zonedTime } from '../src/shared/business-date';
import { CONTRACT_REQUIRED_CENTS } from '../src/shared/govflow-payment';
import { withCreditCheck } from '../src/shared/govflow-supply';
import { shiftDate } from '../src/shared/labels';
import { authPath, consent, draftFields, emergencyDraft, numberA, payeeName, verifyFields, wechatAuthority } from './govflow-emergency-helpers';
import { act, mapRole, okShot, setupPeople, type People } from './govflow-helpers';
import { sign } from './govflow-payment-fixtures';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext, p: People;
beforeAll(async () => {
  ctx = await setup();
  p = await setupPeople(ctx);
});
afterAll(async () => ctx.close());

const controls = '/api/gf/payment-controls';
const cookie = (who: string) => p.cookies['gf_' + who]!;
const post = (url: string, body: Record<string, unknown>, who = 'clerk') => api(ctx.app, cookie(who), 'POST', url, { clientKey: randomUUID(), ...body });
const op = (op: string, id: number, who = 'fin', extra: Record<string, unknown> = {}) => post(controls, { op, id, reason: '核对原授权、合同和资金流水', ...extra }, who);
const list = async (who: string) => {
  const r = await api(ctx.app, cookie(who), 'GET', controls);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.tasks;
};
const tasks = (id: number) => ctx.sql`SELECT * FROM gf_contract_tasks WHERE authorization_id=${id}`;
async function task(id: number) {
  const rows = await tasks(id);
  expect(rows).toHaveLength(1);
  return rows[0]!;
}
const due = async (id: number) => openContractDue(ctx.sql, await loadDoc(ctx.sql, id));
async function approve(id: number, who: string, level: number) {
  const r = await act(ctx, cookie(who), id, level);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}
async function pending(extra: Record<string, unknown> = {}) {
  const doc = await emergencyDraft(ctx, p, numberA, extra);
  expect((await post(authPath, { channel: 'oa', bizNo: doc.bizNo })).status).toBe(200);
  await approve(doc.id, 'head', 1);
  await approve(doc.id, 'chief', 2);
  expect(await tasks(doc.id)).toHaveLength(0);
  return doc;
}
async function registerWechat(bizNo: string, day: string) {
  // 末签在门店零点后一分钟，前两签在前一天。核验发生在另一天。
  const at = zonedTime(day, 0, 1, ctx.config.timezone).getTime();
  const confirmations = consent(p).map((s, i) => ({ ...s, at: new Date(at - (2 - i) * 120000).toISOString() }));
  const r = await post(authPath, { channel: 'wechat', bizNo, confirmations });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}
const apply = (authorizationNo: string, extra: Record<string, unknown> = {}) =>
  post('/api/gf/payments', {
    authorizationNo,
    title: '合成付款',
    departmentId: p.deptId,
    category: 'service',
    payeeName,
    payeeAccount: numberA,
    invoice: 'received',
    amountCents: 30000,
    ...extra,
  });
async function payment(bizNo: string) {
  const r = await apply(bizNo, { invoice: 'later' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const id = Number(r.body.docId);
  await approve(id, 'cash', 1);
  return id;
}

it('14、24 OA 末签只建一笔。微信补证不更换日期，旧双人特批与新授权共享取号且相互独立', async () => {
  const { id, bizNo } = await pending();
  const before = await ctx.sql`SELECT id FROM gf_specials ORDER BY id`;
  const action = { clientKey: randomUUID(), action: 'approve', level: 3, comment: '' };
  const approveOnce = () => post('/api/gf/docs/' + id + '/act', action, 'cfo');
  expect((await Promise.all([approveOnce(), approveOnce()])).map((r) => r.status)).toEqual([200, 200]);
  const [last] = await ctx.sql`SELECT a.created_at FROM gf_flow_actions a JOIN gf_flows f ON f.id=a.flow_id WHERE f.doc_id=${id} AND a.level=3`;
  const t = await task(id);
  expect(t).toMatchObject({ authorizationId: id, legacyId: null, required: true, approvedOn: dateIn(last!.createdAt, ctx.config.timezone), ownerId: p.ids.gf_clerk });
  expect(t.specialId).toBeGreaterThan(0);
  expect(await list('chief')).toContainEqual(expect.objectContaining({ specialId: t.specialId, specialNo: bizNo, amountCents: 2_000_000 }));
  await registerWechat(bizNo, shiftDate(t.approvedOn, -3));
  expect((await post(authPath, verifyFields(bizNo), 'cash')).status).toBe(200);
  expect(await task(id)).toEqual(t);
  expect(await ctx.sql`SELECT id FROM gf_specials ORDER BY id`).toEqual(before);
  expect(await ctx.sql`SELECT id FROM gf_payment_events WHERE doc_id=${id} AND kind='evidence'`).toHaveLength(0);
  const legacy = await post('/api/gf/specials', {
    title: '合成非付款特批',
    amountCents: 1000,
    reason: '合成紧急事项',
    confirmerIds: [p.ids.gf_cfo, p.ids.gf_ceo],
    confirmedAt: new Date().toISOString(),
    okScreenshot: okShot(randomUUID()),
  });
  expect(legacy.status, JSON.stringify(legacy.body)).toBe(200);
  const old = Number(legacy.body.id);
  expect(old).toBeGreaterThan(t.specialId);
  expect(await ctx.sql`SELECT special_id,authorization_id FROM gf_contract_tasks WHERE legacy_id=${old}`).toMatchObject([{ specialId: old, authorizationId: null }]);
  await expect(ctx.sql`UPDATE gf_contract_tasks SET authorization_id=NULL WHERE special_id=${t.specialId}`).rejects.toMatchObject({ code: '23514' });
  await expect(ctx.sql`UPDATE gf_contract_tasks SET authorization_id=${id} WHERE special_id=${old}`).rejects.toMatchObject({ code: '23514' });
  await expect(ctx.sql`INSERT INTO gf_contract_tasks(authorization_id,entity_id,department_id,owner_id,approved_on,remind_on,due_on,required)
     SELECT authorization_id,entity_id,department_id,owner_id,approved_on,remind_on,due_on,required FROM gf_contract_tasks WHERE special_id=${t.specialId}`).rejects.toMatchObject({ code: '23505' });
});

it.each([
  ['service', CONTRACT_REQUIRED_CENTS - 1, false, false],
  ['purchase', CONTRACT_REQUIRED_CENTS, false, true],
  ['purchase', 100, true, true],
  ['service', 100, true, true],
  ['engineering', 100, false, true],
  ['rent', 100, false, true],
  ['utility', 100, true, false],
] as const)('24 整项门槛 %s %i 分，预付 %s，需补合同 %s', async (category, amountCents, prepay, required) => {
  const { id } = await pending({ category, amountCents, prepay });
  await approve(id, 'cfo', 3);
  expect(await tasks(id)).toHaveLength(required ? 1 : 0);
  expect(!!(await due(id))).toBe(required);
});

it('14、24 微信按实际第三签日期计算调休，核验并发、跨渠道查回和分笔申请均不重复触发', async () => {
  const { id, bizNo } = await emergencyDraft(ctx, p);
  const day = shiftDate(todayIn(ctx.config.timezone), -2);
  for (let n = 1; n <= 6; n++)
    await ctx.sql`INSERT INTO oa_holidays(day,kind,name) VALUES(${shiftDate(day, n)},${n === 1 ? 'holiday' : 'workday'},'合成日历') ON CONFLICT(day) DO UPDATE SET kind=excluded.kind`;
  await registerWechat(bizNo, day);
  expect(await tasks(id)).toHaveLength(0);
  const verify = () => post(authPath, verifyFields(bizNo), 'cash');
  expect((await Promise.all([verify(), verify()])).map((r) => r.status)).toEqual([200, 200]);
  const t = await task(id);
  expect(t).toMatchObject({ approvedOn: day, remindOn: shiftDate(day, 5), dueOn: shiftDate(day, 6), resolvedAt: null });
  expect((await post(authPath, { channel: 'oa', bizNo })).status).toBe(200);
  const payments = await Promise.all([apply(bizNo), apply(bizNo)]);
  for (const r of payments) {
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await due(r.body.docId)).toBe(t.dueOn);
  }
  expect((await op('cancel', t.specialId)).body.error.code).toBe('GF_CONTRACT_ACTIVE');
  expect(await task(id)).toEqual(t);
  expect(await ctx.sql`SELECT id FROM gf_payment_events WHERE doc_id=${id} AND kind='verify'`).toHaveLength(1);
  expect(await ctx.sql`SELECT payout_id FROM gf_payout_tasks t JOIN gf_payouts p ON p.id=t.payout_id WHERE p.doc_id=ANY(${payments.map((r) => r.body.docId)}::bigint[])`).toHaveLength(0);
});

it('24 任务写失败时末签、核验事件同事务回滚，同号可以重提', async () => {
  const { id, bizNo } = await emergencyDraft(ctx, p);
  await registerWechat(bizNo, shiftDate(todayIn(ctx.config.timezone), -1));
  const request = { clientKey: randomUUID(), ...verifyFields(bizNo) };
  await ctx.sql`ALTER TABLE gf_contract_tasks ADD CONSTRAINT gf_test_no_authorization CHECK(authorization_id IS NULL) NOT VALID`;
  try {
    const failed = await post(authPath, request, 'cash');
    expect(failed.body.error.code).toBe('CONSTRAINT');
    expect(await tasks(id)).toHaveLength(0);
    expect(await ctx.sql`SELECT status FROM gf_flows WHERE doc_id=${id}`).toMatchObject([{ status: 'pending' }]);
    expect(await ctx.sql`SELECT id FROM gf_payment_events WHERE client_key=${request.clientKey}`).toHaveLength(0);
    expect(await ctx.sql`SELECT a.id FROM gf_flow_actions a JOIN gf_flows f ON f.id=a.flow_id WHERE f.doc_id=${id}`).toHaveLength(0);
  } finally {
    await ctx.sql`ALTER TABLE gf_contract_tasks DROP CONSTRAINT gf_test_no_authorization`;
  }
  expect((await post(authPath, request, 'cash')).status).toBe(200);
  expect(await tasks(id)).toHaveLength(1);
});

it('24 申请与撤销同锁，只有一个生效。已撤销授权不能再分付', async () => {
  const { id, bizNo } = await wechatAuthority(ctx, p);
  const t = await task(id);
  const [application, cancel] = await Promise.all([apply(bizNo), op('cancel', t.specialId)]);
  expect([application.status, cancel.status].sort()).toEqual([200, 409]);
  if (application.status === 200) {
    expect(cancel.body.error.code).toBe('GF_CONTRACT_ACTIVE');
    const path = '/api/gf/docs/' + application.body.docId;
    const { body } = await api(ctx.app, cookie('clerk'), 'GET', path);
    expect((await post(path + '/withdraw', { version: body.version })).status).toBe(200);
    expect((await op('cancel', t.specialId)).status).toBe(200);
  } else expect(application.body.error.code).toBe('GF_SPECIAL_CANCELLED');
  expect((await task(id)).cancelled).toBe(true);
  expect((await apply(bizNo)).body.error.code).toBe('GF_SPECIAL_CANCELLED');
  expect(await due(id)).toBeNull();
  const view = await api(ctx.app, cookie('clerk'), 'GET', authPath);
  expect(view.body).toContainEqual(expect.objectContaining({ id, approved: false, availableCents: 0, canVerify: false }));
});

it('38 催办前已锁责任部门，待签和换户不能绕过。原授权仍可分付、补证，撤销未付款后需 CFO 解锁', async () => {
  const waiting = await pending();
  const draft = await emergencyDraft(ctx, p);
  const old = await wechatAuthority(ctx, p);
  const oldTask = await task(old.id);
  // 另一笔换户先提交两签，等待 CFO 时才出现部门锁。
  const changing = await wechatAuthority(ctx, p);
  const changeId = await payment(changing.bizNo);
  const change = await post('/api/gf/payments/' + changeId + '/reauthorize', { reason: '合成换户在审', payeeAccount: '6222555511112222' });
  expect(change.status, JSON.stringify(change.body)).toBe(200);
  await approve(changeId, 'head', 1);
  await approve(changeId, 'chief', 2);
  const late = await emergencyDraft(ctx, p);
  const zone = ctx.config.timezone;
  await registerWechat(late.bizNo, shiftDate(todayIn(zone), -20));
  expect((await post(authPath, verifyFields(late.bizNo), 'cash')).status).toBe(200);
  const t = await task(late.id);
  expect(t.lockedAt).toBeNull();
  const blocked = 'GF_CONTRACT_DEPT_LOCK';
  expect((await post(authPath + '/draft', draftFields(p))).body.error.code).toBe(blocked);
  expect((await post(authPath, { channel: 'oa', bizNo: draft.bizNo })).body.error.code).toBe(blocked);
  expect((await act(ctx, cookie('cfo'), waiting.id, 3)).body.error.code).toBe(blocked);
  expect((await act(ctx, cookie('cfo'), changeId, 3)).body.error.code).toBe(blocked);
  expect(await ctx.sql`SELECT id FROM gf_payment_events WHERE doc_id=${changeId} AND kind='grant'`).toHaveLength(0);
  expect(await tasks(waiting.id)).toHaveLength(0);
  expect((await post(authPath + '/draft', { ...draftFields(p), departmentId: p.dept2Id })).status).toBe(200);
  const run = () => runContractReminders(ctx.sql, zone, new Date());
  await Promise.all([run(), run()]);
  const notified = await ctx.sql`SELECT staff_id FROM oa_notifications WHERE ref_type='gf_contract_lock' AND ref_id=${t.specialId}`;
  expect(notified.map((r) => r.staffId).sort()).toEqual([p.ids.gf_clerk, p.ids.gf_head, p.ids.gf_chief, p.ids.gf_cfo].sort());
  const pid = await payment(old.bizNo);
  const url = '/api/gf/payments/' + pid;
  const reauth = await post(url + '/reauthorize', { reason: '合成换户', payeeAccount: '6222666655554444' });
  expect(reauth.body.error.code).toBe(blocked);
  expect(await ctx.sql`SELECT revision FROM gf_payment_authorities WHERE doc_id=${old.id}`).toMatchObject([{ revision: 1 }]);
  const paid = await post(url + '/pay', { amountCents: 30000, bankRef: randomUUID(), accountConfirm: numberA, nameConfirm: payeeName, consentChecked: true }, 'cash');
  expect(paid.status, JSON.stringify(paid.body)).toBe(200);
  const evidence = url + '/payouts/' + paid.body.payouts[0].id + '/evidence';
  expect((await post(evidence, { screenshot: okShot(randomUUID()), note: '核对原签认并完成补证' })).status).toBe(200);
  const invoice = await post(url + '/invoice', { invoiceNo: randomUUID() });
  expect(invoice.status, JSON.stringify(invoice.body)).toBe(200);
  expect(invoice.body.invoice).toBe('received');
  expect(await due(pid)).toBe(oldTask.dueOn);
  expect(await task(old.id)).toEqual(oldTask);
  expect((await op('cancel', oldTask.specialId)).body.error.code).toBe('GF_CONTRACT_ACTIVE');
  expect((await op('unlock', t.specialId, 'cfo')).body.error.code).toBe('GF_CONTRACT_LOCK');
  expect((await op('cancel', t.specialId)).status).toBe(200);
  expect((await post(authPath + '/draft', draftFields(p))).body.error.code).toBe(blocked);
  expect((await op('unlock', t.specialId, 'chief')).status).toBe(403);
  expect((await op('unlock', t.specialId, 'cfo')).status).toBe(200);
  expect((await apply(late.bizNo)).body.error.code).toBe('GF_SPECIAL_CANCELLED');
  await approve(waiting.id, 'cfo', 3);
  await approve(changeId, 'cfo', 3);
  expect(await tasks(changing.id)).toHaveLength(1);
  expect(await tasks(waiting.id)).toHaveLength(1);
});

async function supplier(num: number) {
  const credit = withCreditCheck('91440300MA5Q' + String(num).padStart(5, '0'));
  const [s] = await ctx.sql<{ id: number }[]>`INSERT INTO gf_suppliers (supplier_no,name,credit_code,bank_name,bank_account,account_name,status,created_by)
    VALUES (${'TEST' + num},${payeeName},${credit},'合成银行',${numberA},${payeeName},'active',${ctx.ownerId}) RETURNING id`;
  return s!.id;
}
async function agreement(supplierId: number, counterparty = payeeName) {
  const r = await post('/api/gf/contracts', {
    type: 'service',
    title: '合成维修合同',
    counterparty,
    supplierId,
    departmentId: p.deptId,
    performerId: p.ids.gf_perf,
    substance: { laborResult: true },
    totalExTaxCents: 100000,
    taxInclusiveCents: 100000,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const id = Number(r.body.docId);
  for (const [who, level] of [
    ['head', 1],
    ['perf', 2],
    ['fin', 3],
    ['legal', 3],
    ['chief', 4],
  ] as const)
    await approve(id, who, level);
  return id;
}

it('24 金额未达门槛但原授权关联了合同，只可核实原件。旧双人特批关联原合同时保留无收款账号的例外', async () => {
  const supplierId = await supplier(3);
  const first = await agreement(supplierId);
  const second = await agreement(supplierId);
  const { id } = await pending({ supplierId, contractDocId: first, amountCents: 100000 });
  await approve(id, 'cfo', 3);
  const t = await task(id);
  const legacy = await post('/api/gf/specials', {
    docId: second,
    title: '合成合同关联特批',
    amountCents: 100000,
    reason: '合成紧急合同',
    confirmerIds: [p.ids.gf_cfo, p.ids.gf_ceo],
    confirmedAt: new Date().toISOString(),
    okScreenshot: okShot(randomUUID()),
  });
  expect(legacy.status, JSON.stringify(legacy.body)).toBe(200);
  await sign(ctx, p, first);
  await sign(ctx, p, second);
  expect((await op('attach', t.specialId, 'fin', { contractId: second })).body.error.code).toBe('GF_CONTRACT_PROOF');
  expect((await op('attach', t.specialId, 'fin', { contractId: first })).status).toBe(200);
  expect((await op('attach', legacy.body.id, 'fin', { contractId: second })).status).toBe(200);
  expect(await due(id)).toBeNull();
  expect(await due(second)).toBeNull();
});

it('24、38 财务与 CFO 按主体、责任部门独立复核。签约相对方、原供应商编号和有效状态都须匹配', async () => {
  const sid = await supplier(1);
  const contract = await agreement(sid);
  const wrongParty = await agreement(sid, '另一合成相对方');
  const wrongId = await agreement(await supplier(2));
  await sign(ctx, p, wrongParty);
  await sign(ctx, p, wrongId);
  const [other] = await ctx.sql<{ id: number }[]>`INSERT INTO legal_entities(name) VALUES('合成异地经营主体') RETURNING id`;
  for (const role of ['finance_reviewer', 'cfo']) {
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/gf/roles', { role, staffId: p.ids.gf_clerk2, entityId: other!.id, scopeDepartmentId: p.deptId });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
  const { id, bizNo } = await emergencyDraft(ctx, p, numberA, { supplierId: sid, prepay: true, amountCents: 100000 });
  await registerWechat(bizNo, shiftDate(todayIn(ctx.config.timezone), -20));
  expect((await post(authPath, { ...verifyFields(bizNo), amountCents: 100000 }, 'cash')).status).toBe(200);
  const t = await task(id);
  const attach = (contractId: number, who = 'fin') => op('attach', t.specialId, who, { contractId });
  expect(await list('clerk2')).not.toContainEqual(expect.objectContaining({ specialId: t.specialId }));
  expect((await attach(contract, 'clerk2')).status).toBe(403);
  expect((await attach(contract)).body.error.code).toBe('GF_CONTRACT_UNSIGNED');
  expect((await attach(wrongParty)).body.error.code).toBe('GF_CONTRACT_PROOF');
  expect((await attach(wrongId)).body.error.code).toBe('GF_CONTRACT_PROOF');
  await sign(ctx, p, contract);
  expect((await attach(contract)).status).toBe(200);
  expect(await task(id)).toMatchObject({ contractDocId: contract, resolvedBy: p.ids.gf_fin, unlockedAt: null });
  expect((await op('unlock', t.specialId, 'clerk2')).status).toBe(403);
  await mapRole(ctx, 'cfo', p.ids.gf_fin!);
  expect((await op('unlock', t.specialId, 'fin')).body.error.code).toBe('GF_CONTRACT_LOCK');
  expect((await post(authPath + '/draft', draftFields(p))).body.error.code).toBe('GF_CONTRACT_DEPT_LOCK');
  await ctx.sql`UPDATE gf_suppliers SET status='disabled' WHERE id=${sid}`;
  expect((await op('unlock', t.specialId, 'cfo')).body.error.code).toBe('GF_CONTRACT_PROOF');
  await ctx.sql`UPDATE gf_suppliers SET status='active' WHERE id=${sid}`;
  expect((await op('unlock', t.specialId, 'cfo')).status).toBe(200);
  expect((await task(id)).unlockedBy).toBe(p.ids.gf_cfo);
  expect(await due(id)).toBeNull();
  expect((await post(authPath + '/draft', draftFields(p))).status).toBe(200);
});
