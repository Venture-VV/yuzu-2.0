import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { api, type TestContext } from './helpers';
import { act, type People } from './govflow-helpers';
import { consent, numberA, payeeName } from './govflow-emergency-helpers';
export function paymentFixture(context: () => TestContext, people: () => People) {
  const c = (name: string) => people().cookies[name]!;
  const post = (url: string, body: Record<string, unknown>, user = 'gf_clerk') => api(context().app, c(user), 'POST', url, { clientKey: randomUUID(), ...body });
  const read = async (url: string, user = 'gf_clerk') => (await api(context().app, c(user), 'GET', url)).body;
  const document = (id: number) => read(`/api/gf/docs/${id}`);
  const wx = (bizNo: string) => ({ channel: 'wechat', bizNo, confirmations: consent(people()) });
  const apply = (authorizationNo: string, amountCents = 30000, extra: Record<string, unknown> = {}) =>
    post('/api/gf/payments', {
      title: '合成付款',
      departmentId: people().deptId,
      category: 'service',
      payeeName,
      payeeAccount: numberA,
      invoice: 'received',
      authorizationNo,
      amountCents,
      ...extra,
    });
  const url = (id: number) => `/api/gf/payments/${id}`;
  const payout = (id: number, amountCents: number, extra: Record<string, unknown> = {}) =>
    post(
      url(id) + '/pay',
      {
        bankRef: randomUUID(),
        accountConfirm: numberA,
        nameConfirm: payeeName,
        consentChecked: true,
        amountCents,
        ...extra,
      },
      'gf_cash',
    );
  async function payment(bizNo: string, amountCents = 30000) {
    const r = await apply(bizNo, amountCents);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const id: number = r.body.docId;
    const cash = await act(context(), c('gf_cash'), id, 1);
    expect(cash.status, JSON.stringify(cash.body)).toBe(200);
    return id;
  }

  return { c, post, read, document, wx, apply, url, payout, payment };
}
