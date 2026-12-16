// 房间第 3 批 3d-1（店主 2026-12-15 FJ41、FJ32，docs/ROOM_BILLING_1215.md 第 10 节）：日结「异常与提醒」与每日敏感操作汇总里的房费两类。
//   · 撤销计费（room_fee_revoke）：开始计费以来挂上的房费作废，金额是作废的房费；超过 15 分钟由值班经理及以上撤的写明，
//     店员请值班经理当场授权撤的写授权人（3d-2）；
//   · 房费换付费人（room_fee_payer）：已挂没结的房费转到房里另一位的手牌，金额是转过去的（原牌已经结账、没转的写明，不算）。
// 都从审计日志按营业日取（写入在 room-fee-runs.ts，审计与房间事件同一个事务），只读、按当前门店；经办人带编号（CX71 按经办人分）。
// 3b 合并到 3d-1 之间撤销的那几条审计里没记手牌与来访号：单号空着、说法照样列。

import { FEE_REVOKE_MINUTES } from '@shared/room-center';
import { formatYuan } from '@shared/money';
import type { SettlementAnomaly } from '@shared/types';
import type { Db } from '../db';
import { currentStoreId } from '../lib/store-context';

/** 这个营业日的撤销计费、房费换付费人（按时间排） */
export async function roomFeeSensitiveAnomalies(db: Db, date: string): Promise<SettlementAnomaly[]> {
  const rows = await db<{ action: string; createdAt: string; detail: Record<string, unknown>; staffId: number | null; staffName: string | null }[]>`
    SELECT a.action, a.created_at, a.detail, s.id AS staff_id, s.display_name AS staff_name
    FROM audit_logs a LEFT JOIN staff s ON s.id = a.staff_id
    WHERE a.business_date = ${date} AND a.store_id = ${currentStoreId()} AND a.action IN ('room_fee_revoke', 'room_fee_payer')
    ORDER BY a.created_at, a.id`;
  return rows.map((e) => {
    const d = e.detail;
    const text = (key: string) => (typeof d[key] === 'string' ? (d[key] as string) : '');
    const num = (key: string) => (typeof d[key] === 'number' ? (d[key] as number) : 0);
    const staff = e.staffName ?? '';
    const base = { at: e.createdAt, docNo: text('visitNo') || null, memberName: null, staffId: e.staffId === null ? null : Number(e.staffId), staffName: e.staffName };
    if (e.action === 'room_fee_revoke') {
      const late = d.late === true;
      return {
        ...base,
        kind: 'room_fee_revoke' as const,
        amount: num('amount'),
        description: [
          `${text('room')} 撤销计费（开始计费 ${num('minutes')} 分钟后${late ? `，超过 ${FEE_REVOKE_MINUTES} 分钟` : ''}）`,
          text('tag') ? `房费挂手牌 ${text('tag')}` : '',
          num('amount') > 0 ? `作废房费 ${formatYuan(num('amount'))}` : '没挂房费',
          text('reason'),
          text('approverName') ? `经办 ${staff}，${text('approverName')}当场授权` : `经办 ${staff}`,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    }
    return {
      ...base,
      kind: 'room_fee_payer' as const,
      amount: num('amount'),
      description: [
        `${text('room')} 房费从手牌 ${text('from')} 改挂 ${text('tag')}`,
        num('amount') > 0 ? `转过去 ${formatYuan(num('amount'))}` : '还没挂房费',
        num('kept') > 0 ? `原牌已结账的 ${formatYuan(num('kept'))} 没转` : '',
        text('reason'),
        `经办 ${staff}`,
      ]
        .filter(Boolean)
        .join(' · '),
    };
  });
}
