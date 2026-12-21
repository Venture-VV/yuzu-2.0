// A 01、12、UX08。角色、代理、模板、实际办理与历史回读共用隔离合成库。
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { todayIn } from '../src/server/lib/dates';
import type { GfDocDetail, GfRoleMember } from '../src/shared/govflow';
import type { ProxyView } from '../src/shared/govflow-control';
import { api, setup, type TestContext } from './helpers';
import { act, newDoc, setupPeople, type People } from './govflow-helpers';
let ctx: TestContext;
let p: People;
const c = (name: string) => p.cookies['gf_' + name]!;
const preview = (body: Record<string, unknown>) =>
  api(ctx.app, ctx.owner, 'POST', '/api/gf/config/preview', { docType: 'general', submittedBy: p.ids.gf_clerk, departmentId: p.deptId, amountCents: 200, ...body });
const save = (type: string, nodes: unknown[]) => api(ctx.app, ctx.owner, 'PUT', '/api/gf/config/flows/' + type, { nodes });
const proxy = (body: Record<string, unknown>, cookie = ctx.owner) => api(ctx.app, cookie, 'POST', '/api/gf/proxies', { clientKey: randomUUID(), reason: '合成调岗', ...body });
const read = async (id: number) => (await api<GfDocDetail>(ctx.app, c('clerk'), 'GET', '/api/gf/docs/' + id)).body;
const create = async (fields: Record<string, unknown> = {}) => {
  const r = await newDoc(ctx, c('clerk'), { departmentId: p.deptId, amountCents: 200, ...fields });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as GfDocDetail;
};
const toFinal = async (fields: Record<string, unknown> = {}) => {
  const d = await create(fields);
  for (const [name, level] of [
    ['head', 1],
    ['fin', 2],
    ['legal', 2],
  ] as const)
    expect((await act(ctx, c(name), d.id, level)).status).toBe(200);
  return read(d.id);
};
beforeAll(async () => {
  ctx = await setup();
  p = await setupPeople(ctx);
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.sql.end();
});

it('01 跨部门申请必须经过本部门，缺岗阻断，试算与真实链使用同一版', async () => {
  const input = { departmentId: p.dept2Id };
  const r = await preview(input);
  const doc = await create(input);
  expect(r.body.policy).toEqual(doc.policy);
  expect(doc.nodes.map((n) => n.label)).toEqual(['申请部门负责人', '部门负责人', '财务、法务分别审核', '财总']);
  expect((await act(ctx, c('sc'), doc.id, 1)).status).toBe(403);
  expect((await act(ctx, c('head'), doc.id, 1)).body.currentLevel).toBe(2);
  expect((await act(ctx, c('sc'), doc.id, 2)).body.currentLevel).toBe(3);
  await ctx.sql`UPDATE departments SET head_id=NULL WHERE id=${p.deptId}`;
  try {
    expect((await newDoc(ctx, c('clerk'), input)).body.error.code).toBe('GF_NO_DEPT_HEAD');
    expect((await preview(input)).body.warnings.join()).toContain('所属部门');
  } finally {
    await ctx.sql`UPDATE departments SET head_id=${p.ids.gf_head!} WHERE id=${p.deptId}`;
  }
});

