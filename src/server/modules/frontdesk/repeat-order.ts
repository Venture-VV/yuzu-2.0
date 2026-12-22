// 重复下单提醒（防并发 BK7，docs/PENDING_DECISIONS.md「防并发」）：两个人前后脚给同一张手牌（一桌）点同样的东西，系统分不清是重复还是客人真要两份，
// 所以挂账时先回 409 REPEAT_ORDER，写明谁、几分钟前点过什么；员工点「再加一份」以后带着看过的明细编号再提交一次。
//
// 在账单行锁里查：两处同时按下，后拿到锁的那一处一定看得到先入账的那几行。只读、不加锁。
// 只在页面带了 REPEAT_SEEN_HEADER 时检查（ctx.repeatSeen）：客人自助下单、断网补单、还没刷新的旧页面没有人（或没有地方）回答，照常入账。

import { REPEAT_ORDER_CODE, repeatLineText, type RepeatLine } from '@shared/repeat-order';
import type { Tx } from '../../db';
import type { OpContext } from '../../lib/context';
import { conflict } from '../../lib/errors';
import { loadFrontdeskRules } from './common';

/** 这一次要挂的一行（加料跟着主菜，不单独比） */
export interface RepeatCandidate {
  itemId: number | null;
  tier: string | null;
  name: string;
  unitPrice: number;
  source: string;
  addonOf: number | null;
}

interface RecentLine {
  id: number;
  itemId: number | null;
  tier: string | null;
  name: string;
  unitPrice: number;
  quantity: number;
  postedBy: number;
  postedAt: Date | string;
  byName: string;
}

/** 同样的东西：同一个项目、同一档规格；要技师的项目规格跟着技师走，只比项目；临时项目（没有编号）比名称与单价 */
export function isRepeatOf(l: RepeatCandidate, r: Pick<RecentLine, 'itemId' | 'tier' | 'name' | 'unitPrice'>): boolean {
  if (l.addonOf !== null) return false;
  if (l.itemId === null || r.itemId === null) return l.itemId === null && r.itemId === null && l.name === r.name && l.unitPrice === Number(r.unitPrice);
  return l.itemId === Number(r.itemId) && (l.source === 'therapist' || l.tier === r.tier);
}

/** 调用方已锁住账单一行 */
export async function assertNoRepeat(
  tx: Tx,
  a: {
    billId: number;
    where: '手牌' | '桌';
    lines: readonly RepeatCandidate[];
    /** 加钟：加在哪张钟单上（只和同一张钟单刚加过的钟比）；其余为空，只和不是加钟的比 */
    extendId?: number;
    at: Date;
    ctx: Pick<OpContext, 'actor' | 'login' | 'repeatSeen'>;
  },
): Promise<void> {
  const { ctx } = a;
  if (ctx.repeatSeen === undefined) return;
  const minutes = (await loadFrontdeskRules(tx)).repeatOrderMinutes;
  if (!(minutes > 0)) return;
  const login = ctx.login ?? null;
  const recent = await tx<RecentLine[]>`
    SELECT l.id, l.item_id, l.tier, l.name, l.unit_price, l.quantity, l.posted_by, l.posted_at, s.display_name AS by_name
      FROM bill_lines l JOIN staff s ON s.id = l.posted_by
     WHERE l.bill_id = ${a.billId} AND l.status = 'active' AND l.charge_kind IS NULL AND l.addon_of IS NULL
       AND l.posted_at > ${new Date(a.at.getTime() - minutes * 60_000)}
       AND (l.posted_by <> ${ctx.actor.id} OR l.posted_login <> ${login}::text)
       AND ${a.extendId === undefined ? tx`NOT l.clock_extension` : tx`l.clock_extension AND l.session_id = ${a.extendId}`}
     ORDER BY l.id`;
  const seen = new Set(ctx.repeatSeen);
  const hits = recent.filter((r) => a.lines.some((l) => isRepeatOf(l, r)));
  // 都给员工看过的不再问；问过以后又有人点了同样的，连同看过的一起再问一次
  if (hits.every((r) => seen.has(Number(r.id)))) return;
  const repeats: RepeatLine[] = hits.map((r) => ({
    lineId: Number(r.id),
    name: r.name,
    quantity: r.quantity,
    by: r.byName,
    sameStaff: Number(r.postedBy) === ctx.actor.id,
    minutesAgo: Math.max(0, Math.floor((a.at.getTime() - new Date(r.postedAt).getTime()) / 60_000)),
  }));
  const shown = repeats.slice(0, 3).map(repeatLineText).join('；');
  throw conflict(REPEAT_ORDER_CODE, `这张${a.where}${shown}${repeats.length > 3 ? ` 等 ${repeats.length} 项` : ''}，这次没有加：确定要再加一份请再提交一次`, { repeats });
}
