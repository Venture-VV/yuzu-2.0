// 业财法 P03：零星采购与备用金额度（docs/APPROVAL_V4.md 第 7 节）。两端共用的阈值、纯规则与形状。
//   · 零星采购分级：单笔 ≤ 3,000 元且 ≤ 50 件基础审核；超出只加审核内容（比价说明）不加层级；普通员工发起一律先过部门负责人；
//     合同、工程、服务外包、预付款、固定资产不走零星快速通道；
//   · 防拆单：同日同供应商合并计算（合起来超了就按超出处理并提示疑似拆单）；
//   · 采购部门当日累计超 1 万：非紧急转正式采购 / 合同，紧急走三岗顺签；
//   · 部门备用金台账：按费用承担部门 + 自然日 / 月，日 1 万、月 5 万，80% / 90% 预警；超额由三岗顺签（一个事项触发几个限额只特批一次），
//     特批形成一次性专项额度只给本事项；额度在数据库事务内锁定重算，冻结 → 验收转实际占用 → 取消 / 差额释放，台账只追加；
//   · 负责人自购：部门负责人直接用备用金自购，不需采购部门审批（采购部门只收记录），不免验收（部门里另一名员工验收、办部门小仓入库），发票冲抵；
//   · 逾期：验收期限过了没验收的，限制经办人（保管人）新增借款，恢复要财总复核；
//   · 月度额度核定：内控提建议，财总＋CFO 共同审批，次月生效，不自动升降。
// 加强审核仅补材料。主体供应商日限和采购部门日限分别判断，非紧急超过任一项转正式采购。

import { GF_SPECIAL_BACKFILL_WORKDAYS, WAN, YUAN, type GfNode } from './govflow';
import { formatAmount } from './money';

/** 业财法的阈值（8.2.15 起后台可改；金额都是分） */
export interface GfRules {
  /** 零星采购基础审核：单笔（同日同供应商合并）不超过这个金额 */
  pettyBasicCents: number;
  /** 零星采购基础审核：件数不超过这个数 */
  pettyBasicQty: number;
  /** 部门备用金日额度（没有核定过的部门用这个；核定过的按核定） */
  deptDailyCents: number;
  /** 部门备用金月额度（同上） */
  deptMonthlyCents: number;
  /** 采购部门当日零星采购累计 */
  purchaseDeptDailyCents: number;
  /** 审批通过后几天内要验收（过了算逾期） */
  pettyAcceptDays: number;
  /** 同经营主体、同供应商跨部门自然日累计上限 */
  pettySupplierDailyCents: number;
  /** 兼容旧页面读数，材料要求不再改变审核人 */
  pettyEscalationRole: null;
  /** 微信特批补登期限：从确认日起几个工作日（业财法 V2.0 第 1 批：预置 5；原来是 1） */
  specialBackfillWorkdays: number;
}

export const DEFAULT_GF_RULES: GfRules = {
  pettyBasicCents: 3000 * YUAN,
  pettyBasicQty: 50,
  deptDailyCents: 1 * WAN,
  deptMonthlyCents: 5 * WAN,
  purchaseDeptDailyCents: 1 * WAN,
  pettyAcceptDays: 7,
  pettyEscalationRole: null,
  pettySupplierDailyCents: 1 * WAN,
  specialBackfillWorkdays: GF_SPECIAL_BACKFILL_WORKDAYS,
};

/** 写在提示里的金额：「3,000 元」「10,000 元」「2,999.50 元」 */
export const rulesYuan = (cents: number) => `${formatAmount(cents).replace(/\.00$/, '')} 元`;
/** 基础审核线的说法：「3,000 元或 50 件」 */
export const pettyBasicText = (r: Pick<GfRules, 'pettyBasicCents' | 'pettyBasicQty'>) => `${rulesYuan(r.pettyBasicCents)}或 ${r.pettyBasicQty} 件`;

/** 不走零星快速通道的采购类型 */
export const PETTY_KINDS = ['goods', 'contract', 'engineering', 'service_outsource', 'prepay', 'fixed_asset'] as const;
export type PettyKind = (typeof PETTY_KINDS)[number];
export const PETTY_KIND_LABELS: Record<PettyKind, string> = {
  goods: '一般物资',
  contract: '要签合同的',
  engineering: '工程',
  service_outsource: '服务外包',
  prepay: '预付款',
  fixed_asset: '固定资产',
};
export const pettyAllowed = (kind: PettyKind) => kind === 'goods';

export type PettyTier = 'basic' | 'enhanced';
/** 分级（合并同日同供应商以后的金额、件数）：≤ 3,000 元且 ≤ 50 件（后台可改）基础审核，否则加审核内容 */
export function pettyTier(amountCents: number, qty: number, rules: Pick<GfRules, 'pettyBasicCents' | 'pettyBasicQty'>): PettyTier {
  return amountCents <= rules.pettyBasicCents && qty <= rules.pettyBasicQty ? 'basic' : 'enhanced';
}

