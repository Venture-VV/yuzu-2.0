// 对客按摩双 APK（包房按摩 / 休息按摩，店主 2026-12-19，方式 C）：
//   · 包房按摩（mode = 'room'）：SPA / 康养 / 中医 / 面护 / 头疗，按系统项目分类（item_room_groups）与项目时长筛选；
//     下单前默认灰态锁定 + 提示「下单前需先呼叫服务员进行二次确认」（不内置呼叫按钮），员工刷固定权限卡解锁后再由客人刷手牌，
//     0.5 秒实时推送至康美「项目安排」一键带入排房出单（fulfillment = 'arrange_queue'）。
//   · 休息按摩（mode = 'lounge'）：足浴 / 采耳，同样按系统项目分类与项目时长筛选、双刷卡解锁下单，
//     直连系统挂账派钟到当前绑定的床位/房间（fulfillment = 'dispatched'），同时 0.5 秒实时通知康美养生与项目安排。

import type { Permission } from './permissions';

export const GUEST_MASSAGE_MODES = ['room', 'lounge'] as const;
export type GuestMassageMode = (typeof GUEST_MASSAGE_MODES)[number];

export const GUEST_MASSAGE_MODE_META: Record<GuestMassageMode, { title: string; subtitle: string; badge: string; fulfillment: GuestMassageFulfillment }> = {
  room: {
    title: '包房按摩',
    subtitle: 'PRIVATE MASSAGE',
    badge: '包房专享',
    fulfillment: 'arrange_queue',
  },
  lounge: {
    title: '休息按摩',
    subtitle: 'LOUNGE MASSAGE',
    badge: '足浴 · 采耳',
    fulfillment: 'dispatched',
  },
};

export type GuestMassageFulfillment = 'arrange_queue' | 'dispatched';
export type GuestMassageOrderStatus = 'pending' | 'dispatched' | 'arranged' | 'cancelled';

export const GUEST_MASSAGE_ORDER_STATUS_LABELS: Record<GuestMassageOrderStatus, string> = {
  pending: '待康美排房',
  dispatched: '已直连派钟',
  arranged: '已排房出单',
  cancelled: '已取消',
};

/** 门店设置键：包房按摩 / 休息按摩系统项目分类映射与解锁规则 */
export const GUEST_MASSAGE_CONFIG_KEY = 'guest_massage_config';

/** 员工固定权限卡单次解锁默认有效秒数 */
export const GUEST_MASSAGE_UNLOCK_TTL_DEFAULT = 60;
export const GUEST_MASSAGE_UNLOCK_TTL_MIN = 15;
export const GUEST_MASSAGE_UNLOCK_TTL_MAX = 300;
/** 对客屏轮询间隔（毫秒） */
export const GUEST_MASSAGE_POLL_MS = 15_000;
/** 康美实时长轮询等待秒数 */
export const GUEST_MASSAGE_LIVE_WAIT_SECONDS = 25;
/** 下单完成页自动回首页秒数 */
export const GUEST_MASSAGE_DONE_RESET_SECONDS = 20;
/** 整屏无操作自动复位秒数 */
export const GUEST_MASSAGE_IDLE_RESET_SECONDS = 90;
/** 取消待排房单的原因最大长度 */
export const GUEST_MASSAGE_CANCEL_REASON_MAX = 60;
export const GUEST_MASSAGE_CANCEL_REASONS = ['客人改主意了', '暂满房改约其他时间', '项目或技师需调整', '非本人误刷'] as const;

/** 未手工配置分类映射时的智能默认关键字（按系统项目分类名称匹配） */
export const DEFAULT_ROOM_GROUP_KEYWORDS = ['SPA', 'spa', '康美', '康养', '康疗', '中医', '面护', '头疗'] as const;
export const DEFAULT_LOUNGE_GROUP_KEYWORDS = ['足浴', '足疗', '足部', '采耳', '大堂按摩', '修脚'] as const;

