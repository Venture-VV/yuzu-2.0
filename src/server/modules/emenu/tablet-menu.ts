// 电子菜单第 E2 批：读菜单、平板现在用哪一份（docs/EMENU_MENUS.md 第 6、12 节）。单独放：平板的菜单（core.ts）、Studio、后台都引它，
// 不经过 menus.ts（它引菜品表 dish-sheet.ts，那边又引 core.ts，会转一圈）。只读、不加锁。菜单按店分（迁移 897 的 store_id）。

import { minuteOfDay } from '@shared/emenu';
import { mealKeyAt, sortMealPeriods, tabletMenuOf, type EmenuMenuAdmin } from '@shared/emenu-menus';
import type { Db } from '../../db';
import type { Deps } from '../../lib/context';
import { currentStoreId, DEFAULT_STORE_ID } from '../../lib/store-context';
import { loadDiningRules } from '../dining';

/** 这家店的菜单（菜单按店分，#603 安全审查 P1：一家店的人只看、只改自己店的） */
export async function loadMenus(db: Db, storeId = currentStoreId()): Promise<EmenuMenuAdmin[]> {
  const rows = await db<
    { id: number; name: string; nameEn: string; zoneIds: string[]; rooms: boolean; allZones: boolean; periods: string[]; sortOrder: number; active: boolean; version: number }[]
  >`SELECT id, name, name_en, zone_ids, rooms, all_zones, periods, sort_order, active, version FROM emenu_menus WHERE store_id = ${storeId} ORDER BY active DESC, sort_order, id`;
  return rows.map((r) => ({ ...r, id: Number(r.id), zoneIds: r.zoneIds.map(Number), periods: sortMealPeriods(r.periods) }));
}

/**
 * 平板现在用哪一份菜单（E3 服务员每餐选之前）：@shared/emenu-menus 的 tabletMenuOf，按餐饮设置的餐段。
 * 这家店一份菜单都还没建的（升级前分类全公司一套，升级时挂在本店的「现在的菜单」上）：照旧显示本店那一份，只读，与升级前一样
 */
export async function tabletMenuId(db: Db, deps: Deps, now = new Date()): Promise<number | null> {
  let menus = await loadMenus(db);
  if (menus.length === 0 && currentStoreId() !== DEFAULT_STORE_ID) menus = await loadMenus(db, DEFAULT_STORE_ID);
  const { mealPeriods } = await loadDiningRules(db);
  return tabletMenuOf(menus, mealKeyAt(mealPeriods, minuteOfDay(now, deps.config.timezone)))?.id ?? null;
}
