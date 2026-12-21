import type { Db, Tx } from '../../db';
import { writeAudit } from '../../lib/audit';
import { conflict } from '../../lib/errors';
import { hashRequest } from '../../lib/idempotency';
import { currentStoreId } from '../../lib/store-context';

export type PaymentEvent = 'oa' | 'wechat' | 'verify' | 'reserve' | 'invalidate' | 'reauthorize' | 'grant' | 'pay' | 'evidence' | 'return';

export async function lockPaymentKey(tx: Tx, key: string) {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`gf_payment_op:${key}`},0))`;
}

export async function replayEvent(tx: Tx, key: string, staffId: number, kind: PaymentEvent, input: unknown) {
  await lockPaymentKey(tx, key);
  return priorEvent(tx, key, staffId, kind, input);
}

export async function priorEvent(db: Db, key: string, staffId: number, kind: PaymentEvent, input: unknown) {
  const [row] = await db<
    { docId: number; requestHash: string; kind: string; staffId: number; storeId: number }[]
  >`SELECT doc_id, request_hash, kind, staff_id, store_id FROM gf_payment_events WHERE client_key=${key}`;
  if (!row) return null;
  if (row.requestHash !== hashRequest(input) || row.staffId !== staffId || row.kind !== kind || row.storeId !== currentStoreId())
    throw conflict('IDEMPOTENCY_CONFLICT', '操作编号已用于其他付款操作，请核对原单');
  return row.docId;
}

export async function recordEvent(
  tx: Tx,
  docId: number,
  staffId: number,
  kind: PaymentEvent,
  detail: Record<string, unknown>,
  opts: { key?: string; input?: unknown; flowId?: number; payoutId?: number; ip?: string; storeId?: number } = {},
) {
  await tx`INSERT INTO gf_payment_events(store_id,doc_id,kind,staff_id,client_key,request_hash,flow_id,payout_id,detail)
    VALUES (${opts.storeId ?? currentStoreId()},${docId},${kind},${staffId},${opts.key ?? null},${opts.key ? hashRequest(opts.input) : null},${opts.flowId ?? null},${opts.payoutId ?? null},${tx.json(detail as never)})`;
  await writeAudit(tx, {
    staffId,
    action: 'gf_payment',
    targetType: 'gf_doc',
    targetId: docId,
    ip: opts.ip,
    detail: {
      op: kind,
      flowId: opts.flowId ?? null,
      payoutId: opts.payoutId ?? null,
      amountCents: detail.amountCents ?? null,
      reason: detail.reason ?? null,
      bankRef: detail.bankRef ?? null,
      account: detail.account ?? null,
      previous: detail.previous ?? null,
    },
  });
}

// 锁住原授权后另起一条 SQL 读最新承诺，避免等待行锁前取得的快照漏掉并发分付。
// 退回仍占，撤回/驳回只释放未执行部分。重新授权被拒的原承诺保留。
export async function commitments(db: Db, sourceId: number) {
  const rows = await db<{ id: number; bizNo: string; paid: number; committed: number; active: boolean }[]>`
    SELECT d.id,d.biz_no,coalesce((SELECT sum(amount_cents) FROM gf_payouts WHERE doc_id=d.id),0)::bigint AS paid,
    (e.detail->>'amountCents')::bigint AS committed, d.withdrawn_at IS NULL AND (
      EXISTS (SELECT FROM gf_flows f WHERE f.doc_id=d.id AND f.status='approved') OR
      (SELECT status FROM gf_flows f WHERE f.doc_id=d.id ORDER BY f.round DESC LIMIT 1) IS DISTINCT FROM 'rejected') AS active
    FROM gf_payment_events e JOIN gf_flows source ON source.id=e.flow_id JOIN gf_docs d ON d.id=e.doc_id
    WHERE source.doc_id=${sourceId} AND e.kind='reserve' ORDER BY d.id`;
  return {
    payments: rows.map(({ id, bizNo }) => ({ id, bizNo })),
    paidCents: rows.reduce((sum, r) => sum + r.paid, 0),
    pendingCents: rows.reduce((sum, r) => sum + (r.active ? Math.max(0, r.committed - r.paid) : 0), 0),
  };
}
