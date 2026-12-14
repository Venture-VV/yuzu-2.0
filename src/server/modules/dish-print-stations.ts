// 菜品「同时出单档口」（店主 2026-12-14，docs/DINING_BUFFET_ROOM.md 第 5.4 节、docs/PENDING_DECISIONS.md TS1–TS9）：
// 一道菜除了主档口，还能在另外几个档口同时出单。后厨没有屏幕，只出纸：不进厨房屏、不改出品单的状态、钱与沽清扣料都不变。
//
//   · 设置：菜品编辑里改（dishes.ts 调这里的读写，在这道菜的锁里整组删了重写，与档口时段同一个做法），记进菜品的操作记录；
//   · 下单：出品单写完、登记厨房单以前（dining.ts 的 createKitchenItems），按下单那一刻的设置记进 kitchen_item_copies（只插入）；
//   · 出纸：kitchen-print.ts 按 kitchen_item_copies 把这一行并进那个档口的厨房单 / 总单 / 分单，传菜单、区域单不列。
// 这个文件不引用 dining.ts、kitchen-print.ts（它们引用这里）。

import { z } from 'zod';
import { MAX_PRINT_STATION_TASK, MAX_PRINT_STATIONS, printStationsText, type DishPrintStation } from '@shared/dish-print-stations';
import type { Db, Tx } from '../db';
import { notFound, unprocessable } from '../lib/errors';

/** 菜品编辑交的同时出单档口（不带的不改；空数组为没有） */
export const PrintStationsInput = z
  .array(
    z.object({
      stationId: z.number('请选同时出单的档口').int().positive('请选同时出单的档口'),
      task: z.string('这边做什么不对').trim().max(MAX_PRINT_STATION_TASK, `这边做什么最多 ${MAX_PRINT_STATION_TASK} 个字`).default(''),
    }),
  )
  .max(MAX_PRINT_STATIONS, `同时出单档口最多 ${MAX_PRINT_STATIONS} 个`)
  .refine((list) => new Set(list.map((s) => s.stationId)).size === list.length, '同时出单档口选重复了')
  .optional();
export type PrintStationsData = z.output<typeof PrintStationsInput>;

/** 这几道菜的同时出单档口（按菜品编辑里的先后）；activeOnly：只要档口在用的（下单时用） */
export async function printStationsOf(db: Db, itemIds: number[], opts: { activeOnly?: boolean } = {}): Promise<Map<number, DishPrintStation[]>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();
  const rows = await db<{ itemId: number; stationId: number; stationName: string; stationActive: boolean; task: string }[]>`
    SELECT p.item_id, p.station_id, s.name AS station_name, s.active AS station_active, p.task
    FROM dish_print_stations p JOIN kitchen_stations s ON s.id = p.station_id
    WHERE p.item_id IN ${db(ids)} ${opts.activeOnly ? db`AND s.active` : db``}
    ORDER BY p.item_id, p.sort_no, p.station_id`;
  const map = new Map<number, DishPrintStation[]>();
  for (const r of rows) {
    const id = Number(r.itemId);
    map.set(id, [...(map.get(id) ?? []), { stationId: Number(r.stationId), stationName: r.stationName, stationActive: r.stationActive, task: r.task }]);
  }
  return map;
}

/**
 * 菜品保存时（事务里，这道菜已锁）写同时出单档口：不带的不改；核对不是主档口、档口存在、新选的在用（原来就挂着的停用档口照留）。
 * 返回改了什么（菜品的操作记录用；没改为空）
 */
export async function writePrintStations(
  tx: Tx,
  id: number,
  next: PrintStationsData,
  mainStationId: number,
  staffId: number,
  opts: { fresh?: boolean } = {},
): Promise<{ label: string; before: string; after: string }[]> {
  if (next === undefined || (opts.fresh && next.length === 0)) return [];
  if (next.some((s) => s.stationId === mainStationId)) throw unprocessable('PRINT_STATION_IS_MAIN', '同时出单档口不能选这道菜的主档口');
  const cur = opts.fresh ? [] : ((await printStationsOf(tx, [id])).get(id) ?? []);
  const ids = next.map((s) => s.stationId);
  const stations = ids.length ? await tx<{ id: number; name: string; active: boolean }[]>`SELECT id, name, active FROM kitchen_stations WHERE id IN ${tx(ids)}` : [];
  if (stations.length !== ids.length) throw notFound('同时出单档口里有档口不存在，请刷新后重试');
  const off = stations.find((s) => !s.active && !cur.some((c) => c.stationId === Number(s.id)));
  if (off) throw unprocessable('STATION_INACTIVE', `档口「${off.name}」已停用，请换一个`);
  const nameOf = (sid: number) => stations.find((s) => Number(s.id) === sid)?.name ?? '';
  const before = printStationsText(cur);
  const after = printStationsText(next.map((s) => ({ stationName: nameOf(s.stationId), task: s.task })));
  if (before === after) return [];
  await tx`DELETE FROM dish_print_stations WHERE item_id = ${id}`;
  for (const [i, s] of next.entries()) {
    await tx`INSERT INTO dish_print_stations (item_id, station_id, task, sort_no, updated_by) VALUES (${id}, ${s.stationId}, ${s.task}, ${i}, ${staffId})`;
  }
  return [{ label: '同时出单档口', before, after }];
}

/**
 * 下单的事务里（出品单写完、登记厨房单以前）：这几份出品单按这道菜此刻的设置记下同时出单档口（只插入，读设置不加锁）。
 * 档口停用了的、刚好是这一份的主档口（档口时段、小类默认档口换过来的）的不记（TS7）；临时项目（没有菜品）没有
 */
export async function recordKitchenCopies(tx: Tx, made: readonly { kitchenItemId: number; itemId: number | null; stationId: number }[]) {
  const dishes = made.filter((m): m is { kitchenItemId: number; itemId: number; stationId: number } => m.itemId !== null);
  if (dishes.length === 0) return;
  const settings = await printStationsOf(
    tx,
    dishes.map((d) => d.itemId),
    { activeOnly: true },
  );
  if (settings.size === 0) return;
  for (const d of [...dishes].sort((a, b) => a.kitchenItemId - b.kitchenItemId)) {
    for (const s of settings.get(d.itemId) ?? []) {
      if (s.stationId === d.stationId) continue;
      await tx`INSERT INTO kitchen_item_copies (kitchen_item_id, station_id, task) VALUES (${d.kitchenItemId}, ${s.stationId}, ${s.task})`;
    }
  }
}
