// 电子菜单第 E2 批：读菜单、平板现在用哪一份（docs/EMENU_MENUS.md 第 6、12 节）。单独放：平板的菜单（core.ts）、Studio、后台都引它，
// 不经过 menus.ts（它引菜品表 dish-sheet.ts，那边又引 core.ts，会转一圈）。只读、不加锁。

import { minuteOfDay } from '@shared/emenu';
import { mealKeyAt, sortMealPeriods, tabletMenuOf, type EmenuMenuAdmin } from '@shared/emenu-menus';
import type { Db } from '../../db';
import type { Deps } from '../../lib/context';
import { loadDiningRules } from '../dining';

export async function loadMenus(db: Db): Promise<EmenuMenuAdmin[]> {
  const rows = await db<
    { id: number; name: string; nameEn: string; zoneIds: string[]; rooms: boolean; allZones: boolean; periods: string[]; sortOrder: number; active: boolean; version: number }[]
  >`SELECT id, name, name_en, zone_ids, rooms, all_zones, periods, sort_order, active, version FROM emenu_menus ORDER BY active DESC, sort_order, id`;
  return rows.map((r) => ({ ...r, id: Number(r.id), zoneIds: r.zoneIds.map(Number), periods: sortMealPeriods(r.periods) }));
}

/** 平板现在用哪一份菜单（E3 服务员每餐选之前）：@shared/emenu-menus 的 tabletMenuOf，按餐饮设置的餐段 */
export async function tabletMenuId(db: Db, deps: Deps, now = new Date()): Promise<number | null> {
  const menus = await loadMenus(db);
  const { mealPeriods } = await loadDiningRules(db);
  return tabletMenuOf(menus, mealKeyAt(mealPeriods, minuteOfDay(now, deps.config.timezone)))?.id ?? null;
}
