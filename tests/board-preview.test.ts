import { afterAll, beforeAll, expect, it } from 'vitest';
import { api, setup, type TestContext } from './helpers';
import { buildXlsx } from '../src/server/lib/xlsx';
const url = '/api/erp/revenue/board-preview';
let ctx: TestContext;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => ctx.close());
it('单店预检拒绝无权账号、错店和未来日期。关停营业数据后同样拦截', async () => {
  const me = (await api(ctx.app, ctx.owner, 'GET', '/api/auth/me')).body;
  const xlsxBase64 = buildXlsx({
    name: '示例',
    columns: ['营业日', '手牌号', '订单号', '项目名称', '销售收入', '优惠', '销售金额', '门店编码'].map((header) => ({ header })),
    rows: [[me.today, '0001', 'TEST-A', '示例项目', 10, 2, 12, me.store.code]],
  }).toString('base64');
  const input = { businessDate: me.today, storeId: me.store.id, xlsxBase64 };
  expect((await api(ctx.app, null, 'POST', url, input)).status).toBe(401);
  expect((await api(ctx.app, ctx.clerk, 'POST', url, input)).status).toBe(403);
  expect((await api(ctx.app, ctx.owner, 'POST', url, { ...input, storeId: me.store.id + 1 })).status).toBe(403);
  expect((await api(ctx.app, ctx.owner, 'POST', url, { ...input, businessDate: '9999-12-31' })).status).toBe(400);
  expect((await api(ctx.app, ctx.owner, 'POST', url, { ...input, businessDate: '2026-02-30' })).status).toBe(400);
  expect((await api(ctx.app, ctx.owner, 'POST', url, { ...input, xlsxBase64: 'dGVzdA==' })).status).toBe(422);
  const result = await api(ctx.app, ctx.owner, 'POST', url, input);
  expect(result.status).toBe(200);
  expect(result.body).toMatchObject({ revenue: 1000, storeMatched: true, visits: 1, orders: 1 });
  expect(JSON.stringify(result.body)).not.toContain('TEST-A');
  expect((await api(ctx.app, ctx.owner, 'POST', url, input)).body).toEqual(result.body);
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/erp/modules', { modules: { revenue: false } })).status).toBe(200);
  expect((await api(ctx.app, ctx.owner, 'POST', url, input)).status).toBe(403);
});
