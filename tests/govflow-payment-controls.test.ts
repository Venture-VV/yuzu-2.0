// #940 B 13、21、24、38。只用独立合成库，校验真实接口、审批链、在途、重放和回滚。
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { dateIn, todayIn } from '../src/server/lib/dates';
import { runContractReminders } from '../src/server/modules/govflow/contract-tasks';
import { contractPlan } from '../src/server/modules/payments/plan';
import { createStaff } from '../src/server/modules/staff';
import { withCreditCheck } from '../src/shared/govflow-supply';
import { shiftDate } from '../src/shared/labels';
import { zonedTime } from '../src/shared/business-date';
import { authPath, consent, draftFields, emergencyDraft, verifyFields } from './govflow-emergency-helpers';
import { act, okShot, setupPeople, type People } from './govflow-helpers';
import { acceptance, link, sign, signedErpContract } from './govflow-payment-fixtures';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext, p: People, today: string;
const c = (name: string) => p.cookies['gf_' + name]!;
const controls = '/api/gf/payment-controls';
const post = (user: string, url: string, body: Record<string, unknown>) => api(ctx.app, c(user), 'POST', url, body);
const get = (user: string, url = controls) => api(ctx.app, c(user), 'GET', url);
const account = '6222123412345678';
let seq = 0;
const pay = (id: number, amountCents: number, extra: Record<string, unknown> = {}) =>
  post('clerk', '/api/gf/payments', {
    clientKey: randomUUID(),
    title: '合成维保款',
    departmentId: p.deptId,
    contractDocId: id,
    paymentNode: 'acceptance',
    category: 'service',
    amountCents,
    invoice: 'received',
    acceptanceBasis: '仅备注，不作验收凭证',
    ...extra,
  });
const payout = (id: number, amountCents: number, extra: Record<string, unknown> = {}) =>
  post('cash', '/api/gf/payments/' + id + '/pay', {
    clientKey: randomUUID(),
    bankRef: randomUUID(),
    accountConfirm: account,
    amountCents,
    ...extra,
  });
const op = (role: string, kind: string, id: number, extra: Record<string, unknown> = {}) =>
  post(role, controls, {
    op: kind,
    id,
    reason: '核实原合同、主体和银行在途',
    clientKey: randomUUID(),
    ...extra,
  });
