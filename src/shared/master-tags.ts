// 前厅手牌万能卡分类、全锁柜权限与独立实时操作日志（店主 2026-12-21 上传《前厅手牌需求》）。
// 前后端共用的编号规则、类型定义与中文名称。

import { toHalfWidth } from './halfwidth';
import type { TagZone } from './frontdesk';
import type { LockerLockKind } from './lockers';

/** 万能卡编号：1–16 位大写字母、数字、下划线或短横线，例如 M01、WN-01 */
export const MASTER_TAG_CODE_PATTERN = /^[A-Z0-9_-]{1,16}$/;

/** 整理万能卡编号：全角转半角、去首尾空格并转大写 */
export function normalizeMasterTagCode(input: string): string {
  return toHalfWidth(input).trim().toUpperCase();
}

/** 万能卡独立日志事件类型 */
export const MASTER_TAG_LOG_EVENTS = ['locker_swipe_open', 'locker_remote_open', 'card_sync', 'card_created', 'card_updated', 'card_uid_changed', 'card_deleted'] as const;
export type MasterTagLogEventType = (typeof MASTER_TAG_LOG_EVENTS)[number];
export const MASTER_TAG_LOG_EVENT_LABELS: Record<MasterTagLogEventType, string> = {
  locker_swipe_open: '刷开锁柜',
  locker_remote_open: '远程开柜',
  card_sync: '发卡器写卡',
  card_created: '新增万能卡',
  card_updated: '修改万能卡',
  card_uid_changed: '变更芯片号',
  card_deleted: '删除万能卡',
};

/** 独立日志来源 */
export const MASTER_TAG_LOG_SOURCES = ['bridge', 'reader', 'web', 'mock'] as const;
export type MasterTagLogSource = (typeof MASTER_TAG_LOG_SOURCES)[number];
export const MASTER_TAG_LOG_SOURCE_LABELS: Record<MasterTagLogSource, string> = {
  bridge: '柜锁桥实时',
  reader: '前台读卡器',
  web: '系统页面',
  mock: '模拟柜锁',
};

/** 独立日志执行结果 */
export const MASTER_TAG_LOG_RESULTS = ['ok', 'failed', 'uncertain'] as const;
export type MasterTagLogResult = (typeof MASTER_TAG_LOG_RESULTS)[number];
export const MASTER_TAG_LOG_RESULT_LABELS: Record<MasterTagLogResult, string> = {
  ok: '成功',
  failed: '失败 / 拒绝',
  uncertain: '结果待确认',
};

/** 万能卡刷开锁柜常用原因 */
export const MASTER_TAG_OPEN_REASONS = ['客人忘带手牌', '手牌失灵应急', '紧急排查遗留物品', '设施检修清洁', '值班巡检开柜'] as const;

/** 刷卡识别到的万能卡摘要（/api/frontdesk/tags/by-card 与发卡器读卡附带，found 保持 false 不混入客人手牌） */
export interface MasterTagBrief {
  id: number;
  code: string;
  name: string;
  active: boolean;
}

/** 万能卡手牌主档视图 */
export interface MasterHandTag {
  id: number;
  code: string;
  name: string;
  cardUid: string | null;
  holderStaffId: number | null;
  holderName: string | null;
  active: boolean;
  deletedAt: string | null;
  deletedByName: string | null;
  createdByName: string;
  createdAt: string;
  updatedByName: string;
  updatedAt: string;
  openCount: number;
  lastOpenedAt: string | null;
}

/** CRM 设置页加载的万能卡分类数据 */
export interface MasterTagListView {
  tags: MasterHandTag[];
  deleted: MasterHandTag[];
  staffOptions: { id: number; displayName: string; roleLabel: string }[];
  canManage: boolean;
}

/** 万能卡独立操作使用日志的一条记录 */
export interface MasterTagLogItem {
  id: number;
  masterTagId: number;
  masterCode: string;
  masterName: string;
  cardUid: string | null;
  eventType: MasterTagLogEventType;
  lockerKind: LockerLockKind | null;
  lockerCode: string | null;
  lockerZone: TagZone | null;
  lockerTagId: number | null;
  visitId: number | null;
  visitNo: string | null;
  source: MasterTagLogSource;
  result: MasterTagLogResult;
  reason: string;
  operatorName: string | null;
  holderName: string;
  happenedAt: string;
  createdAt: string;
  businessDate: string;
  detail: Record<string, unknown>;
}

/** 游标分页返回的万能卡独立日志 */
export interface MasterTagLogsPage {
  items: MasterTagLogItem[];
  nextCursor: number | null;
  latestId: number;
  todayOpenCount: number;
}

/** 万能卡刷开锁柜结果（前台 / 后台 / 柜锁桥回调共用结构） */
export interface MasterTagSwipeResult {
  allowed: boolean;
  opened: boolean;
  uncertain: boolean;
  replayed: boolean;
  message: string;
  log: MasterTagLogItem;
}

/** 按 eventKey 查回万能卡刷开锁柜结果（前端「结果待确认」查回接口返回） */
export type MasterTagOpLookupResult = { found: false } | { found: true; state: 'settled' | 'in_progress' | 'uncertain'; result: MasterTagSwipeResult };

/** 非「维护手牌池」角色查看万能卡或日志时脱敏芯片号（不暴露原始 UID，且不匹配 CARD_UID_PATTERN） */
export function maskMasterCardUid(uid: string | null): string | null {
  if (!uid) return null;
  if (uid.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(4, uid.length - 4))}${uid.slice(-4)}`;
}

/** 是否为开启锁柜类事件 */
export function isMasterOpenEvent(eventType: MasterTagLogEventType): boolean {
  return eventType === 'locker_swipe_open' || eventType === 'locker_remote_open';
}

/** 万能卡展示名称（编号 + 名称） */
export function masterTagLabel(tag: Pick<MasterTagBrief, 'code' | 'name'>): string {
  return tag.name ? `${tag.code}（${tag.name}）` : tag.code;
}
