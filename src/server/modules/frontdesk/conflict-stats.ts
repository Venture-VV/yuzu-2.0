// 防并发每周冲突统计（BK31）：提前问了、接手了、自动避开了、到提交才被退回，各多少次，按店按天累加。
//
// 先记在进程内存里，每分钟并进 desk_conflict_daily（一天一类一行）：不跟在任何业务事务里，不加锁，记不上、丢一分钟都不影响营业。
// 只记次数，不记是谁、哪位客人、哪间房。口径见 @shared/desk-conflict。

import { CONFLICT_PLACES, conflictOfCode, noConflicts, type ConflictOutcome, type ConflictPlace, type ConflictStats, type ConflictWeek } from '@shared/desk-conflict';
import { shiftDate } from '@shared/labels';
import type { Db, Sql } from '../../db';
import { dateIn, storeTimeZone, todayIn } from '../../lib/dates';
import { currentStoreId } from '../../lib/store-context';

/** 门店|日期|地方|结果 → 还没并进库的次数 */
let pending = new Map<string, number>();

export function noteConflict(storeId: number, place: ConflictPlace, outcome: ConflictOutcome, at: Date = new Date()): void {
  const key = [storeId, dateIn(at, storeTimeZone()), place, outcome].join('|');
  pending.set(key, (pending.get(key) ?? 0) + 1);
}

/** 接口被拒绝时按报错算：两处同时做才常见的那些（app.ts 的 onError） */
export function noteRejected(code: string): void {
  const hit = conflictOfCode(code);
  if (hit) noteConflict(currentStoreId(), hit.place, hit.outcome);
}

/** 每分钟并进库（一条语句）：没写进去的整批留着，下一分钟再并，不多记也不丢 */
export async function flushConflicts(sql: Sql): Promise<number> {
  if (!pending.size) return 0;
  const batch = pending;
  pending = new Map();
  const rows = [...batch].map(([key, n]) => {
    const [store, day, place, outcome] = key.split('|') as [string, string, string, string];
    return { store_id: Number(store), day, place, outcome, n };
  });
  try {
    // 几家店一条语句，store_id 逐行写明
    await sql.begin(
      (tx) => tx`INSERT INTO desk_conflict_daily ${tx(rows, 'store_id', 'day', 'place', 'outcome', 'n')}
              ON CONFLICT (store_id, day, place, outcome) DO UPDATE SET n = desk_conflict_daily.n + EXCLUDED.n`,
    );
  } catch (error) {
    for (const [key, n] of batch) pending.set(key, (pending.get(key) ?? 0) + n);
    throw error;
  }
  return rows.reduce((sum, r) => sum + r.n, 0);
}

/** 最近几周（今天往前数，七天一段）：没有记录的地方不列 */
export async function conflictStats(db: Db, weeks: number): Promise<ConflictStats> {
  const today = todayIn(storeTimeZone());
  const from = shiftDate(today, 1 - weeks * 7);
  const rows = await db<{ day: string; place: ConflictPlace; outcome: ConflictOutcome; n: number }[]>`
    SELECT day::text AS day, place, outcome, n FROM desk_conflict_daily WHERE store_id = ${currentStoreId()} AND day BETWEEN ${from} AND ${today}`;
  const [first] = await db<{ since: string | null }[]>`SELECT min(day)::text AS since FROM desk_conflict_daily WHERE store_id = ${currentStoreId()}`;
  const list: ConflictWeek[] = Array.from({ length: weeks }, (_, i) => {
    const to = shiftDate(today, -7 * i);
    const start = shiftDate(to, -6);
    const mine = rows.filter((r) => r.day >= start && r.day <= to);
    const sum = (keep: (r: (typeof mine)[number]) => boolean) => {
      const c = noConflicts();
      for (const r of mine) if (keep(r)) c[r.outcome] += Number(r.n);
      return c;
    };
    return { from: start, to, places: CONFLICT_PLACES.filter((p) => mine.some((r) => r.place === p)).map((place) => ({ place, counts: sum((r) => r.place === place) })), total: sum(() => true) };
  });
  return { weeks: list, since: first?.since ?? null };
}
