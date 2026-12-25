// 「同一操作编号只办成一次」的共用写法：会员、券、报销、采购、成本卡……的登记都是这一套，步骤只在这里写一遍。
//   · 找原来那笔：编号记在 idempotency_keys 的用 doneRef，记在业务自己那张表（client_key、request_hash 两列）的用 hashedRef。
//     同一编号、同样内容返回原来那一行的编号，内容不同一律拒绝；
//   · openOp：事务开头那几步——限时 → 取编号的咨询锁（与「确认作废」串行）→ 办成过的返回原来那笔 → 作废过的拒绝；
//   · submitOnce：整笔提交。同一编号并发提交时，后到的一笔撞上唯一约束，按先到的那笔返回。
// 收款、退款、扣储值、反结账的几条路径各自照模块的锁顺序手写，不用这里的（docs/LOCKING.md）。

import { isUniqueViolation, type Db, type Sql, type Tx } from '../db';
import { conflict } from './errors';
import { isFenced, lockOpKey, type FencedOp } from './fences';
import { setTxTimeouts } from './tx';

/** 确认作废过的编号，原请求晚到时整笔拒绝 */
export const opAbandoned = () => conflict('OP_ABANDONED', '这笔已确认作废，没有登记；如仍需办理，请重新填写后提交');

/** 编号记在 idempotency_keys 里的：查到返回那一行的编号；类型、内容（给了 staffId 时还有经办人）对不上的拒绝 */
export async function doneRef(db: Db, op: { key: string; type: FencedOp; requestHash: string; staffId?: number }, mismatch: string): Promise<number | null> {
  const [done] = await db<{ opType: string; requestHash: string; staffId: number; refId: number }[]>`
    SELECT op_type, request_hash, staff_id, ref_id FROM idempotency_keys WHERE key = ${op.key}`;
  if (!done) return null;
  if (done.opType !== op.type || done.requestHash !== op.requestHash || (op.staffId !== undefined && Number(done.staffId) !== op.staffId)) {
    throw conflict('IDEMPOTENCY_CONFLICT', mismatch);
  }
  return Number(done.refId);
}

export interface HashedRow {
  id: number;
  requestHash: string | null;
}

/** 编号记在业务自己那张表上的：rows 是按编号查的 id、request_hash；查到返回那一行的编号，内容不同的拒绝 */
export async function hashedRef(rows: PromiseLike<readonly HashedRow[]>, requestHash: string, mismatch: string): Promise<number | null> {
  const [done] = await rows;
  if (!done) return null;
  if (done.requestHash !== requestHash) throw conflict('IDEMPOTENCY_CONFLICT', mismatch);
  return Number(done.id);
}

/** 写入事务的开头：返回原来那笔（调用方直接回原结果），没有返回 null，接着往下写 */
export async function openOp<T>(tx: Tx, key: string, type: FencedOp, find: (db: Db) => Promise<T | null>): Promise<T | null> {
  await setTxTimeouts(tx);
  await lockOpKey(tx, key);
  const prior = await find(tx);
  if (prior === null && (await isFenced(tx, key, [type]))) throw opAbandoned();
  return prior;
}

/** 同一编号并发提交：后到的一笔撞上编号的唯一约束时，按先到的那笔返回；别的错照抛 */
export async function replayOnClash<T, P>(run: Promise<T>, unique: readonly string[], find: () => Promise<P | null>): Promise<T | P> {
  try {
    return await run;
  } catch (error) {
    const prior = unique.some((c) => isUniqueViolation(error, c)) ? await find() : null;
    if (prior === null) throw error;
    return prior;
  }
}

/** 整笔提交：办成过的返回原来那笔（replayed），没有就在同一个事务里 create */
export async function submitOnce<T>(
  sql: Sql,
  op: { key: string; type: FencedOp; find: (db: Db) => Promise<T | null>; unique?: readonly string[] },
  create: (tx: Tx) => Promise<T>,
): Promise<{ id: T; replayed: boolean }> {
  const run = sql.begin(async (tx) => {
    const prior = await openOp(tx, op.key, op.type, op.find);
    return prior !== null ? { id: prior, replayed: true } : { id: await create(tx), replayed: false };
  });
  const again = async () => {
    const prior = await op.find(sql);
    return prior === null ? null : { id: prior, replayed: true };
  };
  return replayOnClash(run as Promise<{ id: T; replayed: boolean }>, op.unique ?? [], again);
}
