// 防并发第一期 · 付款冲突（店主 2026-12-22，docs/PENDING_DECISIONS.md BK1–BK8）：一张手牌（一桌）的钱同一时刻只能一处收。
//   · 开始扫码 / 推单（pay-terminal.ts、pay-pos.ts）：先锁住要收的来访（开台），再看有没有别的收款——
//     还在支付中的谁发起的都拦；到账没入账的，别人收的拦，自己分几笔收的不拦（页面带 attachedTxIds 时按它认，自己漏掉的也拦）；
//   · 结账（手牌、桌台，pay-settled.ts）：来访（开台）已锁，还有支付中、到账没入账、又不在这次收款里的拦；值班经理及以上当场授权才放过。
// 两处都先锁同一行再查，两台机器同时点也只有一边看得到「没有别的」。交易一行只读不锁：支付中 → 失败、到账 → 退回只会让冲突变少，
// 新的一笔要先拿来访（开台）锁；反结账把钱放回「没入账」时也锁着来访（开台）。

import { PAYMENT_METHOD_LABELS } from '@shared/labels';
import { formatYuan } from '@shared/money';
import type { Tx } from '../db';
import { conflict } from '../lib/errors';
import { currentStoreId } from '../lib/store-context';

export interface PayTarget {
  visitIds: readonly number[];
  tableSessionIds: readonly number[];
}

interface OpenTx {
  id: number;
  provider: 'wechat' | 'alipay' | 'bank_card';
  amountCents: number;
  status: 'paying' | 'paid';
  staffId: number;
  staffName: string;
}

/** 这几张手牌（几桌）还没了结的收款：支付中，或到账了没入账、没全退 */
export const openTxsOf = (tx: Tx, t: PayTarget) => tx<OpenTx[]>`
  SELECT p.id, p.provider, (p.amount_cents - p.refund_cents) AS amount_cents, p.status, p.staff_id, s.display_name AS staff_name
  FROM pay_transactions p JOIN staff s ON s.id = p.staff_id
  WHERE p.purpose = 'checkout' AND (p.status = 'paying' OR (p.status = 'paid' AND p.consumed_kind IS NULL AND p.refund_cents < p.amount_cents))
    AND (p.visit_ids && ${[...t.visitIds]}::bigint[] OR p.table_session_ids && ${[...t.tableSessionIds]}::bigint[])
  ORDER BY p.id`;

export const textOf = (r: OpenTx) => `${r.staffName} 的${PAYMENT_METHOD_LABELS[r.provider]} ${formatYuan(Number(r.amountCents))}（${r.status === 'paying' ? '还在支付中' : '到账了没入账'}）`;
export const detailsOf = (rows: readonly OpenTx[]) => ({ txs: rows.map((r) => ({ id: Number(r.id), status: r.status, amountCents: Number(r.amountCents), staffName: r.staffName })) });

/** 开始收款：锁住要收的来访（开台）并核对还没结。排在班次之后（与结账同一个方向：班次 → 来访 / 开台） */
export async function lockPayTarget(tx: Tx, t: PayTarget, again: string): Promise<void> {
  if (t.visitIds.length) {
    const rows = await tx<{ status: string }[]>`
      SELECT status FROM visits WHERE id IN ${tx([...t.visitIds])} AND store_id = ${currentStoreId()} ORDER BY id FOR NO KEY UPDATE`;
    if (rows.length !== t.visitIds.length || rows.some((r) => r.status !== 'open')) throw conflict('VISIT_CLOSED', `要收款的手牌有的已经结过账或不在店，请刷新后${again}`);
  }
  if (t.tableSessionIds.length) {
    const rows = await tx<{ status: string }[]>`
      SELECT status FROM table_sessions WHERE id IN ${tx([...t.tableSessionIds])} AND store_id = ${currentStoreId()} ORDER BY id FOR NO KEY UPDATE`;
    if (rows.length !== t.tableSessionIds.length || rows.some((r) => r.status !== 'open')) throw conflict('TABLE_CLOSED', `要收款的桌台有的已经结过账，请刷新后${again}`);
  }
}

/** 开始收款：已有别的收款就拦（调用方先 lockPayTarget） */
export async function assertNoPayConflict(tx: Tx, t: PayTarget, a: { actorId: number; attachedTxIds?: readonly number[] }): Promise<void> {
  if (!t.visitIds.length && !t.tableSessionIds.length) return;
  const rows = (await openTxsOf(tx, t)).filter((r) => {
    if (r.status === 'paying') return true;
    return a.attachedTxIds ? !a.attachedTxIds.includes(Number(r.id)) : Number(r.staffId) !== a.actorId;
  });
  if (!rows.length) return;
  const paying = rows.some((r) => r.status === 'paying');
  throw conflict(
    'PAY_TX_CONFLICT',
    `没有收款：这${t.visitIds.length ? '张手牌' : '一桌'}已有${rows.map(textOf).join('、')}。${paying ? '等它有结果，或由收款的人先撤销；' : ''}到账的先接上用掉或退回客人，再收下一笔，免得客人付两次`,
    detailsOf(rows),
  );
}
