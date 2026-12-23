// 冲突以后说清楚谁刚做了什么（防并发第二期 BK15，docs/PENDING_DECISIONS.md「防并发」）：别处刚结完账、撤销、锁了单、加了东西，
// 被拒绝的那一处看得到是谁、几分钟前、做了什么，不用再去问。只读、不加锁，只在已经要拒绝的时候才查，照常入账的不多花一次查询。
//
// 员工姓名只写给员工看：加单的入口客人也在用（小程序、平板点餐），页面带了 SETTLING_SEEN_HEADER 的才是员工的页面（ctx.settlingSeen）；
// 没带的照旧写原来那一句。结账只有员工能办，不用判断。

import { calendarDateOf, clockTextOf } from '@shared/business-date';
import type { Db } from '../../db';
import type { OpContext } from '../../lib/context';
import { conflict } from '../../lib/errors';
import { assertBillUnlocked, assertOpen, type LockedVisit } from './common';

type Who = Pick<OpContext, 'actor' | 'login'>;
interface Clock {
  at: Date;
  timeZone: string;
}

/** 「刚」「3 分钟前」；一小时以前的写钟点，不是今天的带上日子（门店时区） */
function ago(t: Date | string, c: Clock): string {
  const when = new Date(t);
  const minutes = Math.floor((c.at.getTime() - when.getTime()) / 60_000);
  if (minutes < 1) return '刚';
  if (minutes < 60) return ` ${minutes} 分钟前`;
  const day = calendarDateOf(when, c.timeZone);
  return ` ${day === calendarDateOf(c.at, c.timeZone) ? '' : `${day.slice(5)} `}${clockTextOf(when, c.timeZone)} `;
}

/** 这张手牌刚被谁结了账、撤销：写明是谁；还开着、或没记是谁的不管（调用方接着照旧核对） */
export async function assertVisitNotClosedBy(db: Db, visit: { id: number; status: string }, c: Clock, tail: string): Promise<void> {
  if (visit.status === 'open') return;
  const [v] = await db<{ tagCode: string; closedAt: Date | null; by: string | null }[]>`
    SELECT t.code AS tag_code, v.closed_at, s.display_name AS by
      FROM visits v JOIN hand_tags t ON t.id = v.tag_id LEFT JOIN staff s ON s.id = v.closed_by WHERE v.id = ${visit.id}`;
  if (!v?.by || !v.closedAt) return;
  const did = visit.status === 'settled' ? `给手牌 ${v.tagCode} 结了账` : `撤销了手牌 ${v.tagCode}`;
  throw conflict('VISIT_CLOSED', `${v.by}${ago(v.closedAt, c)}${did}，${tail}`, { by: v.by, did: visit.status, tagCode: v.tagCode });
}

/** 这一桌刚被谁结了账、撤了台：写明是谁；还开着、或没记是谁的不管 */
export async function assertTableNotClosedBy(db: Db, table: { id: number; status: string }, c: Clock, tail: string): Promise<void> {
  if (table.status === 'open') return;
  const [s] = await db<{ tableName: string; closedAt: Date | null; by: string | null }[]>`
    SELECT t.name AS table_name, s.closed_at, u.display_name AS by
      FROM table_sessions s JOIN dining_tables t ON t.id = s.table_id LEFT JOIN staff u ON u.id = s.closed_by WHERE s.id = ${table.id}`;
  if (!s?.by || !s.closedAt) return;
  const did = table.status === 'settled' ? `给桌 ${s.tableName} 结了账` : `撤了桌 ${s.tableName} 的台`;
  throw conflict('TABLE_CLOSED', `${s.by}${ago(s.closedAt, c)}${did}，${tail}`, { by: s.by, did: table.status, tableName: s.tableName });
}

/** 加单之前核对这张手牌还开着、没锁单（来访已锁）：员工的页面写明是谁刚结了账、锁了单 */
export async function assertVisitAddable(db: Db, visit: LockedVisit, ctx: Pick<OpContext, 'settlingSeen'>, c: Clock): Promise<void> {
  const staff = ctx.settlingSeen !== undefined;
  if (staff) await assertVisitNotClosedBy(db, visit, c, '这次没有加上');
  assertOpen(visit);
  if (staff && visit.billLockedAt) {
    const [l] = await db<{ tagCode: string; by: string | null }[]>`
      SELECT t.code AS tag_code, s.display_name AS by FROM visits v JOIN hand_tags t ON t.id = v.tag_id LEFT JOIN staff s ON s.id = v.bill_locked_by WHERE v.id = ${visit.id}`;
    if (l?.by)
      throw conflict('BILL_LOCKED', `${l.by}${ago(visit.billLockedAt, c)}锁了手牌 ${l.tagCode} 的账单（客人核对过预打单），这次没有加上；要加先在收银台解锁`, { by: l.by, tagCode: l.tagCode });
  }
  assertBillUnlocked(visit);
}

/** 应收对不上时往回看多久：只当线索写在提示里，应收照旧以服务端算的为准 */
const RECENT_MS = 10 * 60_000;
const SHOWN = 3;

/** 这几张账单上别处（别人、或同一账号的另一处登录）刚加、刚退的：「小李 刚加了柠檬茶 ×1」；没有返回空字符串 */
export async function recentBillChanges(db: Db, billIds: readonly number[], ctx: Who, c: Clock): Promise<string> {
  if (!billIds.length) return '';
  const since = new Date(c.at.getTime() - RECENT_MS);
  const rows = await db<{ name: string; quantity: number; did: 'add' | 'void'; at: Date; by: string }[]>`
    SELECT x.name, x.quantity, x.did, x.at, s.display_name AS by
      FROM (
        SELECT name, quantity, 'add' AS did, posted_at AS at, posted_by AS staff_id FROM bill_lines
         WHERE bill_id IN ${db([...billIds])} AND status = 'active' AND charge_kind IS NULL AND addon_of IS NULL AND posted_at > ${since}
           AND (posted_by <> ${ctx.actor.id} OR posted_login <> ${ctx.login ?? null}::text)
        UNION ALL
        SELECT name, quantity, 'void', voided_at, voided_by FROM bill_lines
         WHERE bill_id IN ${db([...billIds])} AND status <> 'active' AND charge_kind IS NULL AND addon_of IS NULL AND voided_at > ${since} AND voided_by <> ${ctx.actor.id}
      ) x JOIN staff s ON s.id = x.staff_id
     ORDER BY x.at DESC LIMIT ${SHOWN + 1}`;
  const text = rows.slice(0, SHOWN).map((r) => `${r.by}${ago(r.at, c)}${r.did === 'add' ? '加了' : '退了'}${r.name} ×${r.quantity}`);
  return text.join('、') + (rows.length > SHOWN ? ' 等' : '');
}
