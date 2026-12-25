// 带操作编号的写入（走「结果待确认」的那些）：同一编号原样重提返回原来那一次，换了内容拒绝，确认作废过的拒绝。
// 编号记在哪里有两种，各有一套外壳：
//   · 记在 idempotency_keys：claimOp 取编号锁、查做没做成过、核对有没有作废；做完由调用方在同一事务里 saveErpOp 记下。
//     单据表自己还有一列 client_key 的，registerOnce 连事务、撞唯一约束时再查一遍都包在里面；
//   · 只记在自己那张表的 client_key、request_hash 两列：createOnce。
// 编号对不上时说哪句话由各处自己给（页面上看到的是「另一次导入」「另一张调拨单」这种具体说法）。

import { z } from 'zod';
import { isUniqueViolation, type Db, type Sql, type Tx } from '../db';
import type { ErpOpKey } from './erp-op';
import { conflict, forbidden } from './errors';
import { assertNotFenced, lockOpKey, type FencedOp } from './fences';
import { withTx } from './tx';
import { parse } from './validate';

export { saveErpOp } from './erp-op';

const abandoned = () => conflict('OP_ABANDONED', '这笔已确认作废，没有登记；如仍需办理，请重新填写后提交');

export interface OpKey extends Omit<ErpOpKey, 'type'> {
  /** 出入库单、采购单查得回、不能「确认作废」 */
  type: FencedOp | 'inv_doc' | 'purchase_order';
}

/** 编号已经用过时还要核对什么（业务类型与请求摘要一律核对） */
export interface OpMatch {
  /** 对不上时的提示 */
  mismatch: string;
  /** 换过摘要算法的：旧算法的摘要也认 */
  legacyHash?: string;
  /** 别人的编号一样按对不上拒绝 */
  sameStaff?: boolean;
  /** 别人的编号先回 403 和这句话，再核对内容 */
  foreign?: string;
}

/** 这个编号做成过的那一次记下的编号（ref_id）；没用过返回 null，对不上的拒绝 */
export async function findOp(db: Db, op: OpKey, match: OpMatch): Promise<number | null> {
  const [done] = await db<{ opType: string; requestHash: string; refId: number; staffId: number }[]>`
    SELECT op_type, request_hash, ref_id, staff_id FROM idempotency_keys WHERE key = ${op.key}`;
  if (!done) return null;
  const mine = Number(done.staffId) === op.staffId;
  if (match.foreign && !mine) throw forbidden(match.foreign);
  const sameContent = done.requestHash === op.requestHash || done.requestHash === match.legacyHash;
  if (done.opType !== op.type || !sameContent || (match.sameStaff && !mine)) throw conflict('IDEMPOTENCY_CONFLICT', match.mismatch);
  return Number(done.refId);
}

/** 事务里认领一个编号：编号锁（与「确认作废」串行，拿到事务结束）→ 做成过的返回那一次的编号 → 作废过的拒绝 → 没用过返回 null，可以写 */
export async function claimOp(tx: Tx, op: OpKey, match: OpMatch): Promise<number | null> {
  await lockOpKey(tx, op.key);
  const done = await findOp(tx, op, match);
  if (done === null && op.type !== 'inv_doc' && op.type !== 'purchase_order') await assertNotFenced(tx, op.key, op.type, abandoned);
  return done;
}

/** 开事务做一次；并发撞了编号的唯一约束（keys 里的）整笔回滚以后，再查一遍别人那次的结果 */
async function onceTx(
  sql: Sql,
  keys: readonly string[],
  claim: (tx: Tx) => Promise<number | null>,
  find: (db: Db) => Promise<number | null>,
  write: (tx: Tx) => Promise<number>,
): Promise<{ id: number; replayed: boolean }> {
  try {
    return await withTx(sql, async (tx) => {
      const existing = await claim(tx);
      return existing ? { id: existing, replayed: true } : { id: await write(tx), replayed: false };
    });
  } catch (error) {
    const existing = keys.some((k) => isUniqueViolation(error, k)) ? await find(sql) : null;
    if (existing) return { id: existing, replayed: true };
    throw error;
  }
}

/** 登记一张单据：编号记在 idempotency_keys（write 里自己记），单据表另有「表名_client_key_key」唯一约束。write 返回新单据的编号 */
export const registerOnce = (sql: Sql, table: string, op: OpKey, match: OpMatch, write: (tx: Tx) => Promise<number>) =>
  onceTx(
    sql,
    ['idempotency_keys_pkey', `${table}_client_key_key`],
    (tx) => claimOp(tx, op, match),
    (db) => findOp(db, op, match),
    write,
  );

/** 编号只记在自己那张表上的：不能「确认作废」的业务 type 写 null */
export interface OwnKey {
  key: string;
  type: FencedOp | null;
  requestHash: string;
}

/** 编号只记在自己那张表上的新建：表有 client_key（唯一约束叫「表名_client_key_key」）与 request_hash 两列。create 返回新行的编号 */
export async function createOnce(sql: Sql, table: string, op: OwnKey, mismatch: string, create: (tx: Tx) => Promise<number>) {
  const find = async (db: Db) => {
    const [row] = await db<{ id: number; requestHash: string }[]>`SELECT id, request_hash FROM ${db(table)} WHERE client_key = ${op.key}`;
    if (!row) return null;
    if (row.requestHash !== op.requestHash) throw conflict('IDEMPOTENCY_CONFLICT', mismatch);
    return Number(row.id);
  };
  // 先取操作编号的咨询锁（与「确认作废」串行）、确认这笔没有被作废，再查做没做成过
  const claim = async (tx: Tx) => {
    if (op.type) await assertNotFenced(tx, op.key, op.type, abandoned);
    else await lockOpKey(tx, op.key);
    return find(tx);
  };
  return onceTx(sql, [`${table}_client_key_key`], claim, find, create);
}

const KeyParam = z.object({ key: z.uuid() });

/** 「结果待确认」时按操作编号（单据表的 client_key）查回：{ found: true, [name]: 那一张 }，没有回 { found: false } */
export async function foundByKey(sql: Sql, table: string, params: unknown, name: string, load: (id: number) => Promise<unknown>) {
  const { key } = parse(KeyParam, params);
  const [row] = await sql<{ id: number }[]>`SELECT id FROM ${sql(table)} WHERE client_key = ${key}`;
  return row ? { found: true, [name]: await load(row.id) } : { found: false };
}