export interface GuestMassageConfig {
  /** 包房按摩勾选的系统项目分类（空数组 = 按默认关键字自动匹配） */
  roomGroups: string[];
  /** 休息按摩勾选的系统项目分类（空数组 = 按默认关键字自动匹配） */
  loungeGroups: string[];
  /** 权限卡单次解锁有效期（秒） */
  unlockTtlSeconds: number;
  /** 确认安排页是否显示项目参考标价 */
  showPriceOnConfirm: boolean;
}

export const DEFAULT_GUEST_MASSAGE_CONFIG: GuestMassageConfig = {
  roomGroups: [],
  loungeGroups: [],
  unlockTtlSeconds: GUEST_MASSAGE_UNLOCK_TTL_DEFAULT,
  showPriceOnConfirm: true,
};

const cleanGroupList = (raw: unknown): string[] => {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== 'string') continue;
    const s = x.trim();
    if (s && s.length <= 20 && !out.includes(s)) out.push(s);
    if (out.length >= 40) break;
  }
  return out;
};

export function normalizeGuestMassageConfig(raw: unknown): GuestMassageConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_GUEST_MASSAGE_CONFIG };
  const r = raw as Record<string, unknown>;
  const ttlRaw = typeof r.unlockTtlSeconds === 'number' && Number.isFinite(r.unlockTtlSeconds) ? Math.round(r.unlockTtlSeconds) : GUEST_MASSAGE_UNLOCK_TTL_DEFAULT;
  const unlockTtlSeconds = Math.min(GUEST_MASSAGE_UNLOCK_TTL_MAX, Math.max(GUEST_MASSAGE_UNLOCK_TTL_MIN, ttlRaw));
  return {
    roomGroups: cleanGroupList(r.roomGroups),
    loungeGroups: cleanGroupList(r.loungeGroups),
    unlockTtlSeconds,
    showPriceOnConfirm: typeof r.showPriceOnConfirm === 'boolean' ? r.showPriceOnConfirm : true,
  };
}

/** 某个系统项目分类名归属哪种 APK 模式（优先按后台勾选，未配置时按关键字默认识别） */
export function groupMatchesMode(groupName: string, mode: GuestMassageMode, config: GuestMassageConfig): boolean {
  const configured = mode === 'room' ? config.roomGroups : config.loungeGroups;
  if (configured.length > 0) return configured.includes(groupName);
  const name = groupName.trim();
  if (!name) return false;
  const keywords = mode === 'room' ? DEFAULT_ROOM_GROUP_KEYWORDS : DEFAULT_LOUNGE_GROUP_KEYWORDS;
  return keywords.some((kw) => name.includes(kw));
}

/** 在给定系统项目分类清单中，筛选出当前模式展示的大类列表（保持系统原排序） */
export function groupsForMode(allGroups: readonly string[], mode: GuestMassageMode, config: GuestMassageConfig): string[] {
  const matched = allGroups.filter((g) => groupMatchesMode(g, mode, config));
  if (matched.length > 0) return matched;
  // 若门店自定义了全新分类名且尚未配置映射，兜底展示全部分类避免空白
  return [...allGroups];
}

export interface GuestMassageItem {
  id: number;
  name: string;
  /** 系统按摩项目分类名（优先 item_room_groups.name，否则 service_items.category） */
  groupName: string;
  /** 原收银分类 */
  category: string;
  durationMinutes: number | null;
  /** 最低参考标价（分，用于列表或默认展示） */
  minPriceCents: number;
  /** 按技师编号索引的该技师对应档位标价（分）与档位名 */
  priceByTech: Record<number, { priceCents: number; tierLabel: string }>;
  /** 可做该项目的在墙技师 ID 列表（按名次/空闲排序） */
  techIds: number[];
}

export type GuestMassageTechStatus = 'idle' | 'busy' | 'off';

export interface GuestMassageTech {
  id: number;
  techNo: string;
  name: string;
  kind: string;
  gradeLabel: string;
  star: number | null;
  photos: string[];
  intro: string;
  specialties: string[];
  status: GuestMassageTechStatus;
  freeInMinutes: number | null;
  hiredDays: number | null;
  isRecommended: boolean;
  /** 该技师可做的当前模式项目 ID 列表 */
  itemIds: number[];
}

