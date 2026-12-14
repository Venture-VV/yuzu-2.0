// 技师手机端接口与纯展示辅助（员工小程序 1.18.0，docs/TECH_MOBILE.md）：
//   · 走员工小程序端口白名单直通 /api/staffmp/tech-mobile/*，统一自动附加一人一机设备请求头；
//   · 写操作（确认接钟、婉拒、提交换机审批、提交提成申诉）全部携带 UUID 幂等操作编号。

import type { CommissionRules } from '../../../src/shared/clockroom';
import type { StaffMpEntryKey } from '../../../src/shared/staffmp';
import type {
  TechMobileBookingItem,
  TechMobileCommissionPeriod,
  TechMobileCommissionView,
  TechMobileDashboard,
  TechMobileDeviceInfo,
  TechMobileDisputeRow,
  TechMobileRebindRow,
  TechMobileReminderItem,
  TechMobileSessionItem,
} from '../../../src/shared/tech-mobile';
import { call } from './api';
import { deviceHeaders, getDeviceIdentity } from './device';
import { yuan } from './money';
import { uuid } from './uuid';

export const TECH_MOBILE_LOCKED_TEXT = '技师手机端面向保健部技师及相关审批管理岗位开放。如需开通使用，请联系保健部负责人或人事在 WCP「岗位权限」中调整岗位与权限。';

export const DECLINE_REASON_CHIPS = ['身体不适，暂不能上钟', '与现有排钟冲突', '该项目非本人服务范围', '客人要求更换技师', '其他原因'] as const;

export const REBIND_REASON_CHIPS = ['更换新手机', '原手机损坏无法使用', '原手机遗失', '重装微信或清除缓存', '其他原因'] as const;

export const TECH_STATE_LABELS: Record<string, string> = {
  off: '未上牌',
  idle: '空闲待派',
  waiting: '待上钟',
  serving: '服务中',
  paused: '暂停中',
  away: '暂离',
  leave: '休假中',
  stopped: '停牌',
};

export const SESSION_STATUS_LABELS: Record<string, string> = {
  waiting: '待上钟',
  serving: '服务中',
  done: '已下钟',
  cancelled: '已取消',
  rejected: '已退钟',
  voided: '已作废',
};

export const CALL_TYPE_LABELS: Record<string, string> = {
  rotation: '排钟',
  designated: '点钟',
  extension: '加钟',
  call: '扩钟',
};

export const CONFIRM_STATUS_LABELS: Record<string, string> = {
  pending: '待本人确认',
  confirmed: '已确认 · 等待客人到店',
  declined: '已婉拒 · 已回传钟房',
};

export const REBIND_STATUS_LABELS: Record<string, string> = {
  pending: '待审批',
  approved: '已批准',
  rejected: '已驳回',
  withdrawn: '已撤回',
};

export const DISPUTE_STATUS_LABELS: Record<string, string> = {
  open: '待复核',
  resolved: '已复核处理',
  rejected: '已驳回',
};

export const PERIOD_LABELS: Record<TechMobileCommissionPeriod, string> = {
  today: '今日',
  week: '近 7 天',
  month: '本月',
};

/** 入口门禁判断（纯函数，单元测试核对） */
export function techMobileEntryOpen(entries: readonly StaffMpEntryKey[]): boolean {
  return entries.indexOf('techMobileHub') >= 0;
}

/** 格式化 ISO 时刻 → HH:mm */
export function formatShortTime(isoStr: string | null | undefined): string {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return '—';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 格式化 ISO 时刻 → M/D HH:mm */
export function formatDateTimeShort(isoStr: string | null | undefined): string {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (isNaN(d.getTime())) return '—';
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 营业日加减天数（YYYY-MM-DD） */
export function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !isFinite(n))) return isoDate;
  const d = new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]!));
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/** 将分格式化为带 ¥ 的展示串 */
export function yuanText(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  return `¥${yuan(cents)}`;
}