export interface QuotaFacts {
  dailyLimit: number;
  monthlyLimit: number;
  /** 本部门今天 / 本月已占用（实际占用 + 冻结） */
  dayTaken: number;
  monthTaken: number;
  amount: number;
}
export interface QuotaCheck {
  overDaily: boolean;
  overMonthly: boolean;
  /** 要不要超额特批（几个限额都超也只特批一次） */
  needSpecial: boolean;
  /** 超出部分（按超得多的那个算），特批形成的一次性专项额度 */
  overCents: number;
  /** 这一笔以后达到的预警线（80 / 90），没到为空 */
  warn: 80 | 90 | null;
}
export function quotaCheck(f: QuotaFacts): QuotaCheck {
  const day = f.dayTaken + f.amount;
  const month = f.monthTaken + f.amount;
  const overDaily = day > f.dailyLimit;
  const overMonthly = month > f.monthlyLimit;
  // 超出部分最多是这一笔本身（之前已经超了的不算到这一笔头上：别的事项的超额由它们自己的专项特批承担）
  const overCents = Math.min(f.amount, Math.max(0, day - f.dailyLimit, month - f.monthlyLimit));
  const pct = Math.max(f.dailyLimit ? (day * 100) / f.dailyLimit : 0, f.monthlyLimit ? (month * 100) / f.monthlyLimit : 0);
  const warn = pct >= 90 ? 90 : pct >= 80 ? 80 : null;
  return { overDaily, overMonthly, needSpecial: overDaily || overMonthly, overCents, warn };
}

/** 采购部门当日累计：超 1 万（后台可改，limitCents）的非紧急转正式采购 / 合同，紧急要三岗顺签 */
export function purchaseDeptCheck(cumBefore: number, amount: number, urgent: boolean, limitCents: number): 'ok' | 'formal' | 'special' {
  if (cumBefore + amount <= limitCents) return 'ok';
  return urgent ? 'special' : 'formal';
}

/** 紧急及超额只走一条顺签链，三个岗位都要本人独立签署。 */
export function serialSpecialNodes(): GfNode[] {
  return [
    { kind: 'dept_head', stage: 'special', serialSpecial: true },
    { kind: 'role', role: 'finance_chief', stage: 'special', serialSpecial: true },
    { kind: 'role', role: 'cfo', stage: 'special', serialSpecial: true },
  ];
}

/** 旧单沿用原合并特批，不对已冻结的旧单重放新规则。 */
export const PETTY_SPECIAL_NODE: GfNode = { kind: 'all', roles: ['finance_chief', 'cfo'], label: '财总＋CFO 合并特批', stage: 'special' };

export const PETTY_EVIDENCE = [
  { key: 'quoteNote', label: '价格依据', hint: '比较了哪些报价，为什么选这一家' },
  { key: 'necessityNote', label: '采购必要性', hint: '用于什么，现有库存为什么不够' },
  { key: 'splitNote', label: '拆单说明', hint: '有多笔时说明分开采购原因，单笔请说明未拆单' },
] as const;

/** 仅超基础线不换人、不加级。独立额度特批保留。 */
export function pettyTemplate(input: { needSpecial: boolean }): GfNode[] {
  const nodes: GfNode[] = [
    { kind: 'dept_head', stage: 'review' },
    { kind: 'role', role: 'finance_reviewer', stage: 'final' },
  ];
  if (input.needSpecial) nodes.push(PETTY_SPECIAL_NODE);
  return nodes;
}

// ───────────────────────── 接口的形状 ─────────────────────────

export interface PettyQuotaView {
  departmentId: number;
  departmentName: string;
  day: string;
  month: string;
  dailyLimit: number;
  monthlyLimit: number;
  dayUsed: number;
  dayFrozen: number;
  monthUsed: number;
  monthFrozen: number;
  /** 超额合并特批的专项额度（只给那一笔，不占普通额度）：今天、本月冻结中 + 已用（业财法 V2.0 第 1 批） */
  specialDay: number;
  specialMonth: number;
  /** 超额整单待批及拟申请专项，仅展示，不属于已用或冻结。 */
  pendingDay: number;
  pendingGapDay: number;
  dayRemaining: number;
  monthRemaining: number;
  warn: 80 | 90 | null;
  overdue: number;
  splitSuspects: number;
  /** 下月已核定的额度（还没生效） */
  nextMonth: { dailyLimit: number; monthlyLimit: number } | null;
}

export interface PettyPreview {
  pricesHidden?: boolean;
  needSpecial: boolean;
  tier: PettyTier;
  combinedCents: number;
  combinedQty: number;
  splitSuspect: boolean;
  supplierRoute: 'ok' | 'formal' | 'special';
  quota: QuotaCheck & { dailyLimit: number; monthlyLimit: number; dayTaken: number; monthTaken: number };
  purchaseDept: 'ok' | 'formal' | 'special' | null;
  blockedReason: string | null;
}