async function approved(id: number) {
  for (const [i, user] of ['head', 'fin', 'cash'].entries()) {
    const r = await act(ctx, c(user), id, i + 1);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
}

async function agreement(signNow = true) {
  const name = '合成服务商' + ++seq;
  const credit = withCreditCheck('91440300MA5Q' + String(seq).padStart(5, '0'));
  const [s] = await ctx.sql<{ id: number }[]>`INSERT INTO gf_suppliers (supplier_no,name,credit_code,bank_name,bank_account,account_name,status,created_by)
    VALUES (${'YS' + seq},${name},${credit},'合成银行',${account},${name},'active',${ctx.ownerId}) RETURNING id`;
  const r = await post('clerk', '/api/gf/contracts', {
    clientKey: randomUUID(),
    type: 'service',
    title: '合成服务合同',
    counterparty: name,
    supplierId: s!.id,
    departmentId: p.deptId,
    performerId: p.ids.gf_perf,
    substance: { laborResult: true },
    totalExTaxCents: 100000,
    taxInclusiveCents: 100000,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const id = Number(r.body.docId);
  for (const [user, level] of [
    ['head', 1],
    ['perf', 2],
    ['fin', 3],
    ['legal', 3],
    ['chief', 4],
  ] as const) {
    const a = await act(ctx, c(user), id, level);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
  }
  if (signNow) await sign(ctx, p, id);
  return { id, name, credit, sid: s!.id };
}
const special = (user = 'clerk', extra: Record<string, unknown> = {}) =>
  post(user, '/api/gf/specials', {
    clientKey: randomUUID(),
    title: '合成紧急维修',
    amountCents: 100000,
    reason: '紧急事项',
    contractRequired: true,
    confirmerIds: [p.ids.gf_cfo, p.ids.gf_ceo],
    confirmedAt: new Date(Date.now() - 60000).toISOString(),
    payeeAccount: account,
    okScreenshot: okShot(randomUUID()),
    ...extra,
  });
const petty = (departmentId: number, urgent: boolean) =>
  post('clerk2', '/api/gf/petty', { departmentId, clientKey: randomUUID(), supplierName: '合成五金' + ++seq, items: '合成物资', qty: 1, amountCents: 100, urgent });
beforeAll(async () => {
  ctx = await setup();
  p = await setupPeople(ctx);
  today = todayIn(ctx.config.timezone);
});
afterAll(async () => ctx.close());

it('1056–1057 回执的操作对象必须存在，未知操作不能借编号跨类型挂账', async () => {
  const receipt = (operation: string) =>
    ctx.sql`INSERT INTO gf_payment_control_ops (client_key,actor_id,request_hash,operation,reference_no,reason)
      VALUES (${randomUUID()},${p.ids.gf_fin!},'synthetic',${operation},-1,'合成回执')`;
  for (const op of ['link', 'review', 'cancel', 'attach', 'unlock']) await expect(receipt(op)).rejects.toMatchObject({ code: '23503' });
  await expect(receipt('anything')).rejects.toMatchObject({ code: '23514' });
});

it('1048–1049 空表可回退，已有审批凭据拒绝删除，检查约束已全量验证', async () => {
  // 在合成库外层测试事务中回退，检查完强制回滚事务，保持迁移登记和表结构一致。
  const validate = await readFile(new URL('../docs/rollback/1049_gf_payment_controls_validate.down.sql', import.meta.url), 'utf8');
  const structure = (await readFile(new URL('../docs/rollback/1048_gf_payment_controls.down.sql', import.meta.url), 'utf8')).replace(/^(?:BEGIN|COMMIT);$/gm, '');
  const down = () =>
    ctx.sql.begin(async (tx) => {
      await tx.unsafe(validate);
      await tx.unsafe(structure);
      const [gone] = await tx`SELECT to_regclass('gf_payment_contracts') IS NULL AND to_regclass('gf_contract_tasks') IS NULL AS ok`;
      expect(gone!.ok).toBe(true);
      throw new Error('模拟回退验证结束');
    });
  await expect(down()).rejects.toThrow('模拟回退验证结束');
  const constraints =
    await ctx.sql`SELECT convalidated FROM pg_constraint WHERE conrelid IN ('gf_payment_contracts'::regclass,'gf_contract_tasks'::regclass,'gf_erp_account_events'::regclass,'gf_erp_account_reviews'::regclass,'gf_payment_control_ops'::regclass) AND contype IN ('c','f')`;
  expect(constraints.length).toBeGreaterThan(20);
  expect(constraints.every((x) => x.convalidated)).toBe(true);
  const { id, name } = await agreement();
  const erp = await signedErpContract(ctx, p, name, 100000);
  await link(ctx, p, id, erp);
  expect(await ctx.sql`SELECT contract_doc_id,request_id,task_id FROM gf_payment_control_ops WHERE operation='link' AND reference_no=${id}`).toEqual([
    { contractDocId: id, requestId: null, taskId: null },
  ]);
  await expect(down()).rejects.toThrow('存在付款控制历史');
  expect(await ctx.sql`SELECT doc_id FROM gf_payment_contracts WHERE contract_id=${erp}`).toMatchObject([{ docId: id }]);
});

it('13 合同签署后尚未到履约期，提前录入验收不能放行，预付款只放已签预付段', async () => {
  const { id, name } = await agreement();
  const erp = await signedErpContract(ctx, p, name, 100000, true, 2000, 0, 1);
  await link(ctx, p, id, erp);
  expect((await pay(id, 1)).body.error.code).toBe('GF_ACCEPTANCE_REQUIRED');
  const early = await api(ctx.app, ctx.owner, 'POST', '/api/erp/payments/requests', {
    clientKey: randomUUID(),
    source: { kind: 'contract', contractId: erp, stage: 'acceptance', amountCents: 1000 },
    expectedDate: today,
    purpose: '合成提前验收款',
  });
  expect(early.body.error?.code, JSON.stringify(early.body)).toBe('GF_ACCEPTANCE_REQUIRED');
  expect((await pay(id, 20000, { prepay: true, paymentNode: 'prepay', acceptanceBasis: '', invoice: 'not_required' })).status).toBe(200);
});

it('13 未签、虚构节点、空验收、未到期不得付款，独立财务关联可精确查回', async () => {
  const { id, name } = await agreement(false);
  const erp = await signedErpContract(ctx, p, name, 100000, false, 2000, 1000);
  expect((await pay(id, 1)).body.error.code).toBe('GF_CONTRACT_UNSIGNED');
  await sign(ctx, p, id);
  expect((await pay(id, 1)).body.error.code).toBe('GF_CONTRACT_LINK');
  expect((await op('clerk', 'link', id, { contractId: erp })).status).toBe(403);
  expect((await get('clerk2', controls + '/contracts/' + id)).status).toBe(403);
  const req = await link(ctx, p, id, erp);
  expect((await post('fin', controls, req)).body.replayed).toBe(true);
  expect((await post('fin', controls, { ...req, reason: '换了内容' })).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  expect((await pay(id, 1, { paymentNode: '已验收 100%' })).body.error.code).toBe('GF_PAYMENT_NODE');
  expect((await pay(id, 1)).body.error.code).toBe('GF_ACCEPTANCE_REQUIRED');
  expect((await pay(id, 1, { prepay: true })).body.error.code).toBe('GF_PAYMENT_NODE');
  const pre = await pay(id, 20000, { prepay: true, paymentNode: 'prepay', acceptanceBasis: '', invoice: 'not_required' });
  expect(pre.status, JSON.stringify(pre.body)).toBe(200);
  await acceptance(ctx, erp);
  expect((await pay(id, 1, { paymentNode: 'warranty' })).body.error.code).toBe('GF_OVERPAY');
  const view = await get('clerk', controls + '/contracts/' + id);
  expect(view.body.plan).toMatchObject({ inFlight: 20000, paid: 0, available: 80000 });
  expect(view.body.plan.stages.find((r: { stage: string }) => r.stage === 'acceptance').room).toBe(70000);
});

it('13 两端含在途、并发占额、分付排除自身，减额或验收失效回滚', async () => {
  const { id, name } = await agreement();
  const erp = await signedErpContract(ctx, p, name, 100000);
  await link(ctx, p, id, erp);
  const [r] = await ctx.sql<
    { id: number }[]
  >`INSERT INTO payment_requests(request_no,payee,contract_id,stage,pay_mode,amount_cents,expected_date,purpose,status,submitted_by,approved_at,client_key,request_hash,created_by)
  VALUES ('FS-TEST',${name},${erp},'acceptance','direct',30000,${today},'合成付款','approved',${ctx.ownerId},now(),${randomUUID()},'synthetic',${ctx.ownerId}) RETURNING id`;
  await ctx.sql`INSERT INTO contract_payouts(doc_no,payment_request_id,pay_date,amount_cents,method,evidence,client_key,request_hash,created_by)
  VALUES('HF-TEST',${r!.id},${today},15000,'bank_transfer','合成回单',${randomUUID()},'synthetic',${ctx.ownerId})`;
  // 两张 OA 申请合计未触及单端上限，只有纳入 ERP 实付与在途才会拦第二张。
  const pair = await Promise.all([pay(id, 45000), pay(id, 45000)]);
  expect(pair.map((v) => v.status).sort()).toEqual([200, 409]);
  expect(pair.find((v) => v.status === 409)!.body.error.code).toBe('GF_OVERPAY');
  const pid = pair.find((v) => v.status === 200)!.body.docId;
  await approved(pid);
  expect((await payout(pid, 10000)).body.paidCents).toBe(10000);
  expect(await contractPlan(ctx.sql, erp, today)).toMatchObject({ paidCents: 25000, requestedCents: 50000 });
  const more = await api(ctx.app, ctx.owner, 'POST', '/api/erp/payments/requests', {
    clientKey: randomUUID(),
    source: { kind: 'contract', contractId: erp, stage: 'acceptance', amountCents: 25001 },
    expectedDate: today,
    purpose: '重叠申请',
  });
  expect(more.body.error?.code, JSON.stringify(more.body)).toBe('REQUEST_OVER_PLAN');
  const missing = await post('clerk', '/api/gf/contracts/' + id + '/change', { clientKey: randomUUID(), fields: ['amount'], reason: '遗漏含税调整', totalExTaxCents: 50000 });
  expect(missing.body.error.code).toBe('GF_CONTRACT_AMOUNT');
  const changed = await post('clerk', '/api/gf/contracts/' + id + '/change', { clientKey: randomUUID(), fields: ['amount'], reason: '减少合同金额', totalExTaxCents: 50000, taxInclusiveCents: 50000 });
  expect(changed.body, JSON.stringify(changed.body)).toMatchObject({ kept: true });
  expect((await payout(pid, 1)).body.error.code).toBe('GF_OVERPAY');
  const erpAttempt = await api(ctx.app, ctx.owner, 'POST', '/api/erp/payments/requests/' + r!.id + '/payout', {
    clientKey: randomUUID(),
    payDate: today,
    amountCents: 1,
    method: 'bank_transfer',
    evidence: '合成凭证',
  });
  expect(erpAttempt.body.error?.code).toBe('GF_OVERPAY');
  expect(await ctx.sql`SELECT id FROM contract_payouts WHERE payment_request_id=${r!.id}`).toHaveLength(1);
  await acceptance(ctx, erp, 'fail');
  expect((await payout(pid, 1)).status).toBe(409);
  const [sum] = await ctx.sql`SELECT count(*) AS n,sum(amount_cents) AS paid FROM gf_payouts WHERE doc_id=${pid}`;
  expect(sum).toMatchObject({ n: 1, paid: 10000 });
});

it('21 部分已付时换户拦截剩余款项，开户行再次变化必须重启授权，保留原历史', async () => {
  const { id, name, sid } = await agreement();
  await link(ctx, p, id, await signedErpContract(ctx, p, name, 100000));
  const pid = (await pay(id, 100000)).body.docId;
  await approved(pid);
  expect((await payout(pid, 20000)).status).toBe(200);
  const next = '6222987654321111';
  async function change(changes: Record<string, string>, expected = 'GF_ACCOUNT_CHANGED') {
    const ch = await post('clerk', '/api/gf/suppliers/' + sid + '/change', { clientKey: randomUUID(), reason: '申请调整银行信息', changes });
    expect(ch.status, JSON.stringify(ch.body)).toBe(200);
    const blocked = await payout(pid, 100);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe(expected);
    expect((await act(ctx, c('sc'), ch.body.docId, 1)).status).toBe(200);
    expect((await act(ctx, c('chair'), ch.body.docId, 2)).status).toBe(200);
  }
  await change({ bankAccount: next });
  const [notice] = await ctx.sql`SELECT 1 FROM oa_notifications WHERE ref_type='gf_account_change' AND ref_id=${pid} AND staff_id=${p.ids.gf_fin!}`;
  expect(notice).toBeTruthy();
  const path = '/api/gf/payments/' + pid;
  const denied = await get('clerk2', path);
  expect(denied.status).toBe(403);
  // 整个响应只允许拒绝信息，不能附带账户、历史回单或操作权限。
  expect(denied.body).toEqual({ error: { code: 'FORBIDDEN', message: '无权查看这张付款申请' } });
  expect((await get('clerk', path)).body).toMatchObject({ canPay: false, canReauthorize: true, needsReconfirm: true, paidCents: 20000 });
  const start = await post('clerk', path + '/reauthorize', { clientKey: randomUUID(), reason: '重新取得授权' });
  expect(start.status, JSON.stringify(start.body)).toBe(200);
  await change({ bankName: '合成银行新支行' }, 'GF_NOT_APPROVED');
  expect((await act(ctx, c('head'), pid, 1)).status).toBe(200);
  expect((await act(ctx, c('chief'), pid, 2)).status).toBe(200);
  const stale = await act(ctx, c('cfo'), pid, 3);
  expect(stale.status).toBe(409);
  expect(stale.body.error?.code, JSON.stringify(stale.body)).toBe('GF_ACCOUNT_CHANGED');
  expect(await ctx.sql`SELECT payee_account,amount_cents FROM gf_payouts WHERE doc_id=${pid}`).toMatchObject([{ payeeAccount: account, amountCents: 20000 }]);
  const view = await get('clerk', path);
  expect(view.body).toMatchObject({ needsReconfirm: true, canPay: false, paidCents: 20000, reauth: { status: 'pending' } });
  expect(JSON.stringify(view.body)).not.toContain(account);
  expect(JSON.stringify(view.body)).not.toContain(next);
});

it('21 已关联的无供应商编号服务合同，ERP 直付在换户时暂停，按新版本重核后才能实付', async () => {
  const { id, sid, name } = await agreement();
  const erp = await signedErpContract(ctx, p, name, 100000);
  await link(ctx, p, id, erp);
  const [r] = await ctx.sql<
    { id: number }[]
  >`INSERT INTO payment_requests(request_no,payee,contract_id,stage,pay_mode,amount_cents,expected_date,purpose,status,submitted_by,approved_at,client_key,request_hash,created_by)
    VALUES ('FS-DIRECT',${name},${erp},'acceptance','direct',15000,${today},'合成付款','approved',${ctx.ownerId},now(),${randomUUID()},'synthetic',${ctx.ownerId}) RETURNING id`;
  const payErp = () =>
    api(ctx.app, ctx.owner, 'POST', '/api/erp/payments/requests/' + r!.id + '/payout', { clientKey: randomUUID(), payDate: today, amountCents: 15000, method: 'bank_transfer', evidence: '合成凭证' });
  const ch = await post('clerk', '/api/gf/suppliers/' + sid + '/change', { clientKey: randomUUID(), reason: '合成银行换户', changes: { bankAccount: '6222111198765555' } });
  expect(ch.status).toBe(200);
  expect((await payErp()).body.error?.code).toBe('GF_ACCOUNT_PENDING');
  await act(ctx, c('sc'), ch.body.docId, 1);
  expect((await act(ctx, c('chair'), ch.body.docId, 2)).status).toBe(200);
  expect((await payErp()).body.error?.code).toBe('GF_ACCOUNT_REVIEW');
  const [review] = (await get('fin')).body.reviews;
  expect(review).toMatchObject({ id: r!.id, no: 'FS-DIRECT', tail: '5555', blocked: '' });
  expect((await op('clerk', 'review', r!.id, { confirmedUnpaid: true, stamp: review.stamp })).status).toBe(403);
  expect((await op('fin', 'review', r!.id, { confirmedUnpaid: true, stamp: '旧版本' })).status).toBe(409);
  expect((await op('fin', 'review', r!.id, { confirmedUnpaid: true, stamp: review.stamp })).status).toBe(200);
  const paid = await payErp();
  expect(paid.status, JSON.stringify(paid.body)).toBe(201);
  expect(paid.body.request).toMatchObject({ status: 'paid', paidCents: 15000, payments: [{ kind: 'payout', amountCents: 15000 }] });
  expect(await ctx.sql`SELECT id FROM contract_payouts WHERE payment_request_id=${r!.id}`).toHaveLength(1);
});

// 服务预付款即使未达金额门槛也须后补合同。按门店时间，前两岗在午夜前签，CFO 在零点末签，今天由出纳核验。
async function contractAuthority(people: People, payeeName: string, supplierId: number | null = null) {
  const approvedOn = shiftDate(today, -7);
  const day = (n: number) => shiftDate(approvedOn, n);
  // 末签次日休息，之后连续五个工作日，昨天到期。
  for (let n = 1; n <= 6; n++) await ctx.sql`INSERT INTO oa_holidays(day,kind,name) VALUES(${day(n)},${n === 1 ? 'holiday' : 'workday'},'合成日历') ON CONFLICT(day) DO UPDATE SET kind=excluded.kind`;
  const scope = { title: '合成紧急维修', category: 'service', prepay: true, departmentId: people.deptId, payeeName, payeeAccount: account, supplierId };
  const amountCents = 100000;
  const { id: authorizationId, bizNo } = await emergencyDraft(ctx, people, account, { ...scope, amountCents });
  const submit = (url: string, body: Record<string, unknown>) => api(ctx.app, people.cookies.gf_clerk!, 'POST', url, { clientKey: randomUUID(), ...body });
  const apply = (amountCents: number) => submit('/api/gf/payments', { ...scope, invoice: 'received', authorizationNo: bizNo, amountCents });
  const midnight = zonedTime(approvedOn, 0, 0, ctx.config.timezone).getTime();
  const confirmations = consent(people).map((sign, i) => ({ ...sign, at: new Date(midnight - (2 - i) * 60000).toISOString() }));
  const registered = await submit(authPath, { channel: 'wechat', bizNo, confirmations });
  expect(registered.status, JSON.stringify(registered.body)).toBe(200);
  expect(await apply(50000)).toMatchObject({ status: 409, body: { error: { code: 'GF_NOT_APPROVED' } } });
  expect(await ctx.sql`SELECT 1 FROM gf_contract_tasks WHERE authorization_id=${authorizationId}`).toHaveLength(0);
  const verify = { ...verifyFields(bizNo, account), clientKey: randomUUID(), nameConfirm: payeeName, amountCents };
  const verified = await post('cash', authPath, verify);
  expect(verified.status, JSON.stringify(verified.body)).toBe(200);
  expect(verified.body).toEqual({ id: authorizationId, bizNo });
  expect((await post('cash', authPath, verify)).body).toEqual(verified.body);
  const signs = await ctx.sql`SELECT a.seat,a.actor_id FROM gf_flow_actions a JOIN gf_flows f ON f.id=a.flow_id
    WHERE f.doc_id=${authorizationId} AND a.action='approve' ORDER BY a.level`;
  expect(signs).toEqual([
    { seat: 'dept_head', actorId: people.ids.gf_head },
    { seat: 'finance_chief', actorId: people.ids.gf_chief },
    { seat: 'cfo', actorId: people.ids.gf_cfo },
  ]);

  // authorization_id 关联三岗原单。补正、通知和解锁使用任务自己的 id。
  const task = async () => {
    const rows = await ctx.sql`SELECT *,id AS special_id FROM gf_contract_tasks WHERE authorization_id=${authorizationId}`;
    expect(rows).toHaveLength(1);
    return rows[0]!;
  };
  const initial = await task();
  const deadlines = { approvedOn, remindOn: day(5), dueOn: day(6) };
  expect(initial).toMatchObject({
    ...deadlines,
    legacyId: null,
    required: true,
    ownerId: people.ids.gf_clerk,
    departmentId: people.deptId,
    remindedAt: null,
    lockedAt: null,
    resolvedAt: null,
  });
  const newDraft = () => post('clerk2', authPath + '/draft', { clientKey: randomUUID(), ...draftFields(people) });
  return { id: Number(initial.specialId), bizNo, authorizationId, task, apply, newDraft, day, deadlines };
}

it('24、38 门店自然日、调休和节假日，微信补登独立。首次逾期锁责任部门，原授权可用，补齐后 CFO 解锁', async () => {
  const { id: contract, name, sid } = await agreement(false);
  expect((await special('clerk', { payeeAccount: null })).body.error.code).toBe('GF_CONTRACT_PAYEE');
  expect(await special()).toMatchObject({ status: 409, body: { error: { code: 'GF_REAUTH_REQUIRED' } } });
  const nonPayment = { payeeAccount: null, contractRequired: false };
  const legacy = await special('clerk', nonPayment);
  expect(legacy.status, JSON.stringify(legacy.body)).toBe(200);
  const rejected = await post('clerk', '/api/gf/payments', {
    clientKey: randomUUID(),
    title: '合成紧急维修',
    category: 'service',
    departmentId: p.deptId,
    invoice: 'received',
    payeeName: name,
    payeeAccount: account,
    specialId: legacy.body.id,
    amountCents: 50000,
  });
  expect(rejected).toMatchObject({ status: 409, body: { error: { code: 'GF_REAUTH_REQUIRED' } } });

  const { id, bizNo, authorizationId, task, apply, newDraft, day, deadlines } = await contractAuthority(p, name, sid);
  const zone = ctx.config.timezone;
  const run = (n: number) => runContractReminders(ctx.sql, zone, zonedTime(day(n), 0, 0, zone));
  await run(4);
  expect((await task()).remindedAt).toBeNull();
  await run(5);
  expect((await task()).remindedAt).toBeTruthy();
  await run(6);
  expect((await task()).lockedAt).toBeNull();
  await Promise.all([run(7), run(7)]);
  const locked = await task();
  expect(locked.lockedAt).toBeTruthy();
  const notices = await ctx.sql`SELECT staff_id FROM oa_notifications WHERE ref_type='gf_contract_lock' AND ref_id=${id}`;
  expect(notices.map((x) => x.staffId).sort()).toEqual([p.ids.gf_clerk, p.ids.gf_head, p.ids.gf_chief, p.ids.gf_cfo].sort());
  for (const who of ['chief', 'cfo', 'head']) expect((await get(who)).body.tasks).toContainEqual(expect.objectContaining({ specialId: id, specialNo: bizNo, late: true }));
  expect((await get('clerk2')).body.tasks).toHaveLength(0);
  expect((await special('clerk2', nonPayment)).body.error.code).toBe('GF_CONTRACT_DEPT_LOCK');
  expect(await newDraft()).toMatchObject({ status: 409, body: { error: { code: 'GF_CONTRACT_DEPT_LOCK' } } });
  expect((await petty(p.deptId, true)).body.error.code).toBe('GF_CONTRACT_DEPT_LOCK');
  expect((await petty(p.deptId, false)).status).toBe(200);
  expect((await petty(p.dept2Id, true)).status).toBe(200);
  const authorized = await apply(50000);
  expect(authorized.status, JSON.stringify(authorized.body)).toBe(200);
  const pid = authorized.body.docId;
  expect((await op('fin', 'cancel', id)).body.error.code).toBe('GF_CONTRACT_ACTIVE');
  expect((await act(ctx, c('cash'), pid, 1)).status).toBe(200);
  // 补证从实付日另算五个工作日。补证不改变后补合同期限和部门锁。
  const paidAt = new Date().toISOString();
  const paidOn = dateIn(paidAt, zone);
  for (let n = 1; n <= 5; n++) await ctx.sql`INSERT INTO oa_holidays(day,kind,name) VALUES(${shiftDate(paidOn, n)},'workday','合成调休') ON CONFLICT(day) DO UPDATE SET kind=excluded.kind`;
  const paid = await payout(pid, 50000, { paidAt, nameConfirm: name, consentChecked: true });
  expect(paid.status, JSON.stringify(paid.body)).toBe(200);
  expect(paid.body.authorization).toMatchObject({ id: authorizationId, verified: true, paidCents: 50000, pendingCents: 0, availableCents: 50000 });
  const dueOn = shiftDate(paidOn, 5);
  expect(paid.body.payouts).toMatchObject([{ paidAt, amountCents: 50000, evidence: { dueOn, closedAt: null } }]);
  const path = '/api/gf/payments/' + pid;
  const filled = await post('clerk', path + '/payouts/' + paid.body.payouts[0].id + '/evidence', { clientKey: randomUUID(), screenshot: okShot(randomUUID()), note: '核对本笔微信三岗确认并补登' });
  expect(filled.status, JSON.stringify(filled.body)).toBe(200);
  expect((await get('clerk', path)).body.payouts[0].evidence).toMatchObject({ dueOn, closedAt: expect.any(String) });
  expect(await task()).toMatchObject({ ...deadlines, lockedAt: locked.lockedAt, resolvedAt: null, unlockedAt: null });
  expect((await op('fin', 'cancel', id)).body.error.code).toBe('GF_CONTRACT_ACTIVE');
  expect((await op('fin', 'attach', id, { contractId: contract })).body.error.code).toBe('GF_CONTRACT_UNSIGNED');
  expect((await op('cfo', 'unlock', id)).body.error.code).toBe('GF_CONTRACT_LOCK');
  await sign(ctx, p, contract);
  expect((await op('clerk2', 'attach', id, { contractId: contract })).status).toBe(403);
  const unrelated = await agreement();
  expect((await op('fin', 'attach', id, { contractId: unrelated.id })).body.error.code).toBe('GF_CONTRACT_PROOF');
  const proof = await op('fin', 'attach', id, { contractId: contract });
  expect(proof.status, JSON.stringify(proof.body)).toBe(200);
  expect(await task()).toMatchObject({ contractDocId: contract, resolvedBy: p.ids.gf_fin, unlockedAt: null });
  expect((await petty(p.deptId, true)).body.error.code).toBe('GF_CONTRACT_DEPT_LOCK');
  expect((await op('chief', 'unlock', id)).status).toBe(403);
  const clientKey = randomUUID();
  const results = await Promise.all(['核对有效合同后解锁', '同号不同内容'].map((reason) => op('cfo', 'unlock', id, { clientKey, reason })));
  expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
  expect(results.find((x) => x.status === 409)!.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  expect((await task()).unlockedBy).toBe(p.ids.gf_cfo);
  expect((await petty(p.deptId, true)).status).toBe(200);
  expect((await newDraft()).status).toBe(200);
  expect(await ctx.sql`SELECT 1 FROM gf_payment_control_ops WHERE client_key=${clientKey}`).toHaveLength(1);
});

it('24 无实付撤销须核实，回执写失败同事务回滚。未跑催办仍拦截，撤销不恢复授权', async () => {
  // 单独使用采购部和该部门自己的经办人、负责人，避免另一笔逾期或解锁影响本例。
  const username = 'gf_cancel_clerk';
  const clerkId = await createStaff(ctx.sql, { username, displayName: '合成采购经办', role: 'clerk', departmentId: p.dept2Id, password: PASSWORD, mustChangePassword: false });
  const buyer: People = {
    ...p,
    deptId: p.dept2Id,
    ids: { ...p.ids, gf_clerk: clerkId, gf_head: p.ids.gf_sc! },
    cookies: { ...p.cookies, gf_clerk: await login(ctx.app, username), gf_head: c('sc') },
  };
  const { id, authorizationId, task, apply, newDraft } = await contractAuthority(buyer, '合成公司');
  expect(await newDraft()).toMatchObject({ status: 409, body: { error: { code: 'GF_CONTRACT_DEPT_LOCK' } } });
  expect((await petty(buyer.deptId, true)).body.error.code).toBe('GF_CONTRACT_DEPT_LOCK');
  expect((await task()).lockedAt).toBeNull();
  expect((await op('clerk2', 'cancel', id)).status).toBe(403);
  const key = randomUUID();
  await ctx.sql`ALTER TABLE gf_payment_control_ops ADD CONSTRAINT synthetic_fail CHECK(operation<>'cancel') NOT VALID`;
  try {
    const failed = await op('fin', 'cancel', id, { clientKey: key });
    expect(failed.status).toBe(422);
    expect(failed.body.error.code).toBe('CONSTRAINT');
    expect(await task()).toMatchObject({ cancelled: false, remindedAt: null, lockedAt: null, resolvedAt: null, resolvedBy: null });
    expect(await ctx.sql`SELECT 1 FROM gf_payment_control_ops WHERE client_key=${key}`).toHaveLength(0);
    expect(await ctx.sql`SELECT 1 FROM oa_notifications WHERE ref_type='gf_contract_lock' AND ref_id=${id}`).toHaveLength(0);
    expect(await ctx.sql`SELECT 1 FROM oa_notifications WHERE ref_type='gf_contract_cancel' AND ref_id=${id}`).toHaveLength(0);
  } finally {
    await ctx.sql`ALTER TABLE gf_payment_control_ops DROP CONSTRAINT synthetic_fail`;
  }
  const cancel = () => op('fin', 'cancel', id, { clientKey: key });
  expect(await cancel()).toMatchObject({ status: 200, body: { ok: true, replayed: false } });
  expect(await cancel()).toMatchObject({ status: 200, body: { ok: true, replayed: true } });
  expect(await ctx.sql`SELECT 1 FROM gf_payment_control_ops WHERE client_key=${key}`).toHaveLength(1);
  expect(await task()).toMatchObject({ cancelled: true, lockedAt: expect.any(String), resolvedBy: p.ids.gf_fin, unlockedAt: null });
  expect((await newDraft()).body.error.code).toBe('GF_CONTRACT_DEPT_LOCK');
  expect((await apply(100)).body.error.code).toBe('GF_SPECIAL_CANCELLED');
  expect((await op('cfo', 'unlock', id)).status).toBe(200);
  expect(await task()).toMatchObject({ cancelled: true, unlockedBy: p.ids.gf_cfo });
  expect((await newDraft()).status).toBe(200);
  expect(await apply(100)).toMatchObject({ status: 409, body: { error: { code: 'GF_SPECIAL_CANCELLED' } } });
  const authorities = await api(ctx.app, buyer.cookies.gf_clerk!, 'GET', authPath);
  expect(authorities.body).toContainEqual(expect.objectContaining({ id: authorizationId, approved: false, availableCents: 0, paidCents: 0, pendingCents: 0 }));
});
