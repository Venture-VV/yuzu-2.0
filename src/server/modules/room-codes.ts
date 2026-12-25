// 价格表上的房号怎么认（JG55，docs/ROOM_PRICE_TABLE.md 第 3 节）：改房号、价格表导入、《房间列表》导入都用这一份——
// 设了床位号的认床位号，没设的认空间编码；只认本店（编码按店唯一，迁移 154；床位号不与编码重复，迁移 773）。
import type { Db } from '../db';
import { currentStoreId } from '../lib/store-context';

/** 写了这些房号的本店空间：查 spaces（不起别名）时接在 WHERE 后面；停用、删了的也算，要不要由调用方再加条件 */
export const roomNoIn = (db: Db, codes: readonly string[]) => db`store_id = ${currentStoreId()} AND coalesce(bed_no, code) IN ${db([...codes])}`;

/** 要新建的房号里，恰好是某张床位空间编码的（那张床位另设了床位号）：空间编码 → 床位号。照写会撞上空间编码唯一索引，导入回 500 */
export async function bedCodesTaken(db: Db, codes: readonly string[]): Promise<Map<string, string>> {
  if (!codes.length) return new Map();
  const rows = await db<{ code: string; bedNo: string }[]>`
    SELECT code, bed_no FROM spaces WHERE store_id = ${currentStoreId()} AND bed_no IS NOT NULL AND code IN ${db([...codes])} ORDER BY code`;
  return new Map(rows.map((r) => [r.code, r.bedNo]));
}

export const bedCodeReason = (code: string, bedNo: string) => `房号 ${code} 是床位「${bedNo}」的空间编码（这张床位按床位号 ${bedNo} 认）：要的是这张床位就写 ${bedNo}，新建的房换一个房号`;
