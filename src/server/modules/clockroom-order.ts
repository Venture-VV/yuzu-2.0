// 钟房排位的先后（技师板块第 4 批，从 clockroom.ts 拆出来）：在岗技师按 technician_status.queue_key 排成一条总队，
// 总排位、各工种排位、轮钟核对「排在前面的人」都从这里算。只算、不读库、不加锁。

import { kindsOfTech, rankQueue, type QueueRank, type Technician } from '@shared/technicians';
import type { Status } from './clockroom';

/** 在岗技师按排位排好：queue_key 越早越靠前，同一时刻按技师编号 */
function queueOrder(statuses: Map<number, Status>) {
  return [...statuses]
    .filter(([, s]) => s.state === 'on' && s.queueKey)
    .sort(([a, x], [b, y]) => x.queueKey!.getTime() - y.queueKey!.getTime() || a - b)
    .map(([id]) => id);
}

/**
 * 按工种分开的排位（8.1.38，店主 2026-11-25「排位按 SPA、中医等工种分开陈列，各队列互不干扰」）：
 * 工种就是技师档案里的「类型」（technicians.kind）；没填类型的技师算一队（不分工种的店与以前一样只有一队）。
 * 技师板块第 4 批（JF1，店主 2026-12-16，待确认默认做法）：排位改成一条总队——queue_key 本来就是每人一个，全店按它排；
 * 某工种的排位 = 总队里会这个工种（主工种或兼做工种 extra_kinds）的人依次数。兼做的人在几列都出现，派走一次排到总队队尾、几列都到队尾。
 * 轮钟「该派给谁」看的是和这位技师有共同工种的人（queueOrderSharing）
 */
const queueKindOf = (techs: Map<number, Pick<Technician, 'kind'>>, id: number) => techs.get(id)?.kind.trim() ?? '';
/** 这位技师在哪几个工种的队里（主工种在前） */
export const queueKindsOf = (techs: Map<number, Pick<Technician, 'kind' | 'extraKinds'>>, id: number): string[] => {
  const t = techs.get(id);
  return t ? kindsOfTech(t) : [''];
};
/** 和 id 有共同工种的在岗技师（含他自己），按总队的先后：轮钟核对「排在前面的人」、点钟期间轮到排尾都看这些人 */
export function queueOrderSharing(statuses: Map<number, Status>, techs: Map<number, Pick<Technician, 'kind' | 'extraKinds'>>, id: number) {
  const mine = new Set(queueKindsOf(techs, id));
  return queueOrder(statuses).filter((other) => queueKindsOf(techs, other).some((k) => mine.has(k)));
}
/** 总队：在岗技师按排位值排好（调排位在这条队里调） */
export const totalQueueOrder = (statuses: Map<number, Status>) => queueOrder(statuses);
/** 每位在岗技师的总排位与各工种排位 */
export const queueRanks = (statuses: Map<number, Status>, techs: Map<number, Pick<Technician, 'kind' | 'extraKinds'>>): Map<number, QueueRank> =>
  rankQueue(queueOrder(statuses), (id) => queueKindsOf(techs, id));
/** 每位在岗技师在主工种队列里排第几（叫号念的、看板「排位」一栏照旧是主工种的号） */
export function queuePositions(statuses: Map<number, Status>, techs: Map<number, Pick<Technician, 'kind' | 'extraKinds'>>): Map<number, number> {
  const out = new Map<number, number>();
  for (const [id, r] of queueRanks(statuses, techs)) out.set(id, r.byKind[queueKindOf(techs, id)] ?? r.total);
  return out;
}