/** 概括当前门店生效的提成规则（给手机端「提成规则」卡片展示，只读） */
export function summarizeCommissionRules(rules: CommissionRules): string[] {
  const lines: string[] = [];
  if (rules.base.kind === 'percent') {
    lines.push(`基础提成：项目实收的 ${(rules.base.rateBp / 100).toFixed(1).replace(/\.0$/, '')}%`);
  } else {
    const parts = [
      rules.base.perClock.standard ? `普通 ¥${yuan(rules.base.perClock.standard)}` : '',
      rules.base.perClock.professional ? `专业 ¥${yuan(rules.base.perClock.professional)}` : '',
      rules.base.perClock.premium ? `资深 ¥${yuan(rules.base.perClock.premium)}` : '',
    ].filter(Boolean);
    lines.push(`基础提成：按档固定（${parts.join(' / ') || '按门店规则'}）`);
  }
  if (rules.designatedBonus > 0) {
    lines.push(`点钟奖励：每单加 ¥${yuan(rules.designatedBonus)}`);
  }
  if (rules.perMinute && rules.perMinute.boards.length > 0) {
    const names = rules.perMinute.boards.map((b) => `${b.name}（专业 ¥${yuan(b.professional)}/分 · 资深 ¥${yuan(b.premium)}/分）`).join('；');
    lines.push(`按分钟板块提成：${names}`);
  }
  const itemCount = Object.keys(rules.items || {}).length;
  if (itemCount > 0) {
    lines.push(`另含 ${itemCount} 项单项目专项提成规则，按前台结账当时版本自动核算。`);
  }
  lines.push('提成口径与财务/技师提成绩效一致，手机端只读；如有异议可点击对应明细提交申诉。');
  return lines;
}

// ── API 封装（全部自动附带一人一机设备请求头） ──

export const loadTechMobileHome = () => call<TechMobileDashboard>('GET', '/tech-mobile/home', undefined, deviceHeaders());

export const bindCurrentDevice = () => {
  const id = getDeviceIdentity();
  return call<TechMobileDeviceInfo>(
    'POST',
    '/tech-mobile/device/bind',
    { deviceKey: id.deviceKey, deviceModel: id.deviceModel, deviceOs: id.deviceOs },
    deviceHeaders(),
  );
};

export const submitRebindRequest = (reason: string, clientKey = uuid()) => {
  const id = getDeviceIdentity();
  return call<TechMobileRebindRow>(
    'POST',
    '/tech-mobile/device/rebind-request',
    {
      clientKey,
      reason,
      newDeviceKey: id.deviceKey,
      newDeviceModel: id.deviceModel,
      newDeviceOs: id.deviceOs,
    },
    deviceHeaders(),
  );
};

export const withdrawRebindRequest = (id: number) =>
  call<TechMobileRebindRow>('POST', `/tech-mobile/device/rebind-requests/${id}/withdraw`, {}, deviceHeaders());

export const loadMyBookings = (filter: 'all' | 'pending' | 'confirmed' | 'declined' = 'all') =>
  call<{ bookings: TechMobileBookingItem[] }>('GET', `/tech-mobile/bookings?filter=${filter}`, undefined, deviceHeaders());

export const confirmMyBooking = (bookingId: number, expectedVersion: number, clientKey = uuid()) =>
  call<TechMobileBookingItem>(
    'POST',
    `/tech-mobile/bookings/${bookingId}/confirm`,
    { clientKey, expectedVersion },
    deviceHeaders(),
  );

export const declineMyBooking = (bookingId: number, expectedVersion: number, reason: string, note: string, clientKey = uuid()) =>
  call<TechMobileBookingItem>(
    'POST',
    `/tech-mobile/bookings/${bookingId}/decline`,
    { clientKey, expectedVersion, reason, note },
    deviceHeaders(),
  );

export const loadMySessions = (date?: string) =>
  call<{ date: string; today: string; sessions: TechMobileSessionItem[] }>(
    'GET',
    date ? `/tech-mobile/sessions?date=${encodeURIComponent(date)}` : '/tech-mobile/sessions',
    undefined,
    deviceHeaders(),
  );

export const loadMyReminders = () => call<{ items: TechMobileReminderItem[] }>('GET', '/tech-mobile/reminders', undefined, deviceHeaders());

export const loadMyCommission = (period: TechMobileCommissionPeriod = 'today') =>
  call<TechMobileCommissionView>('GET', `/tech-mobile/commission?period=${period}`, undefined, deviceHeaders());

export const submitCommissionDispute = (input: { billLineId: number | null; summary: string; note: string; clientKey?: string }) =>
  call<TechMobileDisputeRow>(
    'POST',
    '/tech-mobile/disputes',
    {
      clientKey: input.clientKey || uuid(),
      billLineId: input.billLineId,
      summary: input.summary,
      note: input.note,
    },
    deviceHeaders(),
  );

export const loadRebindApprovals = () => call<{ requests: TechMobileRebindRow[] }>('GET', '/tech-mobile/rebind-approvals', undefined, deviceHeaders());

export const decideRebindApproval = (id: number, decision: 'approve' | 'reject', note: string) =>
  call<TechMobileRebindRow>('POST', `/tech-mobile/rebind-approvals/${id}/decide`, { decision, note }, deviceHeaders());
