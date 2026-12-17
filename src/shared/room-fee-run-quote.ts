// 计费单怎么算（房间价格表 5e-1，店主 2026-12-16，docs/ROOM_PRICE_TABLE.md 第 4 节、第 8 节第 2、4、10 条）：
// 门店开关「新房费计价」打开以后开始计费的房，计费单每一段存的是价格表那一行（房型）的收法快照（price），照 5a（@shared/room-price-plan）算；
// 5e 以前开始计费的单存的是旧收费方案（plan），照第 3 批的算法（@shared/room-fee-calc）收完，不中途变价（FJ47）。
// 结账、退房、门店卡片、开始计费时的起开都走这一份；金额整数分，门店的日子与钟点按传进来的门店时区（APP_TIMEZONE）。
import { formatYuan } from './money';
import { feeChoicesOf, feeQuoteText, feeRoundText, roomFeeQuote, type FeeChoice } from './room-fee-calc';
import { planQuoteText, ROOM_PRICE_MODE_LABELS, roomPriceQuote, type PlanClock, type PlanInterval, type RoomPricePlanFull, type RoomPriceTimeline } from './room-price-plan';
import type { RoomFeePlan } from './room-fees';

/** 价格表那一行在开始计费（或换进这间房）那一刻的快照 */
export interface FeeRunPrice {
  plan: RoomPricePlanFull;
  /** 房费记哪项营业额（JG21）：这一行的「营业额项」，没填的用房间类型名，再没有用房型名 */
  department: string;
  /**
   * 按摩后计时：这一段里技师上下钟的区间与前台点「还在」的时刻（5a 的时间线）。
   * 5e-1 先由「开始计费」当一次「还在」：开始计费的时刻要在最后一位下钟、免费到点以后（第 4.1 节第 3 条）
   */
  services?: PlanInterval[];
  stillHereAt?: number[];
}

/** 计费单的一段（与 room-fee-runs-core 的 FeeRunSegment 同形）：旧单带 plan，按价格表收的带 price */
export interface FeeRunSegmentLike {
  at: string;
  room: string;
  plan?: RoomFeePlan;
  price?: FeeRunPrice;
}

/** 计费单到某一刻：应收、开始以来几分钟、怎么算的、卡片上「这一轮」与到几点 */
export interface FeeRunQuote {
  amount: number;
  usedMinutes: number;
  /** 「起开 2 小时 ¥188 + 之后 2 小时 ¥176 = ¥364」 */
  text: string;
  /** 卡片「12 小时套餐 · 到 03:20」前面那几个字；没有的为 null */
  round: string | null;
  untilMs: number | null;
  /** 按摩后计时免费到点、还没确认（5e-2 接右栏「待确认」） */
  pending: boolean;
  /** 起开（开始计费那一刻）挂了几小时：明细的计费分钟用 */
  startHours: number;
  /** 按价格表收的为 true（明细记房型与营业额项） */
  priced: boolean;
}

const MINUTE_MS = 60_000;

/** 开始计费时能选的：只卖套餐的几档（「package:6」）；别的不用选 */
export function priceChoicesOf(plan: RoomPricePlanFull): { value: string; label: string; choice: FeeChoice }[] {
  if (plan.mode !== 'package') return [];
  return plan.tiers.map((t) => ({ value: `package:${t.hours}`, label: `${t.hours} 小时档 ${formatYuan(t.price)}`, choice: { kind: 'package', hours: t.hours } }));
}

/** 价格表的这几种收法 5e-1 能开始计费（技师服务房）；客房、按人按小时在入住单、使用单里收，接计费单在 5e-3 */
export function priceStartProblem(plan: RoomPricePlanFull): string | null {
  if (plan.mode === 'hotel' || plan.mode === 'person') return `${ROOM_PRICE_MODE_LABELS[plan.mode]}的房在入住单或使用单里收，这里不开始计费`;
  return null;
}

