import { createHash } from 'node:crypto';
import { z } from 'zod';
import { conflict } from '../lib/errors';

export const publicationFields = { clientKey: z.uuid(), cancel: z.boolean().optional() };
type Request = { clientKey: string; version: number; cancel?: boolean };
type RecordVersion = { version: number; operation?: { key: string; hash: string; cancelled: boolean } };

// 同一门店和模板（或商品）的写入都在 saveRuleSetting 的锁内。
// 作废也消耗原版本，迟到的相同请求无法再改动发布状态。
export function applyPublication<T extends RecordVersion>(before: T, request: Request, change: () => T): T {
  const operation = publicationOp(before, request);
  if (!operation) return before;
  return { ...(operation.cancelled ? before : change()), version: before.version + 1, operation };
}

/**
 * 核对操作编号与版本（锁里调用）：同一编号、同一内容的原样重提返回 null（调用方回原结果、不再写）；
 * 同一编号换了内容、版本对不上的拒绝；可以做的返回这次要记下的操作（cancelled 为作废：只推进版本、不改内容）。
 * 饮品资料批量导入（drink-card-import.ts）要在锁里先核对、再读表算要写什么，用这一步，不用 applyPublication 的同步回调。
 */
export function publicationOp(before: RecordVersion, request: Request): NonNullable<RecordVersion['operation']> | null {
  const { clientKey, cancel, ...body } = request;
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  if (before.operation?.key === clientKey) {
    if (before.operation.hash !== hash) throw conflict('VERSION_CONFLICT', '操作编号对应的内容不同，请核对当前版本');
    return null;
  }
  if (before.version !== request.version) throw conflict('VERSION_CONFLICT', '资料已有更新，请重新载入核对当前版本');
  return { key: clientKey, hash, cancelled: !!cancel };
}
