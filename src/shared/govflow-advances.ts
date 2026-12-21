export const ADVANCE_LABELS = {
  open: '开立复核',
  fund: '备用金打款',
  handover: '余额交接',
  issue: '借款发放',
  repay: '还款',
  writeoff: '凭证核销',
  release: '财总解除禁借',
  cancel: '取消未发放',
  offset: '自购冲抵',
} as const;
export type AdvanceAction = 'issue' | 'repay' | 'writeoff' | 'release' | 'cancel' | 'handover';
export interface AdvanceEvent {
  id: number;
  kind: keyof typeof ADVANCE_LABELS;
  bizDate: string;
  actorName: string;
  voided: boolean;
  holderName: string;
  successorName: string | null;
  amountCents: number;
  evidence: string;
  docId: number | null;
  advanceId: number | null;
}
export interface AdvanceRow {
  docId: number | null;
  bizNo: string;
  canOpenDoc: boolean;
  departmentId: number;
  departmentName: string;
  holderId: number;
  holderName: string;
  purpose: string;
  appliedOn: string | null;
  dueOn: string | null;
  amountCents: number | null;
  balanceCents: number;
  version: number;
  status: string;
  actions: AdvanceAction[];
  events: AdvanceEvent[];
}
export interface AdvanceBoard {
  storeId: number;
  today: string;
  myDepartmentId: number | null;
  candidates: { id: number; departmentId: number; name: string }[];
  rows: AdvanceRow[];
}
