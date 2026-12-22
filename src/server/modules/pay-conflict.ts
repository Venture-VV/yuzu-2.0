// 防并发第一期 · 付款冲突（店主 2026-12-22，docs/PENDING_DECISIONS.md BK1–BK8）：一张手牌（一桌）的钱同一时刻只能一处收。
//   · 开始扫码 / 推单（pay-terminal.ts、pay-pos.ts）：先锁住要收的来访（开台），再看有没有别的收款——
//     还在支付中的谁发起的都拦；到账没入账的，别人收的拦，自己分几笔收的不拦（页面带 attachedTxIds 时按它认，自己漏掉的也拦）；
//   · 结账（手牌、桌台）：来访（开台）已锁，还有支付中、到账没入账、又不在这次收款里的拦；值班经理及以上当场授权才放过。
// 两处都先锁同一行再查，两台机器同时点也只有一边看得到「没有别的」。交易一行只读不锁：支付中 → 失败、到账 → 退回只会让冲突变少，
// 新的一笔要先拿来访（开台）锁；反结账把钱放回「没入账」时也锁着来访（开台）。

import { PAYMENT_METHOD_LABELS } from '@shared/labels';
import { formatYuan } from '@shared/money';
import type { Actor } from '../lib/context';
import type { Tx } from '../db';
import { writeAudit } from '../lib/audit';
import { conflict } from '../lib/errors';
import { currentStoreId } from '../lib/store-context';
import { consumePayConflictGrant } from '../auth/grants';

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
const openTxsOf = (tx: Tx, t: PayTarget) => tx<OpenTx[]>`
  SELECT p.id, p.provider, (p.amount_cents - p.refund_cents) AS amount_cents, p.status, p.staff_id, s.display_name AS staff_name
  FROM pay_transactions p JOIN staff s ON s.id = p.staff_id
  WHERE p.purpose = 'checkout' AND (p.status = 'paying' OR (p.status = 'paid' AND p.consumed_kind IS NULL AND p.refund_cents < p.amount_cents))
    AND (p.visit_ids && ${[...t.visitIds]}::bigint[] OR p.table_session_ids && ${[...t.tableSessionIds]}::bigint[])
  ORDER BY p.id`;

const textOf = (r: OpenTx) => `${r.staffName} 的${PAYMENT_METHOD_LABELS[r.provider]} ${formatYuan(Number(r.amountCents))}（${r.status === 'paying' ? '还在支付中' : '到账了没入账'}）`;
const detailsOf = (rows: readonly OpenTx[]) => ({ txs: rows.map((r) => ({ id: Number(r.id), status: r.status, amountCents: Number(r.amountCents), staffName: r.staffName })) });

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

/**
 * 结账：来访（开台）已锁。还有没了结、又没写进这次收款的就拦；带了当场授权的核销后放过、记审计。
 * 放过的钱照旧留在「扫码收款待处理」里，要另外退回客人
 */
export async function assertPaySettled(tx: Tx, t: PayTarget, a: { usedTxIds: readonly number[]; grantId?: string; actor: Actor; key: string }): Promise<void> {
  const rows = (await openTxsOf(tx, t)).filter((r) => !a.usedTxIds.includes(Number(r.id)));
  if (!rows.length) return;
  if (!a.grantId) {
    throw conflict('PAY_TX_PENDING', `没有结账：还有${rows.map(textOf).join('、')}没处理。到账的先接上用掉或退回客人，支付中的等结果或撤销；特殊情况请值班经理授权`, detailsOf(rows));
  }
  const txIds = rows.map((r) => Number(r.id));
  const g = await consumePayConflictGrant(tx, { grantId: a.grantId, actor: a.actor, txIds, visitIds: t.visitIds, tableSessionIds: t.tableSessionIds, usedRef: `checkout:${a.key}` });
  await writeAudit(tx, {
    staffId: a.actor.id,
    action: 'pay_terminal',
    targetType: 'pay_transaction',
    targetId: txIds[0]!,
    detail: {
      op: 'conflict_pass',
      txIds,
      visitIds: [...t.visitIds],
      tableSessionIds: [...t.tableSessionIds],
      checkoutKey: a.key,
      reason: g.reason,
      approverId: g.approverId,
      approverName: g.approverName,
    },
  });
}
