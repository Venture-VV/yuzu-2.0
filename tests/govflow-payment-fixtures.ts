// 合成的 ERP 已签合同，按生效版存分段计划和实际验收。OA 关联、审批、实付均走接口。
import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { shiftDate } from '../src/shared/labels';
import { todayIn } from '../src/server/lib/dates';
import { api, type TestContext } from './helpers';
import type { People } from './govflow-helpers';

export async function signedErpContract(ctx: TestContext, p: People, party: string, totalCents: number, accept = true, prepay = 0, warranty = 0, startInDays = 0) {
  const day = todayIn(ctx.config.timezone);
  const content = {
    startDate: shiftDate(day, startInDays),
    totalCents,
    paymentTerms: [
      { stage: 'prepay', percentBp: prepay },
      { stage: 'acceptance', percentBp: 10000 - prepay - warranty },
      { stage: 'warranty', percentBp: warranty },
    ],
    warranty: { basis: 'acceptance', months: 6 },
  };
  const [r] = await ctx.sql<{ id: number }[]>`INSERT INTO contracts(contract_no,category,counterparty,department_id,handler_id,draft,title,total_cents,created_by)
    VALUES(${'HT-' + randomUUID()},'service',${party},${p.deptId},${p.ids.gf_perf!},${ctx.sql.json(content)},'合成维保',${totalCents},${ctx.ownerId}) RETURNING id`;
  const id = r!.id;
  const [v] = await ctx.sql<{ id: number }[]>`INSERT INTO contract_revisions(contract_id,seq,content,submitted_by)
    VALUES(${id},1,${ctx.sql.json(content)},${ctx.ownerId}) RETURNING id`;
  await ctx.sql`UPDATE contracts SET current_revision_id=${v!.id},current_version=1,status='signed',signed_on=${day},signed_by=${ctx.ownerId},signed_at=now() WHERE id=${id}`;
  if (accept) await acceptance(ctx, id);
  return id;
}
export async function acceptance(ctx: TestContext, contractId: number, result: 'pass' | 'fail' = 'pass') {
  const [a] = await ctx.sql<{ id: number }[]>`INSERT INTO contract_acceptances(contract_id,accepted_on,result,signer,note,client_key,request_hash,created_by)
  VALUES(${contractId},${todayIn(ctx.config.timezone)},${result},'合成验收员','独立验收',${randomUUID()},'fixture',${ctx.ownerId}) RETURNING id`;
  return a!.id;
}
export async function sign(ctx: TestContext, p: People, id: number) {
  const url = '/api/gf/docs/' + id;
  const get = await api(ctx.app, p.cookies.gf_perf!, 'GET', url);
  const res = await api(ctx.app, p.cookies.gf_perf!, 'POST', url + '/execute', { version: get.body.version, step: 'start' });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}
export async function link(ctx: TestContext, p: People, id: number, contractId: number) {
  const body = { op: 'link', id, contractId, clientKey: randomUUID(), reason: '核对生效合同及相对方' };
  const r = await api(ctx.app, p.cookies.gf_fin!, 'POST', '/api/gf/payment-controls', body);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return body;
}
