// 技师板块第 2 批（docs/TECH_1216.md 第 4 节，店主 2026-12-16）：候钟室大屏（原「上钟轮播」，地址、岗位不变）与播报的算法，前后端共用、只读。
//   · 每个工种一列本工种排位：顶上是准备中的（派了还没接 / 接了还没起钟，带倒计时），再是排队的前 3 位（第一位放大写「准备」），
//     下面的匀速向上滚（不满一屏不滚；减少动态效果时每 10 秒翻一页）；在钟上、暂离的不上卡，只在列尾写人数和 10 分钟内回队的（JF10）。
//     第 4 批（多工种与总排位，JF1）：最左加一列全店「总排位」（kind = null；只有一个工种列时不加，和那一列一样）；
//     工种列收会做这个工种的人（主工种或兼做），兼做的卡片带「兼」字；卡片小字写「总第几」（总排位那一列里排第几）。
//     兼做的人、准备中的钟单会在几列里都出现，字幕与播报按编号去重。
//   · 倒计时：接单、起钟的时限与变橙的提前量读「技师规则 → 钟房提醒」（第 3 批，/api/tech-board 带的 alerts，默认接单 5、起钟 10 分钟，JF4）；
//     超时变红；没开手机端的用「叫号 → 到房」当起钟时限（JF5）。手机端派单的截止以服务端记的为准。
//   · 底部字幕：缺人（第 1 批的缺技师）、超时、快超时、新派单一条条走。
//   · 播报：在叫号之外加「接单快超时」「起钟快超时」「起钟超时（每隔几分钟 1 次、最多几次，照设置）」「超时没接，改派 n 号 / 转缺技师」
//     「某工种缺技师满 5 分钟」「某工种第一位换人」，各自听设置里的开关（nearDeadline、timeout、shortage、firstChanged）；
//     每一条有自己的编号，念过的不再念，页面刚打开时已经有的不补念，错过了时间窗的不补念（planCues）。
// 时刻一律按门店系统的钟（服务端给的 serverTime、页面的 serverNowMs），不按设备的钟。

import { DEFAULT_CLOCKROOM_ALERTS, type ClockroomAlerts } from './clockroom-alerts';
import { kindName, SHORT_ALERT_MINUTES } from './clockroom-board';
import type { TechBoardReassign, TechBoardSession, TechBoardTech, TechBoardView } from './tech-board';

/** 每列顶上固定几位（排队的，准备中的另算、都固定） */
export const WAITING_PIN = 3;
/** 列尾写「10 分钟内回队」的 */
export const WAITING_SOON_MINUTES = 10;
/** 减少动态效果时每页停几秒 */
export const WAITING_PAGE_SECONDS = 10;
/** 匀速滚动：每一行走几秒 */
export const WAITING_ROLL_SECONDS_PER_ROW = 2.5;
/** 字幕里「新派单」留多久 */
export const NEW_DISPATCH_MINUTES = 3;
/** 播报与时限：照「技师规则 → 钟房提醒」（第 3 批）换算 */
export interface WaitingRules {
  acceptMinutes: number;
  startMinutes: number;
  /** 没开手机端的「叫号 → 到房」时限（服务端照 JF5 定好给的；没给的照起钟时限） */
  arriveMinutes: number;
  /** 剩几秒变橙、念一次 */
  acceptWarnSeconds: number;
  startWarnSeconds: number;
  /** 起钟超时每隔几分钟再念、最多念几次 */
  startRepeatMinutes: number;
  startRepeatTimes: number;
  /** 播报开关：快超时、超时与改派、缺技师、第一位换人 */
  nearDeadline: boolean;
  timeout: boolean;
  shortage: boolean;
  firstChange: boolean;
}

type AlertsPart = Pick<ClockroomAlerts, 'acceptMinutes' | 'acceptWarnMinutes' | 'startMinutes' | 'startWarnMinutes' | 'startRepeatMinutes' | 'startRepeatTimes' | 'announce'>;
/** 钟房提醒设置 → 大屏用的这几样（升级前的服务端没带设置的照默认值） */
export function waitingRulesOf(a: AlertsPart | null | undefined, arriveMinutes?: number): WaitingRules {
  const x = a ?? DEFAULT_CLOCKROOM_ALERTS;
  return {
    acceptMinutes: x.acceptMinutes,
    startMinutes: x.startMinutes,
    arriveMinutes: arriveMinutes ?? x.startMinutes,
    acceptWarnSeconds: x.acceptWarnMinutes * 60,
    startWarnSeconds: x.startWarnMinutes * 60,
    startRepeatMinutes: x.startRepeatMinutes,
    startRepeatTimes: x.startRepeatTimes,
    nearDeadline: x.announce.nearDeadline,
    timeout: x.announce.timeout,
    shortage: x.announce.shortage,
    firstChange: x.announce.firstChanged,
  };
}
export const DEFAULT_WAITING_RULES: WaitingRules = waitingRulesOf(DEFAULT_CLOCKROOM_ALERTS);

