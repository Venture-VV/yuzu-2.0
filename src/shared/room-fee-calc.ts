// 房费怎么算（店主 2026-12-15 第 3 批 3a，docs/ROOM_BILLING_1215.md 第 4.2、4.5 节）：按房型的收费方案（@shared/room-fees）
// 与开始计费以来用了多久算应收。服务端结账、门店卡片、价格总览的试算共用这一份；金额整数分，时间按整分钟（不满一分钟的秒舍去）。
//   · 按小时（FJ7、FJ8）：每个整点后「不加收」那几分钟内不加收，过了按下一整小时；不满起开按起开收，没设起开的至少收一小时。
//   · 满额转套餐（FJ9）：按小时累计到套餐价就按套餐收（一样多也转）；套餐从开始计费起算，用完接着按小时、再满再转。几档的取最省的接法。
//   · 只卖套餐（FJ10）：开房选一档；超出（过了宽限）升到盖得住的最低一档；超过最长的一档，按最长的一档一档收，零头加盖得住的最便宜一档。
//   · 过夜 + 钟点（FJ11）：钟点过了宽限往上一档，都盖不住转过夜。
//   · 换房（FJ36、FJ43）：按小时的每一整小时按这一小时开始时所在房间的价，不重新起开；起开、不加收的分钟照第一次开始计费那间房；
//     满额转的套餐从第一次开始计费起算，价按这一轮套餐最后所在的房间。只卖套餐的按新房同一档补差价、只补不退。
//     收费方式不一样的房间之间换房，先结束计费再换（这里拒绝）；客房换房在入住单里办，这里不分段。
import type { Cents } from './money';
import { feeYuan, type FeePackage, type FeeMode, type RoomFeePlan } from './room-fees';

const MINUTE_MS = 60_000;
/** 最长算 90 天；再长多半是开始计费的时刻不对 */
export const MAX_FEE_MINUTES = 90 * 24 * 60;

/** 开房（开始计费）时选的：只卖套餐的一档、客房的钟点一档或过夜 */
export type FeeChoice = { kind: 'package'; hours: number } | { kind: 'clock'; hours: number } | { kind: 'night' };

/** 一段：从这一刻起在这间房。第一段的时刻就是开始计费的时刻，换房一次加一段 */
export interface FeeSegment {
  startMs: number;
  /** 开始计费或换进这间房那一刻的收费方案快照 */
  plan: RoomFeePlan;
  /** 房号 */
  room: string;
}

/** hourly 按小时；package 满额转的套餐；tier 只卖套餐的一档；clock 客房钟点；night 过夜 */
export type FeeLineKind = 'hourly' | 'package' | 'tier' | 'clock' | 'night';

export interface FeeLine {
  kind: FeeLineKind;
  room: string;
  /** 一份几小时（按小时为 1，过夜为 0） */
  hours: number;
  /** 一份多少钱（按小时是每小时价） */
  price: Cents;
  count: number;
  amount: Cents;
}

export interface FeeQuote {
  amount: Cents;
  /** 开始计费到结束（或现在）几分钟 */
  usedMinutes: number;
  lines: FeeLine[];
  /** 不满起开，按起开收的 */
  minimum: boolean;
  /** 客房钟点超时转了过夜 */
  overnight: boolean;
  /** 只卖套餐换房只补不退：按之前那间房算得更多，收的是那间房的（房号） */
  keptFrom: string | null;
  /** 现在这一轮套餐、档、钟点到哪一刻（卡片「12 小时套餐 ¥699 · 到 03:20」）；按小时、过夜的为 null */
  untilMs: number | null;
  /** 开始计费以来待过的房间（换过房的不止一间，明细带房号） */
  rooms: string[];
}

/** m 分钟按整点收几小时：每个整点后 grace 分钟内不加收，过了按下一整小时 */
export function billedHours(minutes: number, grace: number): number {
  if (minutes <= 0) return 0;
  const full = Math.floor(minutes / 60);
  return full + (minutes - full * 60 > grace ? 1 : 0);
}

