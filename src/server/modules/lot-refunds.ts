// 临时替身：合入 B2 时整份用 B 线的。
import { businessDateOf } from '@shared/business-date';
import type { PaymentMethod } from '@shared/labels';
import type { LotRefundPlan, LotRefundPolicy } from '@shared/lot-refunds';
import type { RefundRoute } from '@shared/member-refunds';
import type { Db, Tx } from '../db';
import type { Deps, OpContext } from '../lib/context';
import { nextDocNo } from '../lib/tx';
import { takeForRefund } from './bonus';
import { loadSettings } from './settings';
import { openLots } from './wallet-lots';
import { applyBalance, lockMember } from './wallet-core';

export const refundPolicyOf = (s: { walletRefundPolicy: object }): LotRefundPolicy => ({
  approvalLimit: 500_000,
  approvalDays: 30,
  routeDays: { wechat: 365 },
  invoice: 'hold',
  ...s.walletRefundPolicy,
});

export async function planLotRefund(
  db: Db,
  _deps: Deps,
  memberId: number,
  o: { mode: 'latest' | 'all'; reasonName: string },
  x: { at: Date; requestId?: number; policy?: LotRefundPolicy },
): Promise<LotRefundPlan> {
  const all = (await openLots(db, memberId, x.at)).filter((l) => l.principal > l.bonusUsed);
  const held = all.some((l) => l.held && l.holdRequestId !== (x.requestId ?? null));
  const mine = x.requestId ? all.filter((l) => l.holdRequestId === x.requestId) : o.mode === 'latest' ? all.slice(-1) : all;
  const rc = mine.length
    ? await db<{ id: number; docNo: string; method: PaymentMethod; date: string }[]>`
    SELECT id, doc_no, payment_method AS method, to_char(business_date, 'YYYY-MM-DD') AS date FROM recharges WHERE id IN ${db(mine.map((l) => l.rechargeId ?? 0))}`
    : [];
  const of = (id: number | null) => rc.find((r) => Number(r.id) === id)!;
  const lots = mine.map((l) => {
    const out = l.principal - l.bonusUsed;
    return {
      lotId: l.id,
      rechargeId: l.rechargeId,
      docNo: of(l.rechargeId).docNo,
      date: of(l.rechargeId).date,
      paid: l.startPrincipal,
      spent: l.startPrincipal - out,
      out,
      converted: l.bonusUsed,
      clawback: 0,
      bonusVoid: l.bonus,
    };
  });
  const sum = (k: 'out' | 'converted' | 'bonusVoid') => lots.reduce((s, l) => s + l[k], 0);
  return {
    mode: o.mode,
    reasonKind: 'customer',
    reasonName: o.reasonName,
    lots,
    lines: lots.map((l) => ({ source: 'recharge', id: l.rechargeId!, docNo: l.docNo, date: l.date, method: of(l.rechargeId).method, channel: 'counter', amount: l.out, rechargedOn: l.date })),
    out: sum('out'),
    converted: sum('converted'),
    clawback: 0,
    bonusVoid: sum('bonusVoid'),
    blocked: held ? '这位会员有正在审批的退储值申请' : lots.length ? null : '没有可退的储值',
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
  const plan = await planLotRefund(tx, deps, o.memberId, o.input, { at: o.at, requestId: o.requestId ?? undefined });
  const date = businessDateOf(o.at, deps.config.timezone, (await loadSettings(tx)).businessDayStartHour);
  const no = await nextDocNo(tx, 'member_refund', 'TC', date);
  const m = await lockMember(tx, o.memberId);
  const bonus = plan.bonusVoid;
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
  for (const l of plan.lots) {
    await tx`UPDATE wallet_lots SET principal_left = principal_left - ${l.out}, refunded_at = ${o.at} WHERE id = ${l.lotId}`;
    await tx`INSERT INTO wallet_lot_moves (lot_id, kind, principal_delta, bonus_delta, member_refund_id, created_at) VALUES (${l.lotId}, 'refund', ${-l.out}, ${-l.bonusVoid}, ${id}, ${o.at})`;
  }
  await takeForRefund(tx, { memberId: o.memberId, refundId: id, amount: bonus, rechargeIds: plan.lots.map((l) => l.rechargeId!), at: o.at });
  return id;
}