export type PrepStage = 'accept' | 'start';
export type PrepTone = 'ok' | 'warn' | 'late';
/** 准备中的一张钟单：在哪一步、截止时刻（毫秒）、剩多少毫秒（超时为负）、颜色 */
export interface PrepClock {
  stage: PrepStage;
  deadline: number;
  leftMs: number;
  tone: PrepTone;
  /** 手机端超时没接、系统已处理过（排到队尾，没改派的钟单还在他名下） */
  expired: boolean;
}

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);

/**
 * 这张待上钟的钟单现在在哪一步：
 *   手机端派了还没接（pending）→ 接单，截止是服务端记的接单截止；超时没接（expired）→ 接单、红；
 *   手机端接了（accepted）→ 起钟，截止是服务端记的起钟截止；
 *   没开手机端的 → 起钟，截止 = 准备截止（泡池准备期派的）或服务端给的起算点 arriveFrom + 到房时限（JF5；重叫过、接着前一钟派的从更晚的那一刻，
 *   与钟房看板、服务端起钟超时同一个起算点；老服务端没给的照最后一次叫号）。
 */
export function prepClockOf(s: TechBoardSession, now: number, rules: WaitingRules = DEFAULT_WAITING_RULES): PrepClock {
  const called = ms(s.calledAt);
  // 升级前的服务端没带最后一次叫号，照第一次叫号
  const lastCalled = ms(s.lastCalledAt ?? s.calledAt);
  // 「叫号 → 到房」的起算点照服务端给的（与钟房看板、起钟超时同一个）；老服务端没给的照最后一次叫号
  const arriveFrom = s.arriveFrom ? ms(s.arriveFrom) : lastCalled;
  const m = s.mobile;
  let stage: PrepStage;
  let deadline: number;
  if (m && (m.status === 'pending' || m.status === 'expired')) {
    stage = 'accept';
    deadline = ms(m.acceptDeadline);
    if (!Number.isFinite(deadline)) deadline = called + rules.acceptMinutes * 60_000;
  } else {
    stage = 'start';
    deadline = m?.status === 'accepted' ? ms(m.startDeadline) : ms(s.prepUntil);
    // 手机端接了的照起钟时限；没开手机端的照服务端给的到房时限（JF5）
    if (!Number.isFinite(deadline)) deadline = m?.status === 'accepted' ? lastCalled + rules.startMinutes * 60_000 : arriveFrom + rules.arriveMinutes * 60_000;
  }
  const leftMs = deadline - now;
  const warn = (stage === 'accept' ? rules.acceptWarnSeconds : rules.startWarnSeconds) * 1000;
  const tone: PrepTone = leftMs <= 0 || m?.status === 'expired' ? 'late' : leftMs <= warn ? 'warn' : 'ok';
  return { stage, deadline, leftMs, tone, expired: m?.status === 'expired' };
}

/** 倒计时的字：「4:12」；超时的「超 3:05」 */
export function countdownText(leftMs: number): string {
  const s = Math.floor(Math.abs(leftMs) / 1000);
  const t = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  return leftMs > 0 ? t : `超 ${t}`;
}

export interface WaitingCard {
  techId: number;
  techNo: string;
  name: string;
  /** 本列第几（1 起）；准备中的为 null */
  rank: number | null;
  /** 总排位那一列里第几（第 4 批）；准备中的、不在总队里的为 null */
  totalRank?: number | null;
  /** 这一列的工种是他兼做的（第 4 批，卡片上写「兼」） */
  secondary?: boolean;
  /** 准备中的钟单（派了还没起钟的）；排队的为 null */
  prep: { sessionId: number; itemName: string; room: string | null; clock: PrepClock } | null;
}

