// 退储值什么时候要走审批（docs/WALLET_LOTS.md 第 6 节）。退款审批上线以前先一律返回空（都可以当场授权）；
// 上线时整份换成真的（金额累计、不能原路退、开过发票）。启用日期在那以前不填，所以不会有人照这里放行。
import type { LotRefundPlan } from '@shared/lot-refunds';
import type { Db } from '../db';
import type { Deps } from '../lib/context';

export async function approvalNeeds(_db: Db, _deps: Deps, _memberId: number, _plan: LotRefundPlan, _at: Date): Promise<{ kind: 'amount' | 'route' | 'invoice'; text: string }[]> {
  return [];
}
