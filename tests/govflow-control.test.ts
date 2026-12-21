// 47-A、47-B：合成库，真实 HTTP 接口与事务。裁决不能成为审批票。
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, expect, it } from 'vitest';
import type { GfDocDetail } from '../src/shared/govflow';
import { assertNotPaused } from '../src/server/modules/govflow/holds';
import { todayIn } from '../src/server/lib/dates';
import { api, setup, type TestContext } from './helpers';
import { act, newDoc, setupPeople, type People } from './govflow-helpers';

let ctx: TestContext;
let p: People;
const c = (name: string) => (name === 'owner' ? ctx.owner : p.cookies['gf_' + name]!);
const post = (who: string, id: number, method: string, body: unknown) => api(ctx.app, c(who), 'POST', `/api/gf/docs/${id}/${method}`, body);
const view = async (id: number) => (await api<GfDocDetail>(ctx.app, c('clerk'), 'GET', '/api/gf/docs/' + id)).body;
const input = (doc: GfDocDetail, action: string, extra: Record<string, unknown> = {}) => ({
  clientKey: randomUUID(),
  level: doc.currentLevel ?? doc.nodes.length,
  version: doc.version,
  flowId: doc.flowId,
  action,
  reason: '合成经营争议，核实报价差异',
  evidence: '虚构报价单第七项',
  ...extra,
});
const correct = () => ({ requirement: '补齐原件编号并核实授权', dueOn: todayIn(ctx.config.timezone) });
const submit = (who: string, d: GfDocDetail, action: string, extra?: Record<string, unknown>) => post(who, d.id, 'control', input(d, action, extra));
const ok = async (who: string, d: GfDocDetail, action: string, extra?: Record<string, unknown>): Promise<GfDocDetail> => {
  const result = await submit(who, d, action, extra);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  return result.body;
};
async function risk(extra: Record<string, unknown> = {}): Promise<GfDocDetail> {
  const r = await newDoc(ctx, c('clerk'), { departmentId: p.deptId, amountCents: 2500, flags: ['tender', 'price_abnormal'], ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body.nodes.map((n: { label: string }) => n.label)).toEqual(['部门负责人', '财务、法务分别审核', '内控', '财总']);
  const id = r.body.id;
  for (const [name, level] of [
    ['head', 1],
    ['fin', 2],
    ['legal', 2],
  ] as const)
    expect((await act(ctx, c(name), id, level)).status).toBe(200);
  return view(id);
}
beforeAll(async () => {
  ctx = await setup();
  p = await setupPeople(ctx);
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

it('暂停阻断签批、撤回、执行，重复与同编号异文，CFO 裁决后仍等原财总', async () => {
  const d = await risk();
  expect((await submit('owner', d, 'pause')).status).toBe(403);
  expect((await submit('ic', d, 'pause', { evidence: ' ' })).status).toBe(400);
  const body = input(d, 'pause');
  const send = (b: unknown) => post('ic', d.id, 'control', b);
  const concurrent = await Promise.all([send(body), send({ ...body, reason: '合成第二份说明' })]);
  expect(concurrent.map((r) => r.status).sort()).toEqual([200, 409]);
  const won = concurrent[0]!.status === 200 ? body : { ...body, reason: '合成第二份说明' };
  const held = await view(d.id);
  expect(held.control?.history).toHaveLength(1);
  expect(held).toMatchObject({ paused: true, canAct: false, canExecute: false, canWithdraw: false, mySeats: [], currentLevel: 3 });
  expect((await api(ctx.app, c('cfo'), 'GET', '/api/gf/docs?box=holds')).body.map((r: { id: number }) => r.id)).toContain(d.id);
  expect((await api(ctx.app, c('clerk2'), 'GET', '/api/gf/docs?box=holds')).body).toEqual([]);
  expect((await act(ctx, c('ic'), d.id, 3)).body.error.code).toBe('GF_PAUSED');
  for (const method of ['withdraw', 'submit', 'execute']) expect((await post('clerk', d.id, method, { version: held.version, step: 'start' })).body.error.code).toBe('GF_PAUSED');
  await expect(ctx.sql.begin((tx) => assertNotPaused(tx, d.id))).rejects.toMatchObject({ code: 'GF_PAUSED' });
  const explained = await ok('clerk', held, 'explain');
  expect((await submit('ic', explained, 'continue')).status).toBe(403);
  expect((await submit('cfo', explained, 'continue', { reason: ' ' })).status).toBe(400);
  const resume = await ok('cfo', explained, 'continue');
  expect(resume).toMatchObject({ paused: false, flowId: d.flowId, currentLevel: 4, canExecute: false });
  expect(resume.actions.filter((a) => a.action === 'approve')).toHaveLength(3);
  expect(resume.control?.history.map((e) => e.action)).toEqual(['pause', 'explain', 'continue']);
  expect((await post('clerk', d.id, 'execute', { version: resume.version, step: 'start' })).body.error.code).toBe('GF_NOT_APPROVED');
  expect((await act(ctx, c('cfo'), d.id, 4)).status).toBe(403);
  expect((await act(ctx, c('chief'), d.id, 4)).body.status).toBe('to_execute');
  expect((await send(won)).status).toBe(200);
  const confirmed = await api(ctx.app, c('ic'), 'GET', `/api/erp/ops/${won.clientKey}?type=gf_act`);
  expect(confirmed.body).toMatchObject({ found: true, refId: d.id });
  expect((await api(ctx.app, c('clerk2'), 'GET', `/api/erp/ops/${won.clientKey}?type=gf_act`)).status).toBe(403);
  expect((await view(d.id)).control?.history).toHaveLength(3);
  await expect(ctx.sql`UPDATE gf_control_events SET reason='改写异议' WHERE doc_id=${d.id}`).rejects.toThrow();
  expect(await ctx.sql`SELECT 1 FROM audit_logs WHERE action='gf_act' AND detail->>'clientKey'=${won.clientKey}`).toHaveLength(1);
});

it('硬性缺件强制补正，不能靠裁决、代理、特批或换入口跳过复核', async () => {
  const d = await risk();
  expect((await act(ctx, c('ic'), d.id, 3, 'return', '缺报价单')).body.error.code).toBe('GF_CONTROL_REQUIRED');
  expect((await submit('ic', d, 'hard', { ...correct(), dueOn: '2020-01-01' })).body.error.code).toBe('GF_CORRECTION');
  expect((await submit('ic', d, 'return')).body.error.code).toBe('GF_CORRECTION');
  const hard = await ok('ic', d, 'hard', correct());
  for (const kind of ['continue', 'condition', 'uphold', 'verify']) expect((await submit('cfo', hard, kind, correct())).status).toBe(403);
  expect((await submit('ic', hard, 'verify')).status).toBe(403);
  expect((await submit('clerk2', hard, 'supplement')).status).toBe(403);
  const first = await ok('clerk', hard, 'supplement', { evidence: '合成附件 A' });
  const returned = await ok('ic', first, 'return', correct());
  expect(returned.control?.responsible).toBe('合成经办');
  const second = await ok('clerk', returned, 'supplement', { evidence: '合成附件 B' });
  expect((await submit('cfo', second, 'continue')).status).toBe(403);
  const cleared = await ok('ic', second, 'verify');
  expect(cleared.currentLevel).toBe(4);
  expect(cleared.control?.history.map((e) => e.action)).toEqual(['hard', 'supplement', 'return', 'supplement', 'verify']);
});
it('裁决附条件后复核，已批准待执行仍可暂停并在原位置恢复', async () => {
  const paused = await ok('ic', await risk(), 'pause');
  const conditional = await ok('cfo', paused, 'condition', correct());
  expect(conditional.paused).toBe(true);
  const reviewed = await ok('ic', await ok('clerk', conditional, 'supplement'), 'verify');
  const approved = await act(ctx, c('chief'), reviewed.id, 4);
  expect(approved.status).toBe(200);
  const blocked = await ok('ic', approved.body, 'pause');
  expect((await post('clerk', blocked.id, 'execute', { step: 'start', version: blocked.version })).body.error.code).toBe('GF_PAUSED');
  const resume = await ok('cfo', blocked, 'continue');
  expect(resume.actions).toHaveLength(5);
  expect((await post('clerk', resume.id, 'execute', { step: 'start', version: resume.version })).body.status).toBe('executing');
});
it('事项本人不能裁决，终止有结论且原轮次不可再审', async () => {
  const d = await risk({ subjectStaffId: p.ids.gf_cfo });
  const h = await ok('ic', d, 'pause');
  expect((await submit('cfo', h, 'continue')).status).toBe(403);
  const other = await ok('ic', await risk(), 'pause');
  const end = await ok('cfo', other, 'terminate');
  expect(end.status).toBe('rejected');
  expect(end.control?.actions).toEqual([]);
  expect((await act(ctx, c('ic'), end.id, 3)).body.error.code).toBe('GF_PAUSED');
});
it('事件落库后审计写入失败则异议、版本、操作号全部回滚，原号能再提交', async () => {
  const doc = await risk();
  const op = input(doc, 'pause');
  await ctx.sql`CREATE FUNCTION gf_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic'; END $$`;
  await ctx.sql`CREATE TRIGGER gf_test_fail BEFORE INSERT ON audit_logs FOR EACH ROW WHEN (NEW.action='gf_act') EXECUTE FUNCTION gf_test_fail()`;
  try {
    // http-kit 把 P0001 映射为 409 IMMUTABLE。再注入未处理的数据库异常，验证 500 也不留半笔。
    expect(await post('ic', doc.id, 'control', op)).toMatchObject({ status: 409, body: { error: { code: 'IMMUTABLE' } } });
    expect((await view(doc.id)).version).toBe(doc.version);
    expect(await ctx.sql`SELECT id FROM gf_control_events WHERE doc_id=${doc.id}`).toHaveLength(0);
    expect(await ctx.sql`SELECT key FROM idempotency_keys WHERE key=${op.clientKey}`).toHaveLength(0);
    await ctx.sql`CREATE OR REPLACE FUNCTION gf_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic' USING ERRCODE='22012'; END $$`;
    expect((await post('ic', doc.id, 'control', op)).status).toBe(500);
  } finally {
    await ctx.sql`DROP TRIGGER gf_test_fail ON audit_logs`;
    await ctx.sql`DROP FUNCTION gf_test_fail()`;
  }
  expect((await view(doc.id)).version).toBe(doc.version);
  expect(await ctx.sql`SELECT id FROM gf_control_events WHERE doc_id=${doc.id}`).toHaveLength(0);
  expect(await ctx.sql`SELECT key FROM idempotency_keys WHERE key=${op.clientKey}`).toHaveLength(0);
  expect((await post('ic', doc.id, 'control', op)).status).toBe(200);
});

it('在途子单跟随来源事项暂停和恢复，不向子单复制来源异议', async () => {
  const source = await risk();
  const child = await risk();
  await ctx.sql`UPDATE gf_docs SET related_doc_id=${source.id} WHERE id=${child.id}`;
  const held = await ok('ic', source, 'pause');
  expect(await view(child.id)).toMatchObject({ paused: true, currentLabel: '关联来源事项已暂停', control: { history: [], actions: [] } });
  expect((await act(ctx, c('ic'), child.id, 3)).body.error.code).toBe('GF_PAUSED');
  await ok('cfo', held, 'continue');
  expect((await view(child.id)).paused).toBe(false);
  expect((await act(ctx, c('ic'), child.id, 3)).body.currentLevel).toBe(4);
});

it('同一事项退回再申，内控依据相同才引用原无异议，金额变化重审', async () => {
  const d = await risk();
  expect((await act(ctx, c('ic'), d.id, 3)).body.currentLevel).toBe(4);
  const again = async (changed: boolean) => {
    const returned = await act(ctx, c('chief'), d.id, 4, 'return', '合成复核');
    expect(returned.body.status).toBe('returned');
    if (changed) await ctx.sql`UPDATE gf_docs SET amount_cents=amount_cents+1 WHERE id=${d.id}`;
    expect((await post('clerk', d.id, 'submit', { version: returned.body.version })).status).toBe(200);
    expect((await act(ctx, c('head'), d.id, 1)).status).toBe(200);
    expect((await act(ctx, c('fin'), d.id, 2)).status).toBe(200);
    return act(ctx, c('legal'), d.id, 2);
  };
  const retained = await again(false);
  expect(retained.body.currentLevel).toBe(4);
  expect(retained.body.actions.at(-1)).toMatchObject({ action: 'skip', actorName: '合成内控', comment: '风险及依据未变，引用第 1 轮内控无异议结论' });
  const recheck = await again(true);
  expect(recheck.body.currentLevel).toBe(3);
  expect(recheck.body.actions).toHaveLength(3);
});
