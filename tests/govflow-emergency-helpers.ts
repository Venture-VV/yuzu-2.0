import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { PAYMENT_SEATS } from '../src/shared/govflow-payment';
import type { People } from './govflow-helpers';
import { api, type TestContext } from './helpers';

export const authPath = '/api/gf/payment-authorizations';
export const payeeName = '合成抢修队';
export const numberA = '6222777788889999';
export const consent = (p: People) =>
  PAYMENT_SEATS.map((seat, i) => ({
    seat,
    staffId: p.ids[['gf_head', 'gf_chief', 'gf_cfo'][i]!]!,
    opinion: 'agree',
    at: new Date(Date.now() - (3 - i) * 60000).toISOString(),
  }));
export const draftFields = (p: People, payeeAccount = numberA) => ({
  title: '合成付款',
  departmentId: p.deptId,
  amountCents: 2_000_000,
  reason: '合成设备抢修',
  category: 'service',
  payeeAccount,
  payeeName,
});
export async function emergencyDraft(ctx: TestContext, p: People, payeeAccount = numberA, extra: Record<string, unknown> = {}) {
  const r = await api(ctx.app, p.cookies.gf_clerk!, 'POST', authPath + '/draft', { clientKey: randomUUID(), ...draftFields(p, payeeAccount), ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { id: number; bizNo: string };
}
export const verifyFields = (bizNo: string, accountConfirm = numberA) => ({ channel: 'verify', bizNo, nameConfirm: payeeName, accountConfirm, amountCents: 2_000_000, consentChecked: true });
export async function wechatAuthority(ctx: TestContext, p: People, payeeAccount = numberA) {
  const doc = await emergencyDraft(ctx, p, payeeAccount);
  const r = await api(ctx.app, p.cookies.gf_clerk!, 'POST', authPath, { clientKey: randomUUID(), bizNo: doc.bizNo, channel: 'wechat', confirmations: consent(p) });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  const verified = await api(ctx.app, p.cookies.gf_cash!, 'POST', authPath, { clientKey: randomUUID(), ...verifyFields(doc.bizNo, payeeAccount) });
  expect(verified.status, JSON.stringify(verified.body)).toBe(200);
  return doc;
}
