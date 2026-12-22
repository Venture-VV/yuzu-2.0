// 技师漏起钟钟单后台补录时长（店主 2026-12-22 拍板方案 B，迁移 1074–1075）：服务端与前端共用类型和校验常量。

import type { CallType } from './technicians';

export const DURATION_ADJUST_REASON_MIN = 2;
export const DURATION_ADJUST_REASON_MAX = 100;
export const DURATION_ADJUST_MIN_MINUTES = 1;
export const DURATION_ADJUST_MAX_MINUTES = 1440;

export interface DurationAdjustRecord {
  id: number;
  sessionId: number;
  originalMinutes: number;
  adjustedMinutes: number;
  reason: string;
  adjustedByName: string | null;
  createdAt: string;
}

export interface ZeroMinuteSessionRow {
  sessionId: number;
  sessionNo: string;
  businessDate: string;
  checkoutNo: string | null;
  settled: boolean;
  tagCode: string;
  technicianId: number;
  techNo: string;
  techName: string;
  itemName: string;
  clocks: number;
  callType: CallType;
  plannedMinutes: number;
  endedAt: string;
  /** 原始实际分钟（漏起钟自动收尾或 0 分钟下钟为 0） */
  originalMinutes: number;
  /** 最新审批补录记录；未补录为空 */
  latestAdjustment: DurationAdjustRecord | null;
  adjustmentCount: number;
}

export interface ZeroMinuteSessionsView {
  from: string;
  to: string;
  rows: ZeroMinuteSessionRow[];
}

export interface DurationAdjustLookup {
  found: boolean;
  record: DurationAdjustRecord | null;
}