function priceTimeline(seg: FeeRunSegmentLike & { price: FeeRunPrice }, choice: FeeChoice | null, later: readonly PlanInterval[]): RoomPriceTimeline | string {
  const startMs = Date.parse(seg.at);
  const p = seg.price;
  switch (p.plan.mode) {
    case 'free':
      return { mode: 'free' };
    case 'hourly':
      return { mode: 'hourly', startMs };
    case 'package':
      if (choice?.kind !== 'package') return '只卖套餐的房要先选一档';
      return { mode: 'package', startMs, tierHours: choice.hours };
    case 'massage':
      return { mode: 'massage', services: [...(p.services ?? []), ...later], stillHereAt: p.stillHereAt ?? [startMs] };
    default:
      return priceStartProblem(p.plan)!;
  }
}

/**
 * 计费单到 atMs 这一刻应收多少。segments 按先后，换房一次一段；第一段带 price 的整张照价格表收（5e-1 换房只在同一个房型里，
 * 快照跟着带过去；换房型分段在 5e-2），否则照旧算法。later 是开始计费以后又上的钟（按摩后计时：上钟期间不计、下钟后再免费再确认，JG18）。
 * 算不了返回原因
 */
export function feeRunQuoteOf(segments: readonly FeeRunSegmentLike[], choice: FeeChoice | null, atMs: number, clock: PlanClock, later: readonly PlanInterval[] = []): FeeRunQuote | string {
  const head = segments[0];
  if (!head) return '还没开始计费';
  if (head.price) {
    const t = priceTimeline({ ...head, price: head.price }, choice, later);
    if (typeof t === 'string') return t;
    const q = roomPriceQuote(head.price.plan, t, atMs, clock);
    if (typeof q === 'string') return q;
    const startMs = Date.parse(head.at);
    const usedMinutes = Math.max(0, Math.floor((atMs - startMs) / MINUTE_MS));
    const tier = q.lines.filter((l) => l.kind === 'tier').at(-1);
    const round =
      q.untilMs === null
        ? null
        : q.pending
          ? '待确认'
          : tier
            ? tier.text.replace(/ ¥.*$/, '')
            : q.lines.some((l) => l.kind === 'night')
              ? '过夜'
              : q.lines.at(-1)?.kind === 'free'
                ? '下钟后免费'
                : null;
    const startHours = q.lines.filter((l) => l.kind === 'start' || l.kind === 'tier').reduce((n, l) => n + l.count, 0);
    return { amount: q.amount, usedMinutes, text: planQuoteText(q), round, untilMs: q.untilMs, pending: q.pending, startHours, priced: true };
  }
  if (segments.some((s) => !s.plan)) return '计费单的收费快照不全，请值班经理核对';
  const q = roomFeeQuote(
    segments.map((s) => ({ startMs: Date.parse(s.at), plan: s.plan!, room: s.room })),
    atMs,
    choice,
  );
  if (typeof q === 'string') return q;
  return {
    amount: q.amount,
    usedMinutes: q.usedMinutes,
    text: feeQuoteText(q),
    round: feeRoundText(q),
    untilMs: q.untilMs,
    pending: false,
    startHours: q.lines.reduce((n, l) => n + l.hours * l.count, 0),
    priced: false,
  };
}

/** 开始计费以前的卡片：能选的档、开始计费那一刻先挂多少（起开）怎么写 */
export function feeStartPreview(src: { price: RoomPricePlanFull } | { plan: RoomFeePlan }, atMs: number, clock: PlanClock): { choices: { value: string; label: string }[]; startText: string | null } {
  if ('price' in src) {
    const choices = priceChoicesOf(src.price).map((o) => ({ value: o.value, label: o.label }));
    if (choices.length || priceStartProblem(src.price)) return { choices, startText: null };
    const q = feeRunQuoteOf([{ at: new Date(atMs).toISOString(), room: '', price: { plan: src.price, department: '' } }], null, atMs, clock);
    // 按摩后计时开始计费那一刻不收（从免费结束起按小时）
    return { choices, startText: typeof q === 'string' || src.price.mode === 'massage' ? null : q.text };
  }
  const choices = feeChoicesOf(src.plan).map((o) => ({ value: o.value, label: o.label }));
  const q = choices.length ? null : roomFeeQuote([{ startMs: atMs, plan: src.plan, room: '' }], atMs);
  return { choices, startText: q && typeof q !== 'string' ? feeQuoteText(q) : null };
}
