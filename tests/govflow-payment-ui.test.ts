// 用合成接口返回值渲染页面。无需访问真实浏览器、微信或银行。
import { randomUUID } from 'node:crypto';
import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { PaymentPanel, PaymentsPanel } from '../src/client/features/govflow/PaymentPages';
import { SessionProvider } from '../src/client/lib/session';
import type { SessionInfo } from '../src/shared/types';
import { api, setup, type TestContext } from './helpers';
import { act, setupPeople, okShot, type People } from './govflow-helpers';
import { authPath, numberA, payeeName, wechatAuthority } from './govflow-emergency-helpers';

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
async function get(user: string, path: string) {
  const r = await api(ctx.app, p.cookies[user]!, 'GET', path);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
}
async function render(user: string, id?: number) {
  const client = new QueryClient();
  let panel: ReactElement;
  if (id) {
    const doc = await get(user, `/api/gf/docs/${id}`);
    client.setQueryData(['gf', 'payment', doc.id, doc.version], await get(user, `/api/gf/payments/${id}`));
    panel = h(PaymentPanel, { doc, onDone: () => {} });
  } else {
    client.setQueryData(['gf', 'payment-authorizations'], await get(user, authPath));
    panel = h(PaymentsPanel, { meta: await get(user, '/api/gf/meta') });
  }
  const value = { staff: { id: p.ids[user] }, store: { id: 1 } } as SessionInfo;
  try {
    const html = renderToStaticMarkup(h(QueryClientProvider, { client }, h(MemoryRouter, {}, h(SessionProvider, { value, children: panel }))));
    expect(html).not.toContain(numberA);
    return html;
  } finally {
    client.clear();
  }
}
it('14、40 付款页展示原事项，出纳执行，经办人逐笔补证。仅展示授权账号尾号', async () => {
  const source = await wechatAuthority(ctx, p);
  const main = await render('gf_clerk');
  expect(main).toContain('申请分笔付款');
  expect(main).toContain(source.bizNo);
  expect(main).toContain('合成财总');
  expect(await render('gf_cash')).not.toContain('申请分笔付款');
  const r = await api(ctx.app, p.cookies.gf_clerk!, 'POST', '/api/gf/payments', {
    clientKey: randomUUID(),
    title: '合成付款',
    amountCents: 12345,
    departmentId: p.deptId,
    category: 'service',
    payeeName,
    payeeAccount: numberA,
    authorizationNo: source.bizNo,
    invoice: 'received',
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const id = r.body.docId;
  expect((await act(ctx, p.cookies.gf_cash!, id, 1)).status).toBe(200);
  const cash = await render('gf_cash', id);
  expect(cash).toContain('重新输入收款户名');
  expect(cash).toContain('登记实付');
  const clerk = await render('gf_clerk', id);
  expect(clerk).not.toContain('登记实付');
  expect(clerk).toContain('发起重新授权');
  const first = await api(ctx.app, p.cookies.gf_cash!, 'POST', `/api/gf/payments/${id}/pay`, {
    clientKey: randomUUID(),
    amountCents: 10000,
    bankRef: randomUUID(),
    nameConfirm: payeeName,
    accountConfirm: numberA,
    consentChecked: true,
  });
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  const payout = first.body.payouts[0];
  const after = await render('gf_clerk', id);
  expect(after).toContain(payout.evidence.dueOn);
  expect(after).toContain('本笔 OA 补登说明');
  expect(after).toContain('微信确认登记');
  const cashier = await render('gf_cash', id);
  expect(cashier).toContain('登记实付');
  expect(cashier).toContain('报告退汇');
  expect(cashier).not.toContain('本笔 OA 补登说明');
  const fill = await api(ctx.app, p.cookies.gf_clerk!, 'POST', `/api/gf/payments/${id}/payouts/${payout.id}/evidence`, { clientKey: randomUUID(), note: '合成分笔核对', screenshot: okShot() });
  expect(fill.status, JSON.stringify(fill.body)).toBe(200);
  const filled = await render('gf_clerk', id);
  expect(filled).toContain('查看本笔截图');
  expect(filled).toContain('合成分笔核对');
  expect(filled).not.toContain('本笔 OA 补登说明');
});
