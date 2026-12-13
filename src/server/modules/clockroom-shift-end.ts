// 班次结束自动下牌（12.13 第 6 条，docs/TECH_1213.md 第 7 节）里钟房下钟要用的一小块：从 clockroom.ts 分出来（那个文件快到 1500 行），
// 也不让 clockroom.ts 反过来引每分钟任务的模块。
//   · shiftEndMark：今天这位技师「班次结束时还在钟上、下钟后下牌」的那条记录（钟房日志 roll，detail.auto = shift_end、mark = after）；
//   · 下钟时已进了下一个班次（nextStart 已到）的不下牌、留在牌上（TO13），由人工下牌。

import type { Tx } from '../db';

export interface ShiftEndMark {
  shiftId: number;
  shift: string;
  /** 下一个班次开始的时刻（ISO）；后面没有班次为空 */
  nextStart: string | null;
  nextShift: string | null;
}

/**
 * 今天最近一次「班次结束·下钟后下牌」的记录；没有为 null。
 * 之后人工动过牌（上牌、下牌、休假、点名记下钟后下牌或加班）的不算——那时的「下钟后下牌」是人工记的，日志照人工的写
 */
export async function shiftEndMark(tx: Tx, technicianId: number, today: string): Promise<ShiftEndMark | null> {
  const [row] = await tx<{ detail: Record<string, unknown> }[]>`
    SELECT e.detail FROM technician_events e
    WHERE e.technician_id = ${technicianId} AND e.business_date = ${today} AND e.kind = 'roll' AND e.detail->>'auto' = 'shift_end' AND e.detail->>'mark' = 'after'
      AND NOT EXISTS (
        SELECT 1 FROM technician_events l
        WHERE l.technician_id = e.technician_id AND l.business_date = e.business_date AND l.id > e.id
          AND l.kind IN ('sign_in', 'sign_out', 'leave', 'roll') AND l.detail->>'auto' IS DISTINCT FROM 'shift_end')
    ORDER BY e.id DESC LIMIT 1`;
  if (!row) return null;
  const d = row.detail;
  const text = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : null);
  return { shiftId: Number(d.shiftId), shift: text('shift') ?? '', nextStart: text('nextStart'), nextShift: text('nextShift') };
}

/** 下钟这一刻是不是已经进了下一个班次 */
export const crossedIntoNext = (m: ShiftEndMark | null, at: Date) => !!m?.nextStart && at.getTime() >= Date.parse(m.nextStart);
