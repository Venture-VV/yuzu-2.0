// 这家店的分区（出餐位置）：菜品管理的编辑框、导入预览、点单页菜单读分区名单与核对交上来的分区编号用。
// 原来这里还存着菜品「能点的分区」（按店的设置 dish_zone_limits，2026-12-11），菜品 SKU 表第 2 批（SM28）起换成每道菜自己的
// 出餐位置（dish-locations.ts），迁移 1041 删掉了那一项设置与读写它的代码。只读。

import { MAX_DINING_ZONES } from '@shared/dining';
import type { Db, Tx } from '../db';
import { unprocessable } from '../lib/errors';
import { currentStoreId } from '../lib/store-context';

/** 这家店的分区编号 → 名称、在不在用（按排序） */
export async function storeZones(db: Db): Promise<{ id: number; name: string; active: boolean }[]> {
  const rows = await db<{ id: number; name: string; active: boolean }[]>`
    SELECT id, name, active FROM dining_zones WHERE store_id = ${currentStoreId()} ORDER BY sort_order, id`;
  return rows.map((z) => ({ id: Number(z.id), name: z.name, active: z.active }));
}

/** 交上来的分区编号：要是这家店的分区（停用的也算，启用以后照用）；返回按分区排序的编号 */
export async function checkZoneIds(tx: Tx, ids: readonly number[], zones?: readonly { id: number; name: string }[]): Promise<number[]> {
  if (ids.length > MAX_DINING_ZONES) throw unprocessable('DISH_ZONE_UNKNOWN', `一道菜最多限 ${MAX_DINING_ZONES} 个分区`);
  const all = zones ?? (await storeZones(tx));
  const missing = ids.filter((id) => !all.some((z) => z.id === id));
  if (missing.length) throw unprocessable('DISH_ZONE_UNKNOWN', '选的分区有的已经删掉了，请刷新后重新选');
  return all.filter((z) => ids.includes(z.id)).map((z) => z.id);
}

/** 审计、导入预览里的写法：「大厅、包房」；没限的写「所有分区」 */
export const zonesText = (ids: readonly number[] | undefined, zones: readonly { id: number; name: string }[]): string =>
  ids && ids.length ? ids.map((id) => zones.find((z) => z.id === id)?.name ?? `#${id}`).join('、') : '所有分区';
