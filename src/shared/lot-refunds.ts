// 临时替身：B 线（储值分批）合入以前让退储值审批的状态机能跑。合入 B2 时整份用 B 线的。
import type { PaymentMethod } from './labels';
import type { RefundPlanLine } from './member-refunds';

export interface LotRefundPolicy {
  approvalLimit: number;
  approvalDays: number;
  routeDays: Partial<Record<PaymentMethod, number | null>>;
  invoice: 'hold' | 'warn';
}
export interface LotRefundLot {
  lotId: number;
  rechargeId: number | null;
  docNo: string;
  date: string;
  paid: number;
  spent: number;
  out: number;
  converted: number;
  clawback: number;
  bonusVoid: number;
}
export interface LotRefundPlan {
  mode: 'latest' | 'all';
  reasonKind: 'customer' | 'store';
  reasonName: string;
  lots: LotRefundLot[];
  lines: (RefundPlanLine & { rechargedOn: string | null })[];
  out: number;
  converted: number;
  clawback: number;
  bonusVoid: number;
  blocked: string | null;
}
