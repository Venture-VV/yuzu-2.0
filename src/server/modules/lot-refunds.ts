// 临时替身：合入 B2 时整份用 B 线的。
import { businessDateOf } from '@shared/business-date';
import type { PaymentMethod } from '@shared/labels';
import type { LotRefundPlan, LotRefundPolicy } from '@shared/lot-refunds';
import type { RefundRoute } from '@shared/member-refunds';
import type { Db, Tx } from '../db';
import type { Deps, OpContext } from '../lib/context';
import { nextDocNo } from '../lib/tx';
import { takeForRefund } from './bonus';
import { memberRefundPlan } from './member-refunds';
import { loadSettings } from './settings';
import { applyBalance, lockMember } from './wallet-core';

export const refundPolicyOf = (s: { walletRefundPolicy: Partial<LotRefundPolicy> }): LotRefundPolicy => ({
  approvalLimit: 500_000,
  approvalDays: 30,
  routeDays: { wechat: 365 },
  invoice: 'hold',
  ...s.walletRefundPolicy,
});

export async function planLotRefund(
  db: Db,
  deps: Deps,
  memberId: number,
  o: { mode: 'latest' | 'all'; reasonName: string },
  _x: { at: Date; requestId?: number; policy?: LotRefundPolicy },
): Promise<LotRefundPlan> {
  const p = await memberRefundPlan({ ...deps, sql: db as Deps['sql'] }, memberId, undefined);
  const lines = o.mode === 'latest' ? p.lines.slice(0, 1) : p.lines;
  const src = (id: number) => p.sources.find((s) => s.id === id)!;
  return {
    mode: o.mode,
    reasonKind: 'customer',
    reasonName: o.reasonName,
    lots: lines.map((l) => ({
      lotId: l.id,
      rechargeId: l.source === 'recharge' ? l.id : null,
      docNo: l.docNo,
      date: l.date,
      paid: src(l.id).amount,
      spent: src(l.id).amount - l.amount,
      out: l.amount,
      converted: 0,
      clawback: 0,
      bonusVoid: 0,
    })),
    lines: lines.map((l) => ({ ...l, rechargedOn: l.source === 'recharge' ? l.date : null })),
    out: lines.reduce((s, l) => s + l.amount, 0),
    converted: 0,
    clawback: 0,
    bonusVoid: 0,
    blocked: p.blocked,
  };
}

export async function createLotRefundTx(
  tx: Tx,
  deps: Deps,
  o: {
    memberId: number;
    input: {
      mode: 'latest' | 'all';
      reasonName: string;
      note: string;
      expectedOut: number;
      clientKey: string;
      requestHash: string;
      lines?: { source: 'recharge' | 'opening' | 'merge'; id: number; method: PaymentMethod; amount: number; ref: string; route: RefundRoute }[];
      transfer?: { ref: string };
    };
    approval: { approverId: number; approverName: string };
    requestId: number | null;
    policy?: LotRefundPolicy;
    shiftId: number | null;
    ctx: OpContext;
    at: Date;
  },
): Promise<number> {
  const plan = await planLotRefund(tx, deps, o.memberId, o.input, { at: o.at });
  const date = businessDateOf(o.at, deps.config.timezone, (await loadSettings(tx)).businessDayStartHour);
  const no = await nextDocNo(tx, 'member_refund', 'TC', date);
  const m = await lockMember(tx, o.memberId);
  const bonus = m.principalBalance === plan.out ? m.bonusBalance : 0;
  const [r] = await tx<{ id: number }[]>`
    INSERT INTO member_refunds (refund_no, member_id, principal, bonus, reason, operator_id, approved_by, shift_id, business_date, created_at, client_key, request_hash)
    VALUES (${no}, ${o.memberId}, ${plan.out}, ${bonus}, ${o.input.reasonName}, ${o.ctx.actor.id}, ${o.approval.approverId}, ${o.shiftId}, ${date}, ${o.at}, ${o.input.clientKey}, ${o.input.requestHash}) RETURNING id`;
  const id = Number(r!.id);
  for (const l of plan.lines) {
    const t = o.input.transfer;
    const g = o.input.lines?.find((x) => x.source === l.source && x.id === l.id);
    await tx`INSERT INTO member_refund_lines (refund_id, source, recharge_id, opening_id, member_merge_id, method, amount, ref, route)
      VALUES (${id}, ${l.source}, ${l.source === 'recharge' ? l.id : null}, ${l.source === 'opening' ? l.id : null}, ${l.source === 'merge' ? l.id : null},
              ${t ? 'other' : g!.method}, ${l.amount}, ${t ? t.ref : g!.ref}, 'manual')`;
  }
  await applyBalance(tx, m, { principal: -plan.out, bonus: -bonus }, { entryType: 'refund', docNo: no, memberRefundId: id, businessDate: date, operatorId: o.ctx.actor.id, at: o.at });
  await takeForRefund(tx, { memberId: o.memberId, refundId: id, amount: bonus, rechargeIds: [], at: o.at });
  return id;
}