const priceOk = (c: Cents | null): c is Cents => c !== null && Number.isInteger(c) && c > 0;
const packagesOk = (list: readonly FeePackage[]) => list.every((p) => Number.isInteger(p.hours) && p.hours > 0 && priceOk(p.price));
const sortedPackages = (list: readonly FeePackage[]) => list.slice().sort((a, b) => a.hours - b.hours);

/** 这一段从第几分钟起（相对开始计费） */
interface Seg {
  at: number;
  plan: RoomFeePlan;
  room: string;
}

type Quote = Omit<FeeQuote, 'rooms'>;

function emptyQuote(used: number): Quote {
  return { amount: 0, usedMinutes: used, lines: [], minimum: false, overnight: false, keptFrom: null, untilMs: null };
}

function pushLine(lines: FeeLine[], line: Omit<FeeLine, 'amount'>) {
  const last = lines[lines.length - 1];
  if (last && last.kind === line.kind && last.room === line.room && last.hours === line.hours && last.price === line.price) {
    last.count += line.count;
    last.amount = last.price * last.count;
  } else lines.push({ ...line, amount: line.price * line.count });
}

const sumLines = (lines: readonly FeeLine[]) => lines.reduce((s, l) => s + l.amount, 0);

// ───────────────────────── 按小时（可满额转套餐） ─────────────────────────

type Step = { kind: 'tail'; hours: number } | { kind: 'package'; seg: number; pkg: FeePackage };

function hourlyQuote(segs: readonly Seg[], used: number, startMs: number): Quote | string {
  for (const s of segs) {
    if (!priceOk(s.plan.hourPrice)) return `${s.room} 没定每小时价`;
    if (s.plan.autoPackage && !packagesOk(s.plan.packages)) return `${s.room} 的套餐没填好`;
  }
  const first = segs[0]!.plan;
  const grace = first.graceMinutes;
  const natural = billedHours(used, grace);
  const total = Math.max(natural, first.minHours, 1);
  /** 第 minute 分钟在哪一段 */
  const segAt = (minute: number) => {
    let i = 0;
    while (i + 1 < segs.length && segs[i + 1]!.at <= minute) i += 1;
    return i;
  };
  // 第 k 小时（从 0 数）按这一小时开始时所在房间的价；prefix[k] 是前 k 小时一共多少
  const slotSeg = Array.from({ length: total }, (_, k) => segAt(k * 60));
  const prefix = [0];
  for (let k = 0; k < total; k += 1) prefix.push(prefix[k]! + segs[slotSeg[k]!]!.plan.hourPrice!);
  // best[o]：从第 o 小时起到结束最少收多少、怎么接（o > 0 的都在一轮套餐之后，不再起开）
  const last = Math.ceil(used / 60);
  const best: { cost: number; step: Step | null }[] = [];
  for (let o = last; o >= 0; o -= 1) {
    if (o > 0 && o * 60 >= used) {
      best[o] = { cost: 0, step: null };
      continue;
    }
    const tail = o === 0 ? total : billedHours(used - o * 60, grace);
    let pick: { cost: number; step: Step | null } = { cost: prefix[o + tail]! - prefix[o]!, step: { kind: 'tail', hours: tail } };
    segs.forEach((s, i) => {
      if (!s.plan.autoPackage) return;
      for (const pkg of s.plan.packages) {
        const end = o + pkg.hours;
        // 套餐价按这一轮最后所在的房间（还在这一轮里的就是现在这间）
        if (segAt(Math.max(o * 60, Math.min(end * 60, used) - 1)) !== i) continue;
        const cost = pkg.price + (end * 60 >= used ? 0 : best[end]!.cost);
        if (cost <= pick.cost && (pick.step?.kind !== 'package' || cost < pick.cost)) pick = { cost, step: { kind: 'package', seg: i, pkg } };
      }
    });
    best[o] = pick;
  }
  const lines: FeeLine[] = [];
  let untilMs: number | null = null;
  let o = 0;
  for (;;) {
    const step = best[o]?.step;
    if (!step) break;
    if (step.kind === 'tail') {
      for (let k = o; k < o + step.hours; k += 1) {
        const s = segs[slotSeg[k]!]!;
        pushLine(lines, { kind: 'hourly', room: s.room, hours: 1, price: s.plan.hourPrice!, count: 1 });
      }
      untilMs = null;
      break;
    }
    pushLine(lines, { kind: 'package', room: segs[step.seg]!.room, hours: step.pkg.hours, price: step.pkg.price, count: 1 });
    o += step.pkg.hours;
    untilMs = o * 60 > used ? startMs + o * 60 * MINUTE_MS : null;
    if (o * 60 >= used) break;
  }
  // 还在起开的几小时里（起开 2 小时：用了 1 小时 30 分、2 小时 5 分都是「起开 2 小时」）
  const minimum = best[0]!.step?.kind === 'tail' && first.minHours > 0 && natural <= first.minHours;
  return { amount: sumLines(lines), usedMinutes: used, lines, minimum, overnight: false, keptFrom: null, untilMs };
}

