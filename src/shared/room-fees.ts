// 房型的收费方案（店主 2026-12-15，docs/ROOM_BILLING_1215.md 第 3.2 节，迁移 688）：每个房型一份，后台「房间 → 房型与房价」里设。
// 第 2 批只存和展示（价格总览），结账仍走旧的房费设置；第 3 批门店开关「新房费计价」打开后按它算。金额一律整数分。
import { formatYuan, type Cents } from './money';
import type { RoomSource } from './room-center';

export const FEE_MODES = ['none', 'hourly', 'package', 'hotel'] as const;
export type FeeMode = (typeof FEE_MODES)[number];
export const FEE_MODE_LABELS: Record<FeeMode, string> = {
  none: '不收房费',
  hourly: '按小时',
  package: '只卖套餐',
  hotel: '过夜 + 钟点',
};

/** 开房时默认怎么问「开始计费 / 暂不计费」（FJ6） */
export const OPEN_ASKS = ['ask', 'start', 'defer'] as const;
export type OpenAsk = (typeof OPEN_ASKS)[number];
export const OPEN_ASK_LABELS: Record<OpenAsk, string> = {
  ask: '每次问',
  start: '直接开始计费',
  defer: '默认暂不计费',
};

/** 每类房间能选的收费方式（第 3.2 节）：客房只有过夜 + 钟点；休息大厅不收房费 */
export const FEE_MODES_BY_SOURCE: Record<RoomSource, readonly FeeMode[]> = {
  service: ['none', 'hourly'],
  party: ['hourly', 'package', 'none'],
  hotel: ['hotel'],
  hall: ['none'],
};

/** 单价、套餐价的上限：10 万元（与迁移 688 的约束一致） */
export const MAX_ROOM_FEE: Cents = 10_000_000;
export const MAX_FEE_PACKAGES = 6;
export const MAX_PACKAGE_HOURS = 72;
export const MAX_MIN_HOURS = 24;
export const MAX_GRACE_MINUTES = 59;
/** 按小时的「每个整点后几分钟内不加收」默认 10 分钟；客房钟点宽限默认 15 分钟 */
export const DEFAULT_GRACE_MINUTES = 10;
export const DEFAULT_HOTEL_GRACE_MINUTES = 15;

/** 一档套餐：几小时多少钱 */
export interface FeePackage {
  hours: number;
  price: Cents;
}

export interface RoomFeePlan {
  mode: FeeMode;
  /** 按小时的每小时价；别的方式为 null */
  hourPrice: Cents | null;
  /** 起开几小时（按小时）；0 = 不设 */
  minHours: number;
  /** 按小时：每个整点后几分钟内不加收；客房：钟点宽限 */
  graceMinutes: number;
  /** 按小时累计满套餐价自动改按套餐收（FJ9） */
  autoPackage: boolean;
  /** 客房的过夜价；别的方式为 null */
  nightPrice: Cents | null;
  /** 按小时：满额转的套餐；只卖套餐：几档；客房：钟点套餐。按小时数从少到多 */
  packages: FeePackage[];
  openAsk: OpenAsk;
  /** 为做按摩开的房不计费（FJ4） */
  freeForService: boolean;
  /** 能挂开瓶费（FJ26） */
  corkage: boolean;
  /** 超人数拦住（FJ34）；不勾只提醒 */
  capacityBlock: boolean;
}

/** 后台看到的一份：带版本号（改时原样带回）与最后改的人 */
export interface RoomFeePlanView extends RoomFeePlan {
  categoryId: number;
  version: number;
  updatedAt: string;
  updatedByName: string | null;
}

/** 新设收费时按房间种类给的初始值（还没存） */
export function defaultFeePlan(source: RoomSource): RoomFeePlan {
  const mode = FEE_MODES_BY_SOURCE[source][0]!;
  return {
    mode,
    hourPrice: null,
    minHours: mode === 'hourly' ? 2 : 0,
    graceMinutes: mode === 'hotel' ? DEFAULT_HOTEL_GRACE_MINUTES : DEFAULT_GRACE_MINUTES,
    autoPackage: false,
    nightPrice: null,
    packages: [],
    openAsk: 'ask',
    freeForService: true,
    corkage: false,
    capacityBlock: false,
  };
}

const priceOk = (cents: Cents | null): cents is Cents => cents !== null && Number.isInteger(cents) && cents >= 1 && cents <= MAX_ROOM_FEE;