export interface WaitingLane {
  /** 工种；总排位那一列（第 4 批）为 null */
  kind: string | null;
  title: string;
  prep: WaitingCard[];
  queue: WaitingCard[];
  serving: number;
  /** 在钟上、10 分钟内下钟回队的：剩几分钟（已经到点的写 0） */
  soon: { techNo: string; name: string; minutes: number }[];
  away: number;
  /** 这个工种缺几位、客人等了几分钟（第 1 批的缺技师）；不缺为 null */
  short: { count: number; minutes: number; since: string | null } | null;
}

/** 没设工种的技师归到哪一列（与钟房看板、缺技师同一个叫法） */
export const NO_KIND = kindName('');
const byNo = (a: { techNo: string }, b: { techNo: string }) => a.techNo.localeCompare(b.techNo, 'zh-CN', { numeric: true });

/** 每个工种一列（有在岗技师的工种才列）；列的先后照工种清单。有两列以上时最左加一列全店总排位（第 4 批） */
export function waitingLanes(view: TechBoardView, now: number, rules: WaitingRules = DEFAULT_WAITING_RULES): WaitingLane[] {
  const kindOf = (t: TechBoardTech) => t.kind || NO_KIND;
  /** 这位在哪几列：主工种在前，再是兼做的 */
  const kindsOf = (t: TechBoardTech) => [kindOf(t), ...(t.extraKinds ?? []).filter((k) => k && k !== t.kind)];
  const used = new Set(view.techs.flatMap(kindsOf));
  const kinds = [...view.kinds.filter((k) => used.has(k)), ...[...used].filter((k) => !view.kinds.includes(k)).sort((a, b) => (a === NO_KIND ? 1 : b === NO_KIND ? -1 : a.localeCompare(b, 'zh-CN')))];
  // 总排位那一列里排第几（只数排队的空闲技师，与各列的「本列第几」同一个数法）
  const totalOf = (t: TechBoardTech) => t.totalPosition ?? t.position;
  const totalRank = new Map(
    view.techs
      .filter((t) => t.status === 'idle' && totalOf(t) != null)
      .sort((a, b) => totalOf(a)! - totalOf(b)! || byNo(a, b))
      .map((t, i) => [t.id, i + 1] as const),
  );
  const lane = (kind: string | null, techs: TechBoardTech[], posOf: (t: TechBoardTech) => number | null | undefined): WaitingLane => {
    const secondary = (t: TechBoardTech) => kind !== null && kindOf(t) !== kind;
    const prep: WaitingCard[] = [];
    for (const t of techs.filter((x) => x.status === 'waiting')) {
      const s = view.sessions.filter((x) => x.technicianId === t.id && x.status === 'waiting').sort((a, b) => a.id - b.id)[0];
      if (!s) continue;
      prep.push({
        techId: t.id,
        techNo: t.techNo,
        name: t.name,
        rank: null,
        totalRank: null,
        secondary: secondary(t),
        prep: { sessionId: s.id, itemName: s.itemName, room: s.room, clock: prepClockOf(s, now, rules) },
      });
    }
    prep.sort((a, b) => a.prep!.clock.deadline - b.prep!.clock.deadline || byNo(a, b));
    const queue = techs
      .filter((t) => t.status === 'idle' && posOf(t) != null)
      .sort((a, b) => posOf(a)! - posOf(b)! || byNo(a, b))
      .map((t, i): WaitingCard => ({ techId: t.id, techNo: t.techNo, name: t.name, rank: i + 1, totalRank: totalRank.get(t.id) ?? null, secondary: secondary(t), prep: null }));
    const serving = techs.filter((t) => t.status === 'serving');
    const soon = serving
      .flatMap((t) => {
        const end = view.sessions.find((s) => s.technicianId === t.id && s.status === 'serving')?.plannedEnd;
        if (!end) return [];
        const minutes = Math.max(0, Math.ceil((Date.parse(end) - now) / 60_000));
        return minutes <= WAITING_SOON_MINUTES ? [{ techNo: t.techNo, name: t.name, minutes }] : [];
      })
      .sort((a, b) => a.minutes - b.minutes || byNo(a, b));
    const sh = kind === null ? undefined : (view.shortage ?? []).find((k) => k.kind === kind && k.short > 0);
    const short = sh ? { count: sh.short, minutes: sh.since ? Math.max(0, Math.floor((now - Date.parse(sh.since)) / 60_000)) : 0, since: sh.since } : null;
    return { kind, title: kind ?? TOTAL_LANE_TITLE, prep, queue, serving: serving.length, soon, away: techs.filter((t) => t.status === 'rest').length, short };
  };
  const lanes = kinds.map((kind) =>
    lane(
      kind,
      view.techs.filter((t) => kindsOf(t).includes(kind)),
      // 本工种的排位：主工种用 position，兼做的用 kindPositions（升级前的服务端没有，按主工种的号）
      (t) => (kindOf(t) === kind ? t.position : (t.kindPositions?.[kind] ?? null)),
    ),
  );
  return lanes.length > 1 ? [lane(null, view.techs, totalOf), ...lanes] : lanes;
}

