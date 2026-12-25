// ERP 写入的操作编号（走「结果待确认」的那一类）：取编号的咨询锁（与「确认作废」串行）→ 确认作废过的拒绝 → 查有没有同一编号的结果。
// 同一编号、同一个人、同样内容：返回原来那一行的编号，调用方直接回原结果，不再核对之后会变的状态；内容不同一律拒绝。

import type { Tx } from '../db';
import { conflict } from './errors';
import { assertNotFenced, type FencedOp } from './fences';

const abandoned = () => conflict('OP_ABANDONED', '这笔已确认作废，没有登记；如仍需办理，请重新填写后提交');

export interface ErpOpKey {
  key: string;
  type: FencedOp;
  requestHash: string;
  staffId: number;
}

/** 这个编号已经做成过：返回那一行的编号；没有返回 null（锁拿到事务结束，写完要调 saveErpOp） */
export async function findErpOp(tx: Tx, op: ErpOpKey): Promise<number | null> {
  await assertNotFenced(tx, op.key, op.type, abandoned);
  const [done] = await tx<{ opType: string; requestHash: string; staffId: number; refId: number }[]>`
    SELECT op_type, request_hash, staff_id, ref_id FROM idempotency_keys WHERE key = ${op.key}`;
  if (!done) return null;
  if (done.opType !== op.type || done.requestHash !== op.requestHash || Number(done.staffId) !== op.staffId) {
    throw conflict('IDEMPOTENCY_CONFLICT', '这个操作编号已用于另一笔内容不同的操作，请刷新页面后重新填写');
  }
  return Number(done.refId);
}

export async function saveErpOp(tx: Tx, op: ErpOpKey, refId: number): Promise<void> {
  await tx`INSERT INTO idempotency_keys (key, op_type, request_hash, ref_id, staff_id) VALUES (${op.key}, ${op.type}, ${op.requestHash}, ${refId}, ${op.staffId})`;
}
