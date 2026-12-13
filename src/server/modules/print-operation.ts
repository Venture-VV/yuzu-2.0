import { createHash } from 'node:crypto';
import { z } from 'zod';
import { conflict } from '../lib/errors';

export const publicationFields = { clientKey: z.uuid(), cancel: z.boolean().optional() };
type Request = { clientKey: string; version: number; cancel?: boolean };
type RecordVersion = { version: number; operation?: { key: string; hash: string; cancelled: boolean } };

// 同一门店和模板（或商品）的写入都在 saveRuleSetting 的锁内。
// 作废也消耗原版本，迟到的相同请求无法再改动发布状态。
export function applyPublication<T extends RecordVersion>(before: T, request: Request, change: () => T): T {
  const { clientKey, cancel, ...body } = request;
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  if (before.operation?.key === clientKey) {
    if (before.operation.hash !== hash) throw conflict('VERSION_CONFLICT', '操作编号对应的内容不同，请核对当前版本');
    return before;
  }
  if (before.version !== request.version) throw conflict('VERSION_CONFLICT', '资料已有更新，请重新载入核对当前版本');
  return { ...(cancel ? before : change()), version: before.version + 1, operation: { key: clientKey, hash, cancelled: !!cancel } };
}
