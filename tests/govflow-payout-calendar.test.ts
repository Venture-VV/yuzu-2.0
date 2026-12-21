import { paymentFixture } from './govflow-payout-fixture';
// 14、15、40 / X03、X04。仅合成数据，按门店自然日。
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { api, setup, type TestContext } from './helpers';
import { okShot, setupPeople, type People } from './govflow-helpers';
import { authPath, draftFields, wechatAuthority } from './govflow-emergency-helpers';
import { remindPayouts } from '../src/server/modules/govflow/payment-evidence';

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
const { c, post, read, document, url, payout, payment } = paymentFixture(
  () => ctx,
  () => p,
);
it('14 分付跨周、节假日和调休按门店实付日。逾期提醒、截图及 OA 逐笔销项，不代补合同或发票', async () => {
  // 只模拟应用时钟，走完整的授权和付款接口，不修改付款或审批历史。
  let id: number;
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2021-12-23T03:00:00Z'));
    const { bizNo } = await wechatAuthority(ctx, p);
    id = await payment(bizNo);
  } finally {
    vi.useRealTimers();
  }
  expect((await payout(id, 10, { consentChecked: false })).status).toBe(409);
  expect((await payout(id, 10, { nameConfirm: '其他户名' })).status).toBe(409);
  expect((await payout(id, 10, { paidAt: new Date(Date.now() + 60000).toISOString() })).body.error.code).toBe('GF_PAY_TIME');
  expect((await payout(id, 10, { paidAt: '2020-01-01T00:00:00Z' })).body.error.code).toBe('GF_PAY_TIME');
  await ctx.sql`INSERT INTO oa_holidays(day,kind,name) VALUES ('2022-01-03','holiday','合成休假'),('2022-01-08','workday','合成调休') ON CONFLICT(day) DO UPDATE SET kind=excluded.kind`;
  const first = await payout(id, 10000, { paidAt: '2022-01-02T16:30:00Z' });
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  const second = await payout(id, 20000, { paidAt: '2022-01-09T16:30:00Z' });
  expect(second.status, JSON.stringify(second.body)).toBe(200);
  const [a, b] = second.body.payouts;
  expect(a.evidence).toMatchObject({ dueOn: '2022-01-08', overdue: true, closedAt: null });
  expect(b.evidence).toMatchObject({ dueOn: '2022-01-17', overdue: true, closedAt: null });
  expect((await document(id)).overdue).toBe(true);
  await remindPayouts(ctx.sql, ctx.config.timezone, new Date());
  await remindPayouts(ctx.sql, ctx.config.timezone, new Date());
  expect(await ctx.sql`SELECT staff_id FROM oa_notifications WHERE ref_type='gf_payout_task' AND ref_id=${a.id}`).toHaveLength(3);
  const fill = url(id) + '/payouts/' + a.id + '/evidence';
  const request = { clientKey: randomUUID(), screenshot: okShot('A'), note: '核对原三岗确认，第一笔' };
  expect((await post(fill, request, 'gf_clerk2')).status).toBe(403);
  expect((await post(fill, { ...request, screenshot: { ...okShot(), mime: 'image/jpeg' } })).status).toBe(422);
  expect((await post(fill, { ...request, note: '' })).status).toBe(400);
  expect((await Promise.all([post(fill, request), post(fill, request)])).map((r) => r.status)).toEqual([200, 200]);
  expect((await post(fill, { ...request, note: '另一份说明' })).status).toBe(409);
  const v = await read(url(id));
  expect(v.payouts[0].evidence).toMatchObject({ late: true, escalated: true, overdue: false, note: request.note });
  expect(v.payouts[1].evidence.closedAt).toBeNull();
  const d = await document(id);
  expect(d.status).toBe('special_backfill');
  expect((await api(ctx.app, c('gf_clerk'), 'POST', `/api/gf/docs/${id}/execute`, { version: d.version, step: 'archive' })).body.error.code).toBe('GF_SPECIAL_OPEN');
  expect(await ctx.sql`SELECT id FROM gf_files WHERE owner_type='doc' AND owner_id=${id}`).toHaveLength(1);
  expect((await api(ctx.app, c('gf_clerk2'), 'GET', '/api/gf/files/' + v.payouts[0].evidence.fileId)).status).toBe(403);
  expect((await post(url(id) + '/payouts/' + b.id + '/evidence', { screenshot: okShot('B'), note: '第二笔' })).status).toBe(200);
  const done = await document(id);
  expect(done.status).toBe('completed');
  expect(done.contractDueOn).toBeTruthy();
  expect((await api(ctx.app, c('gf_clerk'), 'POST', `/api/gf/docs/${id}/execute`, { version: done.version, step: 'archive' })).body.error.code).toBe('GF_CONTRACT_OPEN');
  // 两次实付已补证。跨年的合同任务仍然存在，不能沿用该部门办理新特批。
  expect((await post(authPath + '/draft', draftFields(p))).body.error.code).toBe('GF_CONTRACT_DEPT_LOCK');
  expect(await ctx.sql`SELECT 1 FROM gf_contract_tasks WHERE required AND resolved_at IS NULL AND department_id=${p.deptId}`).toHaveLength(1);
});