/** 总排位那一列的标题 */
export const TOTAL_LANE_TITLE = '总排位';

/** 去掉同一编号的（兼做的人、准备中的钟单在几列里都有） */
const uniqueBy = <T extends { key: string }>(list: T[]): T[] => {
  const seen = new Set<string>();
  return list.filter((x) => (seen.has(x.key) ? false : (seen.add(x.key), true)));
};

/** 列尾的一行：「上钟 6 · 即将回队 09 老周 8 分 · 暂离 1」 */
export function laneFootText(l: WaitingLane): string {
  const parts = [`上钟 ${l.serving}`];
  if (l.soon.length) parts.push(`即将回队 ${l.soon.map((s) => `${s.techNo} ${s.name} ${s.minutes} 分`).join('、')}`);
  if (l.away) parts.push(`暂离 ${l.away}`);
  return parts.join(' · ');
}

const who = (c: { techNo: string; name: string }) => `${c.techNo} 号${c.name}`;
const STAGE_WORD: Record<PrepStage, string> = { accept: '接单', start: '起钟' };

export interface TickerItem {
  key: string;
  tone: 'new' | 'warn' | 'late';
  text: string;
}

/** 底部字幕：超时的在前，再是快超时的，最后是新派单（派了 3 分钟以内、还没到快超时的） */
export function waitingTicker(view: TechBoardView, lanes: readonly WaitingLane[], now: number): TickerItem[] {
  const late: TickerItem[] = [];
  const warn: TickerItem[] = [];
  const fresh: TickerItem[] = [];
  const short: TickerItem[] = lanes.flatMap((l) =>
    l.short && l.kind !== null
      ? [{ key: `short:${l.kind}`, tone: l.short.minutes >= SHORT_ALERT_MINUTES ? ('late' as const) : ('warn' as const), text: `${l.title} 缺 ${l.short.count} 位，客人已等 ${l.short.minutes} 分钟` }]
      : [],
  );
  for (const l of lanes)
    for (const c of l.prep) {
      const p = c.prep!;
      const room = p.room ? ` · ${p.room}` : '';
      if (p.clock.tone === 'late')
        late.push({ key: `late:${p.sessionId}`, tone: 'late', text: p.clock.stage === 'accept' ? `${who(c)} 超时没接${room}` : `${who(c)} 起钟超时，请立即到${p.room ?? '房间'}` });
      else if (p.clock.tone === 'warn') warn.push({ key: `warn:${p.sessionId}`, tone: 'warn', text: `${who(c)} 还剩 ${countdownText(p.clock.leftMs)} ${STAGE_WORD[p.clock.stage]}${room}` });
      else {
        const s = view.sessions.find((x) => x.id === p.sessionId);
        if (s && now - Date.parse(s.calledAt) <= NEW_DISPATCH_MINUTES * 60_000) fresh.push({ key: `new:${p.sessionId}`, tone: 'new', text: `新派单 ${who(c)} · ${p.itemName}${room}` });
      }
    }
  return uniqueBy([...short, ...late, ...warn, ...fresh]);
}

export interface WaitingCue {
  /** 同一条只念一次：钟单 + 哪一种 + 第几次 */
  key: string;
  text: string;
}

/**
 * 现在该念的提醒（每条带编号；planCues 去掉念过的），各自听设置里的开关：
 *   快超时（nearDeadline）：接单、起钟剩几分钟；超时（timeout）：起钟超时按设置隔几分钟再念、最多几次，
 *   手机端超时没接（系统已排到队尾、钟单还在他名下的）念「超时没接」，近 10 分钟系统改派了的念「超时没接，改派 n 号」；
 *   缺技师（shortage）：某工种缺人、客人等满 5 分钟念一次（同一段缺人只念一次）
 */
