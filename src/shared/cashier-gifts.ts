// 按摩礼遇与水吧赠饮（店主 2026-12-12 至 12-13，docs/CASHIER_GIFTS.md、docs/PENDING_DECISIONS.md AY1–AY15、WG1–WG8）。前后端共用的纯函数。
//
// 水吧赠饮（取代 8.2.19 的首杯免费）：选了门票（不是免票）的客人，水吧勾了「参与水吧赠送」的收费饮品，入场后第一杯就免；
//   从上一杯免费的那一单下单起满 N 小时（默认 2）以后点的才能再免一杯，不累计；一次点几杯免最贵的那一杯（一行几杯只免一杯的钱）。
// 按摩礼遇：结账时每张手牌按摩（价目表「按摩及助浴」）的金额，挂了会员的每满 ¥1600、没挂的每满 ¥1800 得一张，
//   减「对应时长的裸票」：12 小时档减 12 小时裸票价、24 小时档减 24 小时裸票价，减到这张票的档位价为止（含餐票只减裸票那部分）；
//   先减本牌的几张（价高的先），剩下的给同一张结账单里的同行（价高的先），抵不完的作废。

import { formatYuan } from './money';

/** 水吧赠饮：这一单（一次挂账）里能免的饮品行（已筛过水吧、参与赠送） */
export interface WaterGiftLine {
  lineId: number;
  unitPrice: number;
  amount: number;
}

/**
 * 这一单免哪一行（免一杯的钱）；不免为 null。lastGiftAt 是这位客人上一杯免费的那一单下单的时刻（作废了的不算），没有为 null
 */
export function waterGiftLine<T extends WaterGiftLine>(lines: readonly T[], lastGiftAt: Date | null, at: Date, hours: number): T | null {
  if (lastGiftAt && at.getTime() - lastGiftAt.getTime() < hours * 3_600_000) return null;
  let best: T | null = null;
  for (const l of lines) {
    if (l.unitPrice <= 0 || l.amount < l.unitPrice) continue;
    if (!best || l.unitPrice > best.unitPrice) best = l;
  }
  return best;
}

// ───────────────────────── 按摩礼遇 ─────────────────────────

/** 后台「前台规则」里的按摩礼遇（AY15）：金额都是分 */
export interface MassageGiftRules {
  enabled: boolean;
  /** 挂了会员的每满多少得一张（默认 ¥1600） */
  memberEvery: number;
  /** 没挂会员的每满多少得一张（默认 ¥1800） */
  guestEvery: number;
  /** 12 小时档、24 小时档的裸票价（默认 ¥499 / ¥599）：每张票最多减这么多 */
  bare12h: number;
  bare24h: number;
}

export const DEFAULT_MASSAGE_GIFT_RULES: MassageGiftRules = { enabled: true, memberEvery: 160_000, guestEvery: 180_000, bare12h: 49_900, bare24h: 59_900 };
/** 门槛最多 ¥100,000、裸票价最多 ¥10,000 */
export const MAX_MASSAGE_GIFT_EVERY = 10_000_000;
export const MAX_MASSAGE_GIFT_BARE = 1_000_000;

/** 价目表「按摩及助浴」的 9 个板块（AY5）：收银项目的分类是这几个之一、或对接的是这张表的，就算按摩 */
export const MASSAGE_GIFT_CATEGORIES = ['康疗', 'SPA', '中医', '面护', '头疗房', '大堂按摩', '加项', '助浴', '护理', '康美'] as const;

/** 一张票（结账时按实际定出来的每一张）：档位价与它是 12 小时档还是 24 小时档 */
export interface MassageGiftTicket {
  /** 第几张（这位客人的票里，从 0 起） */
  index: number;
  /** 这张票的档位价（分，不含畅玩券、另收的餐） */
  base: number;
  /** 2 = 24 小时档；1 = 12 小时档（夜间票、6 小时票也按 12 小时） */
  segments: 1 | 2;
}

/** 一张手牌：按摩金额、挂没挂会员、能减的票（免票、团队套餐里的、打过折的不给，见 AY11） */
export interface MassageGiftVisit {
  visitId: number;
  tagCode: string;
  member: boolean;
  massage: number;
  tickets: MassageGiftTicket[];
}

/** 一张票减了多少、是谁的按摩换来的 */
export interface MassageGiftCut {
  index: number;
  amount: number;
  fromVisitId: number;
  fromTagCode: string;
}

/** 一张手牌这次的礼遇：自己得几张（earned）、自己的票被减了哪几张（cuts）、合计减多少（amount） */
export interface MassageGiftOfVisit {
  visitId: number;
  tagCode: string;
  member: boolean;
  massage: number;
  /** 每满多少得一张（按挂没挂会员） */
  every: number;
  earned: number;
  cuts: MassageGiftCut[];
  amount: number;
}

