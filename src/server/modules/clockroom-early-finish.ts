// 技师提前下钟（距项目结束严格超过 5 分钟）推送钟房提醒的共用事务辅助：
//   · 向本店具备「钟房派钟（technician.dispatch）」权限的值班人员发送 OA 站内通知；
//   · 配合 technician_events（detail.earlyFinish = true）驱动钟房页右上角实时弹窗与钟房日志展示。

import { EARLY_FINISH_SOURCE_LABELS, type EarlyFinishSource } from '@shared/clockroom';
import type { Tx } from '../db';
import { notify } from './oa';
import { storeRecipientsFor } from './tech-mobile';

export interface EarlyFinishNoticeInput {
  storeId: number;
  sessionId: number;
  sessionNo: string;
  techNo: string;
  techName: string;
  roomLabel: string | null;
  tagCode: string;
  itemName: string;
  remainingMinutes: number;
  reason: string;
  via: EarlyFinishSource;
}

/** 在下钟同一事务内向钟房值班人员推送提前下钟提醒，返回实际通知到的钟房账号数 */
export async function notifyEarlyFinishClockroomTx(tx: Tx, info: EarlyFinishNoticeInput): Promise<number> {
  const recipients = await storeRecipientsFor(tx, info.storeId, 'technician.dispatch');
  if (recipients.length === 0) return 0;
  const viaLabel = EARLY_FINISH_SOURCE_LABELS[info.via];
  const where = info.roomLabel ? `${info.roomLabel} · ` : '';
  await notify(tx, recipients, {
    kind: 'system',
    title: `技师提前下钟提醒：${info.techNo} 号 ${info.techName}`,
    body: `${where}手牌 ${info.tagCode} · ${info.itemName}（${info.sessionNo}），距项目结束还剩约 ${info.remainingMinutes} 分钟（来源：${viaLabel}），备注：${info.reason}`,
    link: '/crm/clockroom',
    ref: { type: 'session_early_finish', id: info.sessionId },
  });
  return recipients.length;
}