export function waitingCues(lanes: readonly WaitingLane[], rules: WaitingRules = DEFAULT_WAITING_RULES, reassigns: readonly TechBoardReassign[] = []): WaitingCue[] {
  const short: WaitingCue[] = [];
  const late: WaitingCue[] = [];
  const soon: WaitingCue[] = [];
  if (rules.shortage)
    for (const l of lanes)
      if (l.kind !== null && l.short && l.short.minutes >= SHORT_ALERT_MINUTES)
        short.push({ key: `short:${l.kind}:${l.short.since ?? ''}`, text: `${l.title}缺 ${l.short.count} 位，客人已等 ${l.short.minutes} 分钟` });
  if (rules.timeout) for (const r of reassigns) if (r.to) late.push({ key: `reassign:${r.id}`, text: `${r.from}超时没接，改派 ${r.to}，请接单` });
  for (const l of lanes)
    for (const c of l.prep) {
      const p = c.prep!;
      const { stage, leftMs, tone, expired } = p.clock;
      if (stage === 'accept') {
        // 到点还没被系统处理的先不念：系统处理后要么改派（上面那条），要么排到队尾、钟单还在他名下（这一条）
        if (tone === 'late') {
          if (expired && rules.timeout) late.push({ key: `accept-late:${p.sessionId}`, text: `${who(c)}超时没接` });
        } else if (tone === 'warn' && rules.nearDeadline) soon.push({ key: `accept-soon:${p.sessionId}`, text: `${who(c)}，还有 ${Math.max(1, Math.ceil(leftMs / 60_000))} 分钟，请接单` });
      } else if (tone === 'late') {
        const n = Math.floor(-leftMs / (rules.startRepeatMinutes * 60_000));
        if (rules.timeout && n < rules.startRepeatTimes) late.push({ key: `start-late:${p.sessionId}:${n}`, text: `${who(c)}已超时，请立即${p.room ? `到 ${p.room}` : '起钟'}` });
      } else if (tone === 'warn' && rules.nearDeadline) soon.push({ key: `start-soon:${p.sessionId}`, text: `${who(c)}，请尽快${p.room ? `到 ${p.room} ` : ''}起钟` });
    }
  return uniqueBy([...short, ...late, ...soon]);
}

/** 每列现在排第一的（工种 → 技师 id） */
export const laneFirsts = (lanes: readonly WaitingLane[]) => new Map(lanes.flatMap((l) => (l.kind !== null && l.queue[0] ? [[l.title, l.queue[0].techId] as const] : [])));

export interface CueMemory {
  spoken: Set<string>;
  firsts: Map<string, number>;
}

/**
 * 这一次该念哪几条（排在叫号后面依次念，不叠音）：
 *   第一次（memory 为 null，页面刚打开）只记下现在的样子、不念；
 *   之后只念新出来的编号；时间窗过了才取到的（例如 5 秒刷新一次，正好跨过了「剩 1 分钟」）不补；
 *   某工种第一位换了人（原来有人排第一、现在换成另一位）念「足疗下一位，5 号小雅，请准备」（rules.firstChange 关了不念）。
 * 静音不在这里管：调用方照样调用（记下念过），只是不出声、记漏了几条（不补念）。
 */
export function planCues(
  memory: CueMemory | null,
  lanes: readonly WaitingLane[],
  rules: WaitingRules = DEFAULT_WAITING_RULES,
  reassigns: readonly TechBoardReassign[] = [],
): { memory: CueMemory; due: WaitingCue[] } {
  const cues = waitingCues(lanes, rules, reassigns);
  const firsts = laneFirsts(lanes);
  const spoken = new Set(cues.map((c) => c.key));
  if (!memory) return { memory: { spoken, firsts }, due: [] };
  const due = cues.filter((c) => !memory.spoken.has(c.key));
  if (rules.firstChange)
    for (const l of lanes) {
      // 总排位那一列不念「下一位」（各工种列各念各的）
      if (l.kind === null) continue;
      const first = l.queue[0];
      const before = memory.firsts.get(l.title);
      if (first && before !== undefined && before !== first.techId) due.push({ key: `first:${l.title}:${first.techId}`, text: `${l.title}下一位，${who(first)}，请准备` });
    }
  return { memory: { spoken, firsts }, due };
}