// ───────────────────────── 只卖套餐 ─────────────────────────

interface TierFee {
  lines: FeeLine[];
  amount: number;
  /** 收的这几档一共盖到第几分钟 */
  until: number;
}

/** 盖得住 m 分钟的最便宜一档（一样便宜取短的）；list 从短到长 */
function cheapestCovering(list: readonly FeePackage[], m: number): FeePackage | null {
  let pick: FeePackage | null = null;
  for (const t of list) if (t.hours * 60 >= m && (!pick || t.price < pick.price)) pick = t;
  return pick;
}

function tierFee(seg: Seg, minutes: number, chosen: number): TierFee | string {
  const tiers = sortedPackages(seg.plan.packages);
  if (!tiers.length || !packagesOk(tiers)) return `${seg.room} 没设套餐`;
  const longest = tiers[tiers.length - 1]!;
  // 套餐只能往上改：从选的那一档（这间房没有就往上找，都没有按最长的一档）起
  const pool = tiers.filter((t) => t.hours >= chosen);
  const from = pool.length ? pool : [longest];
  const billable = Math.max(0, minutes - seg.plan.graceMinutes);
  const lines: FeeLine[] = [];
  const add = (t: FeePackage, count: number) => pushLine(lines, { kind: 'tier', room: seg.room, hours: t.hours, price: t.price, count });
  let until: number;
  if (billable <= longest.hours * 60) {
    const t = from.find((x) => x.hours * 60 >= billable)!;
    add(t, 1);
    until = t.hours * 60;
  } else {
    const blocks = Math.floor(billable / (longest.hours * 60));
    const rest = billable - blocks * longest.hours * 60;
    add(longest, blocks);
    until = blocks * longest.hours * 60;
    if (rest > 0) {
      const t = cheapestCovering(tiers, rest)!;
      add(t, 1);
      until += t.hours * 60;
    }
  }
  return { lines, amount: sumLines(lines), until };
}

