// 平板填了桌号的单：这张桌在哪个出餐位置（分区）、算不算自助（emenu/core.ts 按它核对每道菜的出餐位置，dish-locations.ts）。
// 原来这里还有「分类在哪能点」的下单核对（菜单配置第 3a 批，MC11），菜品 SKU 表第 2 批（SM28）起换成每道菜自己的出餐位置，
// 迁移 1041 删掉了 dining_category_rules 与这段核对。只读、不加锁。

import type { Db } from '../db';
import { currentStoreId } from '../lib/store-context';

/** 一张桌（按名称，这家店在用的）在哪个分区、这个分区现在算不算自助（平板刷手牌、填了桌号的单用） */
export async function tableZoneOf(db: Db, tableName: string): Promise<{ area: string; buffet: boolean } | null> {
  const [t] = await db<{ area: string; buffet: boolean | null; zoneActive: boolean | null }[]>`
    SELECT t.area, z.buffet, z.active AS zone_active
    FROM dining_tables t LEFT JOIN dining_zones z ON z.store_id = t.store_id AND z.name = t.area
    WHERE t.store_id = ${currentStoreId()} AND t.name = ${tableName} AND t.active`;
  if (!t) return null;
  return { area: t.area, buffet: !!t.buffet && !!t.zoneActive };
}