it('12 限期审批代理不能转授或回流，原授权和代理均须回避，停用及撤销实时生效', async () => {
  const members = (await api<GfRoleMember[]>(ctx.app, ctx.owner, 'GET', '/api/gf/roles')).body;
  const chief = members.find((m) => m.role === 'finance_chief')!;
  const today = todayIn(ctx.config.timezone);
  const op = { action: 'grant', memberId: chief.id, agentId: p.ids.gf_clerk2, validFrom: today, validUntil: today };
  expect((await proxy(op, c('chief'))).status).toBe(403);
  expect((await proxy({ ...op, agentId: ctx.ownerId })).status).toBe(403);
  expect((await proxy({ ...op, agentId: chief.staffId })).body.error.code).toBe('GF_PROXY_LOOP');
  expect((await proxy({ ...op, validUntil: '2020-01-01' })).body.error.code).toBe('GF_PROXY_DATE');
  const key = randomUUID();
  const grant = await proxy({ ...op, clientKey: key });
  expect(grant.status, JSON.stringify(grant.body)).toBe(200);
  expect((await proxy({ ...op, clientKey: key })).body).toEqual(grant.body);
  expect((await proxy({ ...op, clientKey: key, reason: '其他事项' })).status).toBe(409);
  expect((await proxy({ ...op, memberId: members.find((m) => m.role === 'legal')!.id, agentId: chief.staffId })).body.error.code).toBe('GF_PROXY_LOOP');
  const ref = (grant.body as ProxyView[])[0]!;
  const blocked = await toFinal({ subjectStaffId: chief.staffId });
  expect(blocked.nodes.at(-1)?.label).toBe('CFO');
  expect((await act(ctx, c('clerk2'), blocked.id, 3)).status).toBe(403);
  const back = await toFinal({ subjectStaffId: op.agentId });
  expect((await act(ctx, c('clerk2'), back.id, 3)).status).toBe(403);
  const allowed = await toFinal();
  expect(allowed.proxyNotes?.join()).toContain(today);
  expect((await act(ctx, ctx.owner, allowed.id, 3)).status).toBe(403);
  const signed = await act(ctx, c('clerk2'), allowed.id, 3);
  expect(signed.body.status).toBe('to_execute');
  expect(signed.body.actions.at(-1).actorName).toContain('代理 合成财总');
  const pending = await toFinal();
  await ctx.sql`UPDATE staff SET active=false WHERE id=${chief.staffId}`;
  try {
    expect((await act(ctx, c('clerk2'), pending.id, 3)).status).toBe(403);
  } finally {
    await ctx.sql`UPDATE staff SET active=true WHERE id=${chief.staffId}`;
  }
  const revoke = { clientKey: randomUUID(), action: 'revoke', id: ref.id };
  expect((await proxy(revoke)).status).toBe(200);
  expect((await proxy(revoke)).status).toBe(200);
  expect((await act(ctx, c('clerk2'), pending.id, 3)).status).toBe(403);
  const historic = await read(signed.body.id);
  expect(historic.actions.at(-1)?.actorName).toContain(today);
  expect(historic.canExecute).toBe(false);
  expect(historic.authorizationIssue).toContain('代理授权失效');
  expect((await api(ctx.app, c('clerk'), 'POST', '/api/gf/docs/' + historic.id + '/execute', { version: historic.version, step: 'start' })).body.error.code).toBe('GF_AUTH_STALE');
  expect(await read(historic.id)).toMatchObject({ status: 'to_execute', version: historic.version });
});

it('UX08 按主体试算，跨主体无权，规则改变不改原单与知会', async () => {
  const [a, b] = await ctx.sql`INSERT INTO legal_entities(name) VALUES('合成授权甲'),('合成授权乙') RETURNING id`;
  const scoped = await api(ctx.app, ctx.owner, 'POST', '/api/gf/roles', { role: 'finance_chief', staffId: p.ids.gf_clerk2, entityId: Number(a!.id), scopeDepartmentId: p.deptId });
  expect(scoped.status).toBe(200);
  const sample = await preview({ entityId: Number(a!.id) });
  const other = await preview({ entityId: Number(b!.id) });
  expect(sample.body.nodes.at(-1).seats[0].names).toContain('合成经办二');
  expect(other.body.nodes.at(-1).seats[0].names).not.toContain('合成经办二');
  expect(sample.body.policy.version).not.toBe(other.body.policy.version);
  const one = await toFinal({ entityId: Number(a!.id) });
  const two = await toFinal({ entityId: Number(b!.id) });
  expect(one.policy).toEqual(sample.body.policy);
  expect(two.policy).toEqual(other.body.policy);
  expect((await act(ctx, c('clerk2'), two.id, 3)).status).toBe(403);
  const config = await api(ctx.app, ctx.owner, 'GET', '/api/gf/config');
  const update = await api(ctx.app, ctx.owner, 'PUT', '/api/gf/config/rules', { ...config.body.rules, pettyBasicQty: 61, reason: '合成调额' });
  expect(update.status).toBe(200);
  await api(ctx.app, ctx.owner, 'PUT', '/api/gf/config/flows/general', { ccRoles: [] });
  const next = await preview({ entityId: Number(a!.id) });
  expect(next.body.policy.version).not.toBe(one.policy!.version);
  expect((await read(one.id)).policy).toEqual(one.policy);
  const done = await act(ctx, c('clerk2'), one.id, 3);
  expect(done.body.cc.length).toBeGreaterThan(0);
});