function packageQuote(segs: readonly Seg[], used: number, startMs: number, choice: FeeChoice | null): Quote | string {
  if (choice?.kind !== 'package') return '只卖套餐的房要先选一档';
  const tiers = segs[0]!.plan.packages;
  if (!tiers.some((t) => t.hours === choice.hours)) return `${segs[0]!.room} 没有 ${choice.hours} 小时的档`;
  // 每间房按换出去那一刻（现在这间按现在）算；只补不退：之前哪间算得更多收那间的
  let kept: TierFee | null = null;
  let keptRoom: string | null = null;
  let current: TierFee | null = null;
  for (const [i, s] of segs.entries()) {
    const isLast = i === segs.length - 1;
    const fee = tierFee(s, isLast ? used : segs[i + 1]!.at, choice.hours);
    if (typeof fee === 'string') return fee;
    if (isLast) current = fee;
    else if (!kept || fee.amount > kept.amount) {
      kept = fee;
      keptRoom = s.room;
    }
  }
  const useKept = kept !== null && kept.amount > current!.amount;
  const fee = useKept ? kept! : current!;
  return {
    amount: fee.amount,
    usedMinutes: used,
    lines: fee.lines,
    minimum: false,
    overnight: false,
    keptFrom: useKept ? keptRoom : null,
    untilMs: current!.until > used ? startMs + current!.until * MINUTE_MS : null,
  };
}

// ───────────────────────── 过夜 + 钟点 ─────────────────────────

function hotelQuote(seg: Seg, used: number, startMs: number, choice: FeeChoice | null): Quote | string {
  const { plan, room } = seg;
  if (!priceOk(plan.nightPrice)) return `${room} 没定过夜价`;
  const night = (overnight: boolean): Quote => ({
    amount: plan.nightPrice!,
    usedMinutes: used,
    lines: [{ kind: 'night', room, hours: 0, price: plan.nightPrice!, count: 1, amount: plan.nightPrice! }],
    minimum: false,
    overnight,
    keptFrom: null,
    untilMs: null,
  });
  if (choice?.kind === 'night') return night(false);
  if (choice?.kind !== 'clock') return '客房要选过夜或钟点';
  const tiers = sortedPackages(plan.packages);
  if (!packagesOk(tiers) || !tiers.some((t) => t.hours === choice.hours)) return `${room} 没有 ${choice.hours} 小时的钟点`;
  const billable = Math.max(0, used - plan.graceMinutes);
  const t = tiers.find((x) => x.hours >= choice.hours && x.hours * 60 >= billable);
  if (!t) return night(true);
  return {
    amount: t.price,
    usedMinutes: used,
    lines: [{ kind: 'clock', room, hours: t.hours, price: t.price, count: 1, amount: t.price }],
    minimum: false,
    overnight: false,
    keptFrom: null,
    untilMs: startMs + t.hours * 60 * MINUTE_MS,
  };
}

// ───────────────────────── 入口 ─────────────────────────

/**
 * 从开始计费（第一段的时刻）到 endMs 应收多少房费。segments 按时刻从早到晚，换房一次一段；choice 是开房时选的（只卖套餐、客房要）。
 * 算不了返回原因（没定价、没选档、换房前后收费方式不一样……）。
 */
export function roomFeeQuote(segments: readonly FeeSegment[], endMs: number, choice: FeeChoice | null = null): FeeQuote | string {
  const head = segments[0];
  if (!head) return '还没开始计费';
  for (let i = 1; i < segments.length; i += 1) {
    if (segments[i]!.startMs < segments[i - 1]!.startMs || segments[i]!.startMs > endMs) return '换房的时刻要按先后、不能晚于结束';
  }
  const used = Math.max(0, Math.floor((endMs - head.startMs) / MINUTE_MS));
  if (used > MAX_FEE_MINUTES) return '计费超过 90 天，核对开始计费的时刻';
  const segs: Seg[] = segments.map((s) => ({ at: Math.max(0, Math.floor((s.startMs - head.startMs) / MINUTE_MS)), plan: s.plan, room: s.room }));
  const modes = new Set<FeeMode>(segs.map((s) => s.plan.mode));
  if (modes.size > 1) return '换房前后收费方式不一样，先结束计费再换';
  if (head.plan.mode === 'hotel' && segs.length > 1) return '客房换房在入住单里办，这里不分段';
  const q =
    head.plan.mode === 'none'
      ? emptyQuote(used)
      : head.plan.mode === 'hourly'
        ? hourlyQuote(segs, used, head.startMs)
        : head.plan.mode === 'package'
          ? packageQuote(segs, used, head.startMs, choice)
          : hotelQuote(segs[0]!, used, head.startMs, choice);
  return typeof q === 'string' ? q : { ...q, rooms: [...new Set(segs.map((s) => s.room))] };
}

