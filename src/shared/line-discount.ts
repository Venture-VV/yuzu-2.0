// 单项打折（8.2.1，docs/V8221_CASHIER.md 第 1 节）：账单的一行按折扣或折后价打折，按岗位分四档设下限（后台「手牌与前台」可改）；
// 超过自己那一档的下限要当场授权（授权人那一档的下限够才行）。前后端共用。

import type { Role } from './permissions';
import type { PositionKey } from './positions';
import { formatYuan } from './money';

/** 折扣档：前台收银、值班经理、部门负责人（含店总、总经办）、店主 */
export const LINE_DISCOUNT_TIERS = ['cashier', 'duty', 'lead', 'owner'] as const;
export type LineDiscountTier = (typeof LINE_DISCOUNT_TIERS)[number];
export const LINE_DISCOUNT_TIER_LABELS: Record<LineDiscountTier, string> = {
  cashier: '前台收银等员工',
  duty: '值班经理',
  lead: '部门负责人、店总',
  owner: '店主',
};

/** 每一档最低能打到收原价的百分之几（90 = 九折；0 = 能免单） */
export type LineDiscountFloors = Record<LineDiscountTier, number>;
/** 默认（待店主确认，docs/PENDING_DECISIONS.md 8.2.1-1）：前台收银九折、值班经理七折、部门负责人五折、店主能免单 */
export const DEFAULT_LINE_DISCOUNT_FLOORS: LineDiscountFloors = { cashier: 90, duty: 70, lead: 50, owner: 0 };

/** 这位员工在哪一档：店主（总裁）→ 店主；店总、总经办、部门负责人岗位 → 部门负责人；值班经理 → 值班经理；其余 → 前台收银 */
export function lineDiscountTierOf(a: { role: Role; position?: PositionKey | null }): LineDiscountTier {
  if (a.role === 'owner' || a.position === 'president') return 'owner';
  if (a.role === 'store_manager' || a.position === 'gmo' || (a.position ?? '').endsWith('.lead')) return 'lead';
  if (a.role === 'duty_manager') return 'duty';
  return 'cashier';
}

/**
 * 赠送与减免的单笔限额（QY1，店主 2026-12-14「做成可配，默认经理 ¥200 / 店总 ¥1,000」）：整单「减免 / 免单 / 整单打折」与单项赠送（打到 0 元）
 * 都按单笔金额（分）分档；值班经理、部门负责人（店总）两档在后台「收银台规则」改，前台收银等员工不能批（0），店主不限。
 * 超过自己那一档的，请额度够的人当场授权；授权人那一档也要够（签发、核销时都核对）
 */
export type CompLimits = { duty: number; lead: number };
export const DEFAULT_COMP_LIMITS: CompLimits = { duty: 20_000, lead: 100_000 };
/** 后台能填的上限：¥1,000,000 */
export const MAX_COMP_LIMIT_CENTS = 100_000_000;

/** 这一档单笔能批多少（分）；null = 不限（店主） */
export function compLimitOf(tier: LineDiscountTier, limits: CompLimits | undefined): number | null {
  if (tier === 'owner') return null;
  if (tier === 'cashier') return 0;
  return (limits ?? DEFAULT_COMP_LIMITS)[tier];
}

/** 这一档能不能批这么多的赠送 / 减免（分） */
export function withinCompLimit(tier: LineDiscountTier, limits: CompLimits | undefined, amount: number): boolean {
  const cap = compLimitOf(tier, limits);
  return cap === null || amount <= cap;
}

/** 限额的说法：「不能批赠送、减免」「单笔 ¥200.00 以内」「不限金额」 */
export function compLimitLabel(tier: LineDiscountTier, limits: CompLimits | undefined): string {
  const cap = compLimitOf(tier, limits);
  return cap === null ? '赠送、减免不限金额' : cap === 0 ? '不能批赠送、减免' : `赠送、减免单笔 ${formatYuan(cap)} 以内`;
}

/** 单项打折这一价这一档能不能定：打到 0 元（赠送）按单笔限额（赠送的就是原价），其余按下限 */
export function lineDiscountAllowed(tier: LineDiscountTier, floors: LineDiscountFloors, limits: CompLimits | undefined, listAmount: number, finalAmount: number): boolean {
  return finalAmount === 0 ? withinCompLimit(tier, limits, listAmount) : withinFloor(listAmount, finalAmount, floors[tier]);
}

/** 单项打折这一价对应的那条规矩的说法（赠送说限额，打折说下限） */
export const lineDiscountRuleLabel = (tier: LineDiscountTier, floors: LineDiscountFloors, limits: CompLimits | undefined, finalAmount: number | null) =>
  finalAmount === 0 ? compLimitLabel(tier, limits) : `单项打折${floorLabel(floors[tier])}`;

/** 按折扣算折后价：四舍五入到分 */
export const discountedAmount = (listAmount: number, rate: number) => Math.floor((listAmount * rate + 50) / 100);

/** 折后价在不在这个下限以内（折后价 ≥ 原价 × 下限 ÷ 100） */
export const withinFloor = (listAmount: number, finalAmount: number, floorPct: number) => finalAmount * 100 >= listAmount * floorPct;

/** 「8 折」「8.5 折」「免单」：rate 是收原价的百分之几 */
export function rateLabel(rate: number): string {
  if (rate === 0) return '免单';
  const zhe = rate / 10;
  return `${Number.isInteger(zhe) ? zhe : zhe.toFixed(1)} 折`;
}

/** 下限的说法：「最低 9 折」「能免单」 */
export const floorLabel = (floorPct: number) => (floorPct === 0 ? '能免单' : floorPct >= 100 ? '不能打折' : `最低 ${rateLabel(floorPct)}`);

/** 账单一行上的折扣（明细金额照旧是原价；结账时按折后价收） */
export interface LineDiscountInfo {
  id: number;
  listAmount: number;
  finalAmount: number;
  /** 按折扣打的几折（百分比）；按折后价填的为 null */
  rate: number | null;
  reason: string;
  byName: string;
  byEmpNo: string | null;
  approvedByName: string | null;
  at: string;
  /** 系统按规则打的自动折扣（8.2.8 / 8.2.19：含餐、自助、水吧赠饮；按摩礼遇）；人工打的为 null */
  rule?: import('./dining-meals').AutoDiscountRule | null;
}

/** 当场授权单项打折的对象：这一行、此刻的原价、要打到多少 */
export interface LineDiscountScope {
  lineId: number;
  name: string;
  listAmount: number;
  finalAmount: number;
  reason: string;
}
