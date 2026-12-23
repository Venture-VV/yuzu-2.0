// 申请后终止（店主 2026-12-23，docs/DEPT_ITEMS.md 第 4 节，迁移 1085）：已通过审核的需求单，部门不要了的那几行可以申请终止。
//   · 还没下单的由部门主管（或采购审核）确认；已经下单、还没到货的由采购问过供应商再确认；
//   · 终止的是这一行「还没到的全部」，已经到的、已经领走的不动（不要了走部门退库）；
//   · 合并采购的只减自己那一份，别的部门照常等货。

export const REQUEST_STOP_STATUSES = ['pending', 'approved', 'declined', 'withdrawn'] as const;
export type RequestStopStatus = (typeof REQUEST_STOP_STATUSES)[number];
export const REQUEST_STOP_STATUS_LABELS: Record<RequestStopStatus, string> = { pending: '待确认终止', approved: '已终止', declined: '没同意终止', withdrawn: '已撤回终止' };

/** 走到哪：unordered 还没下单；ordered 已经在采购单里 */
export type RequestStopStage = 'unordered' | 'ordered';

/** 现在终止这一行会怎样 */
export interface RequestStopPlan {
  stage: RequestStopStage;
  /** 需求行少要多少（这一行的单位） */
  qtyMilli: number;
  /** 采购单行少到多少（库存单位）；没下单的为 null */
  baseMilli: number | null;
  /** 其中比这一行要的多订的（按整箱凑的）：默认一起终止，采购也可以选择照收 */
  extraMilli: number;
  inventoryUnit: string | null;
  po: { id: number; docNo: string } | null;
  /** 这一行终止以后，采购单里没有要到的东西了，跟着关闭 */
  closesPo: boolean;
  /** 同一行采购单里还有几行别的需求在等货 */
  othersWaiting: number;
}

export interface RequestStop {
  id: number;
  lineId: number;
  status: RequestStopStatus;
  reason: string;
  stage: RequestStopStage | null;
  qtyMilli: number | null;
  baseMilli: number | null;
  requestedBy: { id: number; name: string };
  requestedAt: string;
  decidedByName: string | null;
  decidedAt: string | null;
  decideNote: string;
}

export interface RequestStopLine {
  lineId: number;
  lineNo: number;
  name: string;
  unit: string;
  qtyMilli: number;
  /** 待确认或已终止的那一条 */
  stop: RequestStop | null;
  /** 没同意、撤回过的（新的在前） */
  past: RequestStop[];
  /** 现在终止会怎样；终止不了的为 null，原因在 blocked */
  plan: RequestStopPlan | null;
  /** 等确认的：现在不能确认的原因；没申请的：现在不能申请的原因 */
  blocked: string | null;
  can: { request: boolean; /** 自己申请就直接终止，不用再等人确认 */ direct: boolean; decide: boolean; withdraw: boolean };
}

/** 一张需求单的终止情况（id 是需求单编号） */
export interface RequestStops {
  id: number;
  lines: RequestStopLine[];
}
