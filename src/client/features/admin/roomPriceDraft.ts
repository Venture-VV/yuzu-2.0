// 房间价格表 5d-2（docs/ROOM_PRICE_TABLE.md 第 3 节）：一行收费的表单草稿（金额是输入框里的元）↔ RoomPricePlan（分），
// 以及试算用的时间线。纯函数，页面与用例共用；核对照 @shared/room-price-plan（与服务端同一套）。
import { centsToInput, parseYuan } from '@shared/money';
import { zonedTime } from '@shared/business-date';
import { DEFAULT_FREE_MINUTES, fullPricePlan, roomPricePlanProblem, type PlanClock, type RoomPriceMode, type RoomPricePlan, type RoomPriceTimeline } from '@shared/room-price-plan';

export interface PlanDraft {
  mode: RoomPriceMode;
  freeMinutes: string;
  startPrice: string;
  startHours: string;
  hourPrice: string;
  capPrice: string;
  capHours: string;
  overnightPrice: string;
  tiers: { hours: string; price: string }[];
  graceMinutes: string;
}

const money = (c: number | null | undefined) => (c === null || c === undefined ? '' : centsToInput(c));
const int = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));

export function planDraftOf(plan: RoomPricePlan | null, mode: RoomPriceMode = 'hourly'): PlanDraft {
  const p = plan ?? { mode };
  return {
    mode: p.mode,
    freeMinutes: p.mode === 'massage' ? int(p.freeMinutes ?? DEFAULT_FREE_MINUTES) : '',
    startPrice: money(p.startPrice),
    startHours: int(p.startHours),
    hourPrice: money(p.hourPrice),
    capPrice: money(p.capPrice),
    capHours: int(p.capHours),
    overnightPrice: money(p.overnightPrice),
    tiers: (p.tiers ?? []).map((t) => ({ hours: String(t.hours), price: centsToInput(t.price) })),
    graceMinutes: int(p.graceMinutes),
  };
}

/** 每种收法填哪几格（其余格子不显示、不提交） */
export const DRAFT_FIELDS: Record<RoomPriceMode, readonly (keyof PlanDraft)[]> = {
  massage: ['freeMinutes', 'hourPrice', 'overnightPrice', 'graceMinutes'],
  hourly: ['startPrice', 'startHours', 'hourPrice', 'capPrice', 'capHours', 'overnightPrice', 'graceMinutes'],
  package: ['tiers', 'graceMinutes'],
  hotel: ['startPrice', 'startHours', 'hourPrice', 'overnightPrice', 'graceMinutes'],
  person: ['startPrice', 'startHours', 'hourPrice', 'graceMinutes'],
  free: [],
};

const LABELS: Record<string, string> = {
  freeMinutes: '下钟后免费几分钟',
  startPrice: '起开价',
  startHours: '起开几小时',
  hourPrice: '之后每小时',
  capPrice: '封顶价',
  capHours: '封顶几小时',
  overnightPrice: '过夜价',
  graceMinutes: '整点后几分钟不加收',
};

/** 草稿 → 收费方案；填得不对返回哪里不对（与服务端同一套核对） */
export function planOfDraft(d: PlanDraft): RoomPricePlan | string {
  const fields = DRAFT_FIELDS[d.mode];
  const plan: RoomPricePlan = { mode: d.mode };
  for (const f of fields) {
    if (f === 'mode' || f === 'tiers') continue;
    const v = d[f].trim();
    if (!v) continue;
    if (f === 'startPrice' || f === 'hourPrice' || f === 'capPrice' || f === 'overnightPrice') {
      const c = parseYuan(v);
      if (c === null || c <= 0) return `「${LABELS[f]}」要填金额，如 88、19.9`;
      plan[f] = c;
    } else {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0) return `「${LABELS[f]}」要填整数`;
      plan[f] = n;
    }
  }
  if (fields.includes('tiers')) {
    const tiers: { hours: number; price: number }[] = [];
    for (const [i, t] of d.tiers.entries()) {
      if (!t.hours.trim() && !t.price.trim()) continue;
      const hours = Number(t.hours);
      const price = parseYuan(t.price);
      if (!Number.isInteger(hours) || hours < 1) return `第 ${i + 1} 档的小时数要填整数`;
      if (price === null || price <= 0) return `第 ${i + 1} 档要填金额`;
      tiers.push({ hours, price });
    }
    plan.tiers = tiers.sort((a, b) => a.hours - b.hours);
  }
  const full = fullPricePlan(plan);
  return roomPricePlanProblem(full) ?? full;
}

// ───────────────────────── 试算 ─────────────────────────

/** 试算填的场景（时刻都是门店时区的「YYYY-MM-DDTHH:MM」） */
export interface TryScene {
  /** 开房 / 入住 / 按摩后计时的最后一位下钟 */
  start: string;
  /** 客人走、退房的时刻 */
  end: string;
  /** 只卖套餐：开房选的几小时档 */
  tierHours: number;
  /** 客房：入住选钟点还是过夜 */
  stay: 'clock' | 'night';
  /** 按人按小时：几位（同时登记、同时走） */
  people: number;
  /** 按摩后计时：免费到点后前台点了「还在」 */
  stillHere: boolean;
}

/** 「YYYY-MM-DDTHH:MM」按门店时区 → 时刻（毫秒）；写不对 null */
export function zonedMs(text: string, timeZone: string): number | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  return zonedTime(m[1]!, Number(m[2]), Number(m[3]), timeZone).getTime();
}

/** 场景 → 5a 的时间线与结束时刻；填得不对返回原因 */
export function tryTimeline(plan: RoomPricePlan, s: TryScene, clock: PlanClock): { timeline: RoomPriceTimeline; endMs: number } | string {
  const start = zonedMs(s.start, clock.timeZone);
  const end = zonedMs(s.end, clock.timeZone);
  if (start === null || end === null) return '时刻写成 年-月-日 时:分';
  if (end < start) return '走的时刻不能早于开始';
  switch (plan.mode) {
    case 'free':
      return { timeline: { mode: 'free' }, endMs: end };
    case 'massage': {
      // 按摩一小时、start 是最后一位下钟；点了「还在」的从免费结束那一刻起算
      const freeEnd = start + (plan.freeMinutes ?? DEFAULT_FREE_MINUTES) * 60_000;
      return { timeline: { mode: 'massage', services: [{ startMs: start - 3_600_000, endMs: start }], stillHereAt: s.stillHere && end > freeEnd ? [freeEnd] : [] }, endMs: end };
    }
    case 'hourly':
      return { timeline: { mode: 'hourly', startMs: start }, endMs: end };
    case 'package':
      return { timeline: { mode: 'package', startMs: start, tierHours: s.tierHours }, endMs: end };
    case 'hotel':
      return { timeline: { mode: 'hotel', stay: s.stay, checkInMs: start }, endMs: end };
    case 'person':
      if (!Number.isInteger(s.people) || s.people < 1 || s.people > 20) return '几位填 1–20';
      return { timeline: { mode: 'person', bands: Array.from({ length: s.people }, (_, i) => ({ band: `第 ${i + 1} 位`, startMs: start, endMs: end })) }, endMs: end };
  }
}
