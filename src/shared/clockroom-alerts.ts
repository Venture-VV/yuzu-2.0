// 技师规则 → 钟房提醒（技师板块第 3 批，docs/TECH_1216.md 第 3.2、7 节，JF3–JF5）：
// 接单、起钟时限与提前提醒，轮钟单接单超时怎么办，打白板、即将上班、暂离标橙的界线，候钟室播报开关。
// 存在设置表的 `clockroom_alerts`（按店，见 STORE_SCOPED_SETTING_KEYS）；服务端、钟房看板、候钟大屏、技师手机端都用这里的
// normalizeClockroomAlerts 读，没设过、设坏了的项按默认（接单 5、起钟 10 分钟，和改之前一样）。

import { MOBILE_DISPATCH_ACCEPT_MINUTES, MOBILE_DISPATCH_START_MINUTES } from './tech-mobile';

/** 轮钟单接单超时：自动改派给同工种排第一的空闲技师（默认），或只提醒钟房（照改之前：原技师排到队尾、单子留在他名下） */
export const ROTATION_ACCEPT_TIMEOUT_MODES = ['reassign', 'remind'] as const;
export type RotationAcceptTimeoutMode = (typeof ROTATION_ACCEPT_TIMEOUT_MODES)[number];
export const ROTATION_ACCEPT_TIMEOUT_LABELS: Record<RotationAcceptTimeoutMode, string> = {
  reassign: '自动改派',
  remind: '只提醒',
};

/** 候钟室与钟房播报的几类（第 2 批的播报读这里的开关） */
export const CLOCKROOM_ANNOUNCE_KEYS = ['newDispatch', 'nearDeadline', 'timeout', 'shortage', 'firstChanged'] as const;
export type ClockroomAnnounceKey = (typeof CLOCKROOM_ANNOUNCE_KEYS)[number];
export const CLOCKROOM_ANNOUNCE_LABELS: Record<ClockroomAnnounceKey, string> = {
  newDispatch: '新派单',
  nearDeadline: '快超时',
  timeout: '超时与改派',
  shortage: '缺技师',
  firstChanged: '第一位换人',
};

export interface ClockroomAlerts {
  /** 派单后多少分钟内要在手机端接单（原 MOBILE_DISPATCH_ACCEPT_MINUTES） */
  acceptMinutes: number;
  /** 接单剩几分钟标橙、再念一次 */
  acceptWarnMinutes: number;
  /** 接单后多少分钟内要起钟（没开手机端的按叫号到房算，JF5；原 MOBILE_DISPATCH_START_MINUTES） */
  startMinutes: number;
  /** 起钟剩几分钟标橙、再念一次 */
  startWarnMinutes: number;
  /** 轮钟单接单超时 */
  rotationAcceptTimeout: RotationAcceptTimeoutMode;
  /** 起钟超时以后每隔几分钟再提醒一次 */
  startRepeatMinutes: number;
  /** 起钟超时最多再提醒几次 */
  startRepeatTimes: number;
  /** 打白板：上牌满几小时还是 0 轮 */
  whiteboardHours: number;
  /** 即将上班：下一班开工前几分钟内 */
  upcomingShiftMinutes: number;
  /** 暂离超过几分钟标橙 */
  awayWarnMinutes: number;
  /** 播报开关 */
  announce: Record<ClockroomAnnounceKey, boolean>;
}

/** 点钟、call 钟（系统里叫「扩钟」）是客人指定的，超时只提醒钟房，不改派；固定，后台不给改 */
export const DESIGNATED_ACCEPT_TIMEOUT_TEXT = '只提醒（客人指定的不改派）';

export const DEFAULT_CLOCKROOM_ALERTS: ClockroomAlerts = {
  acceptMinutes: MOBILE_DISPATCH_ACCEPT_MINUTES,
  acceptWarnMinutes: 1,
  startMinutes: MOBILE_DISPATCH_START_MINUTES,
  startWarnMinutes: 2,
  rotationAcceptTimeout: 'reassign',
  startRepeatMinutes: 3,
  startRepeatTimes: 3,
  whiteboardHours: 3,
  upcomingShiftMinutes: 60,
  awayWarnMinutes: 30,
  announce: { newDispatch: true, nearDeadline: true, timeout: true, shortage: true, firstChanged: true },
};

/** 每项能填的范围（后台表单、服务端校验共用） */
export const CLOCKROOM_ALERT_LIMITS = {
  acceptMinutes: [1, 30],
  acceptWarnMinutes: [0, 10],
  startMinutes: [1, 60],
  startWarnMinutes: [0, 30],
  startRepeatMinutes: [1, 30],
  startRepeatTimes: [0, 10],
  whiteboardHours: [1, 12],
  upcomingShiftMinutes: [10, 240],
  awayWarnMinutes: [5, 240],
} as const satisfies Partial<Record<keyof ClockroomAlerts, readonly [number, number]>>;
export type ClockroomAlertNumberKey = keyof typeof CLOCKROOM_ALERT_LIMITS;