export interface MassageGiftPlan {
  /** 每张手牌（按摩够一张、或者票被减了的才有） */
  visits: MassageGiftOfVisit[];
  /** 这次一共减多少（分） */
  total: number;
  /** 得了几张、用掉几张（多出来的作废，AY8） */
  earned: number;
  used: number;
}

/** 这张票最多减多少：这段时长的裸票价，不超过档位价（AY1、AY2、AY10） */
export const massageGiftCap = (rules: Pick<MassageGiftRules, 'bare12h' | 'bare24h'>, t: Pick<MassageGiftTicket, 'base' | 'segments'>) =>
  Math.max(0, Math.min(t.base, t.segments === 2 ? rules.bare24h : rules.bare12h));

/**
 * 按摩礼遇怎么减（AY3、AY8、AY9）：每张手牌按自己的按摩金额得几张；先减本牌的票（减得多的先），剩下的合在一起减同行的票（减得多的先，
 * 一样多的按手牌顺序、第几张）。没开、门槛不对的不减
 */
export function massageGiftPlan(rules: MassageGiftRules, visits: readonly MassageGiftVisit[]): MassageGiftPlan {
  const empty: MassageGiftPlan = { visits: [], total: 0, earned: 0, used: 0 };
  if (!rules.enabled || rules.memberEvery <= 0 || rules.guestEvery <= 0) return empty;
  const out = new Map<number, MassageGiftOfVisit>();
  const left = new Map<number, (MassageGiftTicket & { cap: number })[]>();
  for (const v of visits) {
    const every = v.member ? rules.memberEvery : rules.guestEvery;
    const earned = v.massage > 0 ? Math.floor(v.massage / every) : 0;
    out.set(v.visitId, { visitId: v.visitId, tagCode: v.tagCode, member: v.member, massage: v.massage, every, earned, cuts: [], amount: 0 });
    left.set(
      v.visitId,
      v.tickets
        .map((t) => ({ ...t, cap: massageGiftCap(rules, t) }))
        .filter((t) => t.cap > 0)
        .sort((a, b) => b.cap - a.cap || a.index - b.index),
    );
  }
  const cut = (owner: MassageGiftOfVisit, t: MassageGiftTicket & { cap: number }, from: MassageGiftOfVisit) => {
    owner.cuts.push({ index: t.index, amount: t.cap, fromVisitId: from.visitId, fromTagCode: from.tagCode });
    owner.amount += t.cap;
  };
  // ① 本牌：先减自己的票
  const spare: MassageGiftOfVisit[] = [];
  let used = 0;
  for (const v of visits) {
    const me = out.get(v.visitId)!;
    const mine = left.get(v.visitId)!;
    let n = me.earned;
    while (n > 0 && mine.length) {
      cut(me, mine.shift()!, me);
      n--;
      used++;
    }
    for (let i = 0; i < n; i++) spare.push(me);
  }
  // ② 同行：剩下的几张按手牌顺序减同行还没减的票，减得多的先
  if (spare.length) {
    const rest = visits.flatMap((v) => left.get(v.visitId)!.map((t) => ({ owner: out.get(v.visitId)!, t })));
    rest.sort((a, b) => b.t.cap - a.t.cap);
    for (const from of spare) {
      const next = rest.shift();
      if (!next) break;
      cut(next.owner, next.t, from);
      used++;
    }
  }
  const list = [...out.values()].filter((v) => v.earned > 0 || v.amount > 0);
  return { visits: list, total: list.reduce((n, v) => n + v.amount, 0), earned: list.reduce((n, v) => n + v.earned, 0), used };
}

/** ¥1,640 / ¥1,640.50：整元的不写角分 */
const yuan = (cents: number) => formatYuan(cents).replace(/\.00$/, '');

/** 账单、小票上那一句：「按摩礼遇 −¥499（按摩 ¥1,640，满 ¥1,600）」「按摩礼遇 −¥499（同行 A012 的按摩）」 */
export function massageGiftNote(v: MassageGiftOfVisit): string {
  const own = v.cuts.filter((c) => c.fromVisitId === v.visitId).length;
  const others = [...new Set(v.cuts.filter((c) => c.fromVisitId !== v.visitId).map((c) => c.fromTagCode))];
  const why = [own > 0 || v.earned > 0 ? `按摩 ${yuan(v.massage)}，满 ${yuan(v.every)}${v.earned > 1 ? ` · ${v.earned} 张` : ''}` : '', others.length ? `同行 ${others.join('、')} 的按摩` : '']
    .filter(Boolean)
    .join('；');
  return `按摩礼遇${v.amount > 0 ? ` −${yuan(v.amount)}` : ''}（${why}）`;
}