it('X01 拒绝删除必审、终审自签、冒充内控及伪造特殊顺序，保留原配置', async () => {
  const head = { kind: 'dept_head', stage: 'review' };
  const final = { kind: 'role', role: 'finance_reviewer', stage: 'final' };
  expect((await save('petty_purchase', [{ ...head, serialSpecial: true }, final])).status).toBe(400);
  for (const nodes of [[head], [final], [{ ...head, stage: 'final' }, final], [head, { kind: 'role', role: 'internal_control' }, final], [head, { ...final, stage: 'review' }]])
    expect((await save('petty_purchase', nodes)).body.error.code).toBe('GF_FLOW_INVALID');
  expect((await save('general', [head, { kind: 'role', role: 'chairman' }])).body.error.code).toBe('GF_FLOW_INVALID');
  expect((await save('contract', [head, { kind: 'performer' }, { kind: 'role', role: 'finance_chief' }])).body.error.code).toBe('GF_FLOW_INVALID');
  expect((await save('quota_adjust', [{ kind: 'role', role: 'cfo' }])).body.error.code).toBe('GF_FLOW_INVALID');
  expect(await ctx.sql`SELECT 1 FROM gf_flow_configs WHERE doc_type='petty_purchase'`).toHaveLength(0);
});
it('同一操作号不能替换逐行结论，旧轮次请求不能签新一轮', async () => {
  const d = await create();
  const url = '/api/gf/docs/' + d.id;
  const submit = (body: unknown) => api(ctx.app, c('head'), 'POST', url + '/act', body);
  const op = { clientKey: randomUUID(), action: 'return', comment: '请补正', level: 1, flowId: d.flowId, extra: { line: 1 } };
  const r = await submit(op);
  expect(r.body.status).toBe('returned');
  const resubmit = await api(ctx.app, c('clerk'), 'POST', url + '/submit', { version: r.body.version });
  expect(resubmit.body.round).toBe(2);
  expect((await submit(op)).status).toBe(200);
  expect((await submit({ ...op, extra: { line: 2 } })).body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  expect((await submit({ ...op, action: 'approve', clientKey: randomUUID() })).body.error.code).toBe('GF_MOVED');
  expect((await read(d.id)).actions).toHaveLength(0);
});

it('1044、1045 拒绝抹去在途制度和授权轨迹，同一事务恢复两个迁移标记', async () => {
  const d = await create();
  const scripts = await Promise.all(['1045_gf_authority_validate', '1044_gf_authority'].map((name) => readFile(new URL('../docs/rollback/' + name + '.down.sql', import.meta.url), 'utf8')));
  await expect(
    ctx.sql.begin(async (tx) => {
      for (const script of scripts) await tx.unsafe(script);
    }),
  ).rejects.toThrow('拒绝自动回退 1044');
  expect(await ctx.sql`SELECT version FROM schema_migrations WHERE version IN ('1044_gf_authority.sql','1045_gf_authority_validate.sql')`).toHaveLength(2);
  expect((await read(d.id)).policy).toEqual(d.policy);
});

it('UX08 自定义低档终审不能替换工程合同连续两个必审岗', async () => {
  const sample = { docType: 'contract', performerId: p.ids.gf_perf, payload: { type: 'engineering' }, amountCents: 60_000_000 };
  const before = await preview(sample);
  expect(before.body.nodes.slice(-2).map((n: { seats: { seat: string }[] }) => n.seats[0]!.seat)).toEqual(['entity_head', 'chairman']);
  const result = await save('contract', [{ kind: 'dept_head' }, { kind: 'performer' }, { kind: 'all', roles: ['finance_reviewer', 'legal'] }, { kind: 'role', role: 'finance_chief' }]);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const after = await preview(sample);
  expect(after.body.source).toBe('override');
  expect(after.body.nodes.slice(-2)).toEqual(before.body.nodes.slice(-2));
});

it('47 兼职财总不能占用唯一内控席位，缺独立签批时试算和提交都阻断', async () => {
  const op = await api<GfRoleMember[]>(ctx.app, ctx.owner, 'POST', '/api/gf/roles', { role: 'finance_chief', staffId: p.ids.gf_ic });
  expect(op.status).toBe(200);
  const added = op.body.find((m) => m.role === 'finance_chief' && m.staffId === p.ids.gf_ic)!;
  try {
    const input = { flags: ['single_source'] };
    const pv = await preview(input);
    expect(pv.body.nodes.at(-2).seats[0].names).toEqual(['合成内控']);
    expect(pv.body.nodes.at(-1).seats[0].names).toEqual(['合成财总']);
    const doc = await toFinal(input);
    expect((await act(ctx, c('ic'), doc.id, 3)).body.currentLevel).toBe(4);
    expect((await act(ctx, c('ic'), doc.id, 4)).status).toBe(403);
    expect((await act(ctx, c('chief'), doc.id, 4)).body.status).toBe('to_execute');
    await ctx.sql`UPDATE staff SET active=false WHERE id=${p.ids.gf_chief!}`;
    expect((await preview(input)).body.warnings.join()).toContain('内控');
    expect((await newDoc(ctx, c('clerk'), { ...input, departmentId: p.deptId, amountCents: 200 })).body.error.code).toBe('GF_NO_APPROVER');
  } finally {
    await ctx.sql`UPDATE staff SET active=true WHERE id=${p.ids.gf_chief!}`;
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/gf/roles/' + added.id + '/revoke', { reason: '合成测试结束' })).status).toBe(200);
  }
});