const intIn = (v: unknown, [min, max]: readonly [number, number], fallback: number) => (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback);

/**
 * 读设置（服务端、页面都用这一个）：缺的、类型不对的、超范围的项按默认；提前提醒不能大于时限本身（大了按时限减 1，不小于 0）。
 * 播报开关缺哪项按默认开。
 */
export function normalizeClockroomAlerts(raw: unknown): ClockroomAlerts {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_CLOCKROOM_ALERTS;
  const num = (k: ClockroomAlertNumberKey) => intIn(r[k], CLOCKROOM_ALERT_LIMITS[k], d[k]);
  const acceptMinutes = num('acceptMinutes');
  const startMinutes = num('startMinutes');
  const a = r.announce && typeof r.announce === 'object' ? (r.announce as Record<string, unknown>) : {};
  const announce = Object.fromEntries(CLOCKROOM_ANNOUNCE_KEYS.map((k) => [k, typeof a[k] === 'boolean' ? a[k] : d.announce[k]])) as Record<ClockroomAnnounceKey, boolean>;
  return {
    acceptMinutes,
    acceptWarnMinutes: Math.min(num('acceptWarnMinutes'), Math.max(0, acceptMinutes - 1)),
    startMinutes,
    startWarnMinutes: Math.min(num('startWarnMinutes'), Math.max(0, startMinutes - 1)),
    rotationAcceptTimeout: (ROTATION_ACCEPT_TIMEOUT_MODES as readonly unknown[]).includes(r.rotationAcceptTimeout) ? (r.rotationAcceptTimeout as RotationAcceptTimeoutMode) : d.rotationAcceptTimeout,
    startRepeatMinutes: num('startRepeatMinutes'),
    startRepeatTimes: num('startRepeatTimes'),
    whiteboardHours: num('whiteboardHours'),
    upcomingShiftMinutes: num('upcomingShiftMinutes'),
    awayWarnMinutes: num('awayWarnMinutes'),
    announce,
  };
}

/** 一句话说明（后台「改过的设置」清单、PR 说明用） */
export function describeClockroomAlerts(a: ClockroomAlerts): string {
  const on = CLOCKROOM_ANNOUNCE_KEYS.filter((k) => a.announce[k]).map((k) => CLOCKROOM_ANNOUNCE_LABELS[k]);
  return [
    `接单 ${a.acceptMinutes} 分钟（剩 ${a.acceptWarnMinutes} 分钟提醒）`,
    `起钟 ${a.startMinutes} 分钟（剩 ${a.startWarnMinutes} 分钟提醒，超时每 ${a.startRepeatMinutes} 分钟再提醒、最多 ${a.startRepeatTimes} 次）`,
    `轮钟单接单超时${ROTATION_ACCEPT_TIMEOUT_LABELS[a.rotationAcceptTimeout]}`,
    `白板 ${a.whiteboardHours} 小时 0 轮`,
    `开工前 ${a.upcomingShiftMinutes} 分钟算即将上班`,
    `暂离超过 ${a.awayWarnMinutes} 分钟标橙`,
    `播报：${on.length ? on.join('、') : '全关'}`,
  ].join('；');
}

/** 起钟超时首次提醒在钟房日志里的标记（kind = call 的 detail.auto；再提醒是 start_overdue_repeat）。技师业绩「起钟超时」只数首次 */
export const START_OVERDUE_FIRST = ['mobile_start_overdue', 'start_overdue'] as const;

// ───────────── 叫来加班（JF8） ─────────────

export const CALL_IN_ANSWERS = ['coming', 'cannot'] as const;
export type CallInAnswer = (typeof CALL_IN_ANSWERS)[number];
export const CALL_IN_ANSWER_LABELS: Record<CallInAnswer, string> = {
  coming: '马上到',
  cannot: '来不了',
};

/** 钟房发出的一次「叫来加班」与技师的回复（钟房日志里 kind = call、detail.auto = call_in 的一条，回复是另一条 call_in_reply） */
export interface CallInRow {
  /** 发出那条钟房日志的编号（回复时带它） */
  id: number;
  technicianId: number;
  techNo: string;
  techName: string;
  note: string;
  calledAt: string;
  calledBy: string;
  answer: CallInAnswer | null;
  answeredAt: string | null;
  answerNote: string;
  /** 之后到店点到了（上牌）；点到时记了加班 */
  signedInAt: string | null;
}

export interface CallInList {
  businessDate: string;
  serverTime: string;
  rows: CallInRow[];
}