export interface GuestMassageView {
  serverTime: string;
  mode: GuestMassageMode;
  space: { id: number; code: string; label: string; businessType: string };
  config: GuestMassageConfig;
  /** 系统当前有效的项目大类顺序（仅当前模式包含的分类） */
  groups: string[];
  /** 系统当前有效的项目时长选项（分钟，升序去重） */
  durations: number[];
  items: GuestMassageItem[];
  techs: GuestMassageTech[];
}

/** 提取并排序唯一时长档（分钟） */
export function durationOptionsOf(items: readonly Pick<GuestMassageItem, 'durationMinutes'>[]): number[] {
  const set = new Set<number>();
  for (const it of items) {
    if (typeof it.durationMinutes === 'number' && Number.isFinite(it.durationMinutes) && it.durationMinutes > 0) {
      set.add(Math.round(it.durationMinutes));
    }
  }
  return [...set].sort((a, b) => a - b);
}

/** 按大类（全部 = null）与项目时长（全部 = null）过滤项目 */
export function filterGuestMassageItems<T extends Pick<GuestMassageItem, 'groupName' | 'durationMinutes'>>(items: readonly T[], filter: { group: string | null; duration: number | null }): T[] {
  return items.filter((it) => (filter.group === null || it.groupName === filter.group) && (filter.duration === null || it.durationMinutes === filter.duration));
}

export interface GuestMassageUnlockView {
  unlockToken: string;
  staffId: number;
  staffName: string;
  cardLabel: string;
  expiresAt: string;
  serverTime: string;
}

export interface GuestMassageTagCheck {
  tagHint: string;
}

export interface GuestMassageOrderView {
  id: number;
  clientKey: string;
  mode: GuestMassageMode;
  fulfillment: GuestMassageFulfillment;
  status: GuestMassageOrderStatus;
  sourceSpaceId: number;
  sourceSpaceLabel: string;
  tagHint: string;
  techId: number;
  techNo: string;
  techName: string;
  itemId: number;
  itemName: string;
  itemCategory: string;
  durationMinutes: number | null;
  amountCents: number;
  unlockedByName: string;
  createdAt: string;
  arrangedSpaceLabel: string | null;
  arrangedByName: string | null;
  arrangedAt: string | null;
  ackedByName: string | null;
  ackedAt: string | null;
  cancelReason: string;
}

/** 康美「项目安排」与「康美养生」侧看到的完整订单（含完整手牌号，便于一键带入排房） */
export interface GuestMassageDeskOrder extends GuestMassageOrderView {
  tagCode: string;
  visitId: number;
  guestName: string;
  seatOrderId: number | null;
  sessionId: number | null;
}

export interface GuestMassageLivePayload {
  serverTime: string;
  version: string;
  orders: GuestMassageDeskOrder[];
}

export interface MassageUnlockCardRow {
  id: number;
  staffId: number;
  staffName: string;
  staffRoleLabel: string;
  staffActive: boolean;
  cardHint: string;
  label: string;
  active: boolean;
  createdByName: string;
  createdAt: string;
  revokedByName: string | null;
  revokedAt: string | null;
}

export interface GuestMassageAdminView {
  config: GuestMassageConfig;
  allGroups: string[];
  cards: MassageUnlockCardRow[];
  staffOptions: { id: number; displayName: string; roleLabel: string }[];
  canManageCards: boolean;
  canEditConfig: boolean;
}

/** 康美「项目安排」与「康美养生」能接收对客按摩实时新单的权限判定 */
export function canViewGuestMassageOrders(can: (p: Permission) => boolean): boolean {
  return can('room.arrange') || can('room.operate') || can('technician.dispatch') || can('frontdesk.operate');
}

/** 对客按摩订单页是否允许排房/确认/取消 */
export function canHandleGuestMassageOrders(can: (p: Permission) => boolean): boolean {
  return can('room.arrange') || can('room.operate') || can('technician.dispatch');
}
