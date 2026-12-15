// 菜单配置第 3a 批（店主 2026-12-10 MC11、MC12、MC16，docs/MENU_CONFIG.md 第 3.8 节）：点单分类在各分区能不能点。
//   · 后台「餐饮设置 → 分类在哪能点」：分区（列）× 点单分类（行），收费分区「能 / 不能」，自助分区「免费 / 不能点」
//     （「收钱，记手牌」第 3b 批起能选）；没设过的格子按默认，和升级前一样（@shared/menu-rules 的 defaultAccess）；
//   · 桌台点单（点单页、平板只填桌号的单，tables.ts postSessionLinesTx）与平板刷手牌、填了桌号的单（emenu/core.ts）下单前核对：
//     这张桌所在分区不能点的菜整笔拒绝；自助桌按开台时定的种类算（关掉分区的自助开关以后，开着的自助桌照旧按自助算，MC12）；
//   · 只刷手牌、不知道坐在哪的单（点单页、吧台、小程序、房态点单）不看分区，只看餐段（售卖时间在 dining.ts 的 takeDishLimits 里核对）。
//
// 加锁（docs/LOCKING.md 第 1 节「桌台」）：保存先取门店的「分区」咨询锁（与分区的加、改名、删同一把），再删了重写这几个分区的格子；
// 下单时只读格子、不加锁。

import { diningSlotOf, slotKey } from '@shared/dining';
import { effectiveAccess, isCategoryAccess, type CategoryAccess } from '@shared/menu-rules';
import type { Db } from '../db';
import { unprocessable } from '../lib/errors';
import { currentStoreId } from '../lib/store-context';
import { loadDiningOutlets } from './dining-v8139';
import { loadDishZoneLimits, storeZones } from './dish-zones';

/** 一个分区设过的格子（分类编码 → 值）；没有这个分区为空 */
async function storedCells(db: Db, zoneId: number | null): Promise<Map<string, CategoryAccess>> {
  if (zoneId === null) return new Map();
  const rows = await db<{ slot: string; access: string }[]>`
    SELECT slot, access FROM dining_category_rules WHERE zone_id = ${zoneId} AND store_id = ${currentStoreId()}`;
  return new Map(rows.flatMap((r) => (isCategoryAccess(r.access) ? [[r.slot, r.access] as const] : [])));
}

/**
 * 下单前核对：这几道菜在这个分区能不能点（只读、不加锁）。
 * area 是桌台的区域（分区名）；buffet 为这张桌按自助算（桌台点单看开台时定的种类）。不在分区列表里的区（不会出现）按没设过算
 */
export async function assertZoneCategories(db: Db, at: { area: string; buffet: boolean }, itemIds: number[]) {
  const unique = [...new Set(itemIds)];
  if (unique.length === 0) return;
  const [zone] = at.area ? await db<{ id: number; name: string }[]>`SELECT id, name FROM dining_zones WHERE store_id = ${currentStoreId()} AND name = ${at.area}` : [];
  const cells = await storedCells(db, zone ? Number(zone.id) : null);
  const outlets = await loadDiningOutlets(db);
  const items = await db<{ id: number; name: string; category: string; diningOutlet: string | null; diningGroup: string; stationName: string | null }[]>`
    SELECT i.id, i.name, i.category, i.dining_outlet, i.dining_group, s.name AS station_name
    FROM service_items i LEFT JOIN kitchen_stations s ON s.id = i.station_id WHERE i.id IN ${db(unique)} ORDER BY i.id`;
  const blocked: { name: string; set: boolean }[] = [];
  for (const i of items) {
    const slot = diningSlotOf({ outlet: i.diningOutlet, group: i.diningGroup, category: i.category, stationName: i.stationName }, outlets);
    const stored = cells.get(slotKey(slot));
    const access = effectiveAccess(stored, slot, at.buffet);
    // 自助桌上「收钱，记手牌」的分类：第 3b 批做好记手牌以前，桌台上点不了（请记到客人的手牌上）
    if (access === 'off' || (at.buffet && access === 'charge')) blocked.push({ name: i.name, set: stored !== undefined });
  }
  if (blocked.length === 0) return assertDishZones(db, zone ? Number(zone.id) : null, items, zone?.name ?? null);
  const names = blocked.map((b) => `「${b.name}」`).join('');
  // 没设过的自助分区：和升级前同一句话、同一个编号（平板、点单页认这个编号）
  if (at.buffet && blocked.every((b) => !b.set)) {
    throw unprocessable('BUFFET_DISH_NOT_RESTAURANT', `${names}不是餐厅的菜，自助桌不能点（要收钱的请记到客人的手牌上）`, { items: blocked.map((b) => b.name) });
  }
  const where = zone ? `「${zone.name}」` : '这张桌';
  throw unprocessable('DISH_NOT_IN_ZONE', `${names}在${where}不能点（「餐饮设置 → 分类在哪能点」里设的），请换一道菜`, { items: blocked.map((b) => b.name), zone: zone?.name ?? null });
}

/**
 * 按菜限定的分区（2026-12-11，dish-zones.ts）：限了分区的菜，这张桌不在那几个分区里（或这张桌没有分区）的不能点。
 * 只读、不加锁；分类的核对过了以后再看
 */
async function assertDishZones(db: Db, zoneId: number | null, items: readonly { id: number; name: string }[], zoneName: string | null) {
  const zones = await storeZones(db);
  const limits = await loadDishZoneLimits(db, zones);
  if (limits.size === 0) return;
  const blocked = items.flatMap((i) => {
    const only = limits.get(i.id);
    return only && (zoneId === null || !only.includes(zoneId)) ? [{ name: i.name, zones: only.map((id) => zones.find((z) => z.id === id)?.name ?? '') }] : [];
  });
  if (blocked.length === 0) return;
  const where = zoneName ? `「${zoneName}」` : '这张桌';
  const first = blocked[0]!;
  const only = first.zones.map((n) => `「${n}」`).join('');
  const names = blocked.map((b) => `「${b.name}」`).join('');
  throw unprocessable('DISH_NOT_IN_ZONE', `${names}在${where}不能点（${blocked.length === 1 ? `只在${only}能点，` : ''}「菜品管理」里设的），请换一道菜`, {
    items: blocked.map((b) => b.name),
    zone: zoneName,
  });
}

/** 一张桌（按名称，这家店在用的）在哪个分区、这个分区现在算不算自助（平板刷手牌、填了桌号的单用） */
export async function tableZoneOf(db: Db, tableName: string): Promise<{ area: string; buffet: boolean } | null> {
  const [t] = await db<{ area: string; buffet: boolean | null; zoneActive: boolean | null }[]>`
    SELECT t.area, z.buffet, z.active AS zone_active
    FROM dining_tables t LEFT JOIN dining_zones z ON z.store_id = t.store_id AND z.name = t.area
    WHERE t.store_id = ${currentStoreId()} AND t.name = ${tableName} AND t.active`;
  if (!t) return null;
  return { area: t.area, buffet: !!t.buffet && !!t.zoneActive };
}

// 「分类在哪能点」的维护页与保存接口在菜品 SKU 表第 3 批删掉（换成每道菜在表里勾的出餐位置，SM4）；上面的核对只在还没换算的门店兜底