/** 一条怎么写：「3 小时 ¥264」「12 小时套餐 ¥699 × 2」「6 小时档 ¥999」「钟点 3 小时 ¥399」「过夜 ¥599」；房间不止一间的带房号 */
export function feeLineText(l: FeeLine, withRoom = false): string {
  const room = withRoom ? `${l.room} ` : '';
  const times = l.count > 1 ? ` × ${l.count}` : '';
  switch (l.kind) {
    case 'hourly':
      return `${room}${l.count} 小时 ${feeYuan(l.amount)}`;
    case 'package':
      return `${room}${l.hours} 小时套餐 ${feeYuan(l.price)}${times}`;
    case 'tier':
      return `${room}${l.hours} 小时档 ${feeYuan(l.price)}${times}`;
    case 'clock':
      return `${room}钟点 ${l.hours} 小时 ${feeYuan(l.price)}`;
    case 'night':
      return `${room}过夜 ${feeYuan(l.price)}`;
  }
}

/** 整笔怎么写：「起开 2 小时 ¥176」「12 小时套餐 ¥699 + 1 小时 ¥88 = ¥787」「钟点超时转过夜 ¥599」 */
export function feeQuoteText(q: FeeQuote): string {
  if (!q.lines.length) return '不收房费';
  const withRoom = q.rooms.length > 1;
  let text = q.lines.map((l) => feeLineText(l, withRoom)).join(' + ');
  if (q.lines.length > 1 || (q.lines[0]!.kind !== 'hourly' && q.lines[0]!.count > 1)) text += ` = ${feeYuan(q.amount)}`;
  if (q.minimum) text = q.lines.length === 1 ? `起开 ${text}` : `${text}（起开）`;
  if (q.overnight) text = `钟点超时转${text}`;
  if (q.keptFrom) text += '（换房只补不退）';
  return text;
}

/**
 * 卡片上「这一轮到几点」前面那几个字：现在在套餐、档或钟点里的写它（「12 小时套餐」「6 小时档」「钟点 3 小时」），
 * 按小时、过夜、不收的为 null（第 4.4 节「12 小时套餐 ¥699 · 到 03:20」，第 3 批 3c）
 */
export function feeRoundText(q: FeeQuote): string | null {
  const last = q.lines.at(-1);
  if (q.untilMs === null || !last) return null;
  if (last.kind === 'package') return `${last.hours} 小时套餐`;
  if (last.kind === 'tier') return `${last.hours} 小时档`;
  if (last.kind === 'clock') return `钟点 ${last.hours} 小时`;
  return null;
}

/** 开房（开始计费）时能选的：只卖套餐的几档、客房的过夜与钟点几档；按小时、不收房费的不用选（空） */
export interface FeeChoiceOption {
  /** 「package:6」「clock:3」「night」 */
  value: string;
  label: string;
  choice: FeeChoice;
}

export function feeChoicesOf(plan: RoomFeePlan): FeeChoiceOption[] {
  const list = sortedPackages(plan.packages);
  if (plan.mode === 'package') return list.map((p) => ({ value: `package:${p.hours}`, label: `${p.hours} 小时档 ${feeYuan(p.price)}`, choice: { kind: 'package', hours: p.hours } }));
  if (plan.mode !== 'hotel') return [];
  return [
    ...(plan.nightPrice !== null ? [{ value: 'night', label: `过夜 ${feeYuan(plan.nightPrice)}`, choice: { kind: 'night' } as const }] : []),
    ...list.map((p) => ({ value: `clock:${p.hours}`, label: `钟点 ${p.hours} 小时 ${feeYuan(p.price)}`, choice: { kind: 'clock', hours: p.hours } as const })),
  ];
}