/** 这份收费方案哪里不对；没问题返回 null。服务端保存、后台弹窗共用 */
export function feePlanProblem(plan: RoomFeePlan, source: RoomSource): string | null {
  if (!FEE_MODES_BY_SOURCE[source].includes(plan.mode)) {
    return `这类房间的收费只能选${FEE_MODES_BY_SOURCE[source].map((m) => `「${FEE_MODE_LABELS[m]}」`).join('')}`;
  }
  if (!Number.isInteger(plan.minHours) || plan.minHours < 0 || plan.minHours > MAX_MIN_HOURS) return `起开时长是 0–${MAX_MIN_HOURS} 小时`;
  if (!Number.isInteger(plan.graceMinutes) || plan.graceMinutes < 0 || plan.graceMinutes > MAX_GRACE_MINUTES) return `不加收的分钟数是 0–${MAX_GRACE_MINUTES}`;
  if (plan.packages.length > MAX_FEE_PACKAGES) return `套餐最多 ${MAX_FEE_PACKAGES} 档`;
  for (const p of plan.packages) {
    if (!Number.isInteger(p.hours) || p.hours < 1 || p.hours > MAX_PACKAGE_HOURS) return `套餐时长是 1–${MAX_PACKAGE_HOURS} 小时`;
    if (!priceOk(p.price)) return '套餐价要在 ¥0.01 到 ¥100,000 之间';
  }
  for (let i = 1; i < plan.packages.length; i += 1) {
    const [a, b] = [plan.packages[i - 1]!, plan.packages[i]!];
    if (b.hours <= a.hours) return '套餐按小时数从少到多填，同样的小时数只填一档';
    if (b.price <= a.price) return `${b.hours} 小时的套餐要比 ${a.hours} 小时的贵`;
  }
  if (plan.mode !== 'hourly' && plan.hourPrice !== null) return '只有按小时收费填每小时价';
  if (plan.mode !== 'hotel' && plan.nightPrice !== null) return '只有客房填过夜价';
  switch (plan.mode) {
    case 'none':
      if (plan.packages.length > 0) return '不收房费的房型不填套餐';
      if (plan.autoPackage) return '不收房费的房型不用「满额自动转」';
      return null;
    case 'hourly':
      if (!priceOk(plan.hourPrice)) return '请填每小时价（¥0.01 到 ¥100,000）';
      if (plan.autoPackage && plan.packages.length === 0) return '勾了「满额自动转」要填至少一档套餐';
      return null;
    case 'package':
      if (plan.packages.length === 0) return '只卖套餐的房型至少填一档套餐';
      if (plan.minHours !== 0) return '只卖套餐的房型不设起开时长';
      if (plan.autoPackage) return '只卖套餐的房型超时自动升档，不用勾「满额自动转」';
      return null;
    case 'hotel':
      if (!priceOk(plan.nightPrice)) return '请填过夜价（¥0.01 到 ¥100,000）';
      if (plan.minHours !== 0) return '客房不设起开时长';
      if (plan.autoPackage) return '客房钟点超时转过夜，不用勾「满额自动转」';
      return null;
  }
}

/** 房型改了种类以后，原来的收费方式可能这一类选不了了（比如技师服务房改成客房）：价格总览标红，第 3 批按没定价处理 */
export const feePlanFits = (plan: Pick<RoomFeePlan, 'mode'>, source: RoomSource) => FEE_MODES_BY_SOURCE[source].includes(plan.mode);

/** 价格写成短的样子：¥88、¥99.50 */
export const feeYuan = (cents: Cents) => formatYuan(cents).replace(/\.00$/, '');

const packagesText = (list: readonly FeePackage[]) => list.map((p) => `${p.hours} 小时 ${feeYuan(p.price)}`).join(' / ');

/** 价格总览、房型详情里的一行（照运营表的写法，第 3.3 节） */
export function feePlanText(plan: RoomFeePlan): string {
  switch (plan.mode) {
    case 'none':
      return '不收房费';
    case 'hourly': {
      const head = `按小时 ${feeYuan(plan.hourPrice ?? 0)}${plan.minHours > 0 ? `，起开 ${plan.minHours} 小时` : ''}`;
      if (plan.packages.length === 0) return `${head}，不封顶`;
      return `${head}；${packagesText(plan.packages)}${plan.autoPackage ? ' 满额转' : ''}`;
    }
    case 'package':
      return `只卖套餐：${packagesText(plan.packages)}`;
    case 'hotel':
      return `过夜 ${feeYuan(plan.nightPrice ?? 0)}${plan.packages.length > 0 ? `；钟点 ${packagesText(plan.packages)}` : ''}`;
  }
}

/** 收费之外的几样，价格总览「开房规则」那一列 */
export function feePlanRulesText(plan: RoomFeePlan): string {
  const parts: string[] = [];
  if (plan.mode !== 'none') {
    parts.push(OPEN_ASK_LABELS[plan.openAsk]);
    if (plan.mode === 'hourly') parts.push(`整点后 ${plan.graceMinutes} 分钟内不加收`);
    if (plan.mode === 'hotel') parts.push(`钟点宽限 ${plan.graceMinutes} 分钟`);
    if (plan.freeForService) parts.push('做按摩开的房不计费');
  }
  if (plan.corkage) parts.push('能挂开瓶费');
  if (plan.capacityBlock) parts.push('超人数拦住');
  return parts.join('，');
}
