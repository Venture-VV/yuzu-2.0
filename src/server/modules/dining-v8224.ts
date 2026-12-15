// 8.2.4 餐饮（会议纪要「餐饮系统需求对接会」，docs/V8224_DINING.md 第 1 节）原来有「菜单分组的默认档口」：给点单分类设一个默认档口，
// 没「单独设档口」的菜下单时按分组走。菜品 SKU 表第 3 批 3a（店主 2026-12-14 SM8「小分类对应的是点餐页面的 tab，档口对应的是出单机，
// 这个不冲突；配置时必须配上就行」，docs/DISH_SKU_MATRIX.md 第 4.4、5 节）删掉：出单只看菜自己配的档口。
//
// 这里只剩升级时的一次换算（SM28「更新版本就换」）：应用启动时把还存着的分组默认档口落到菜上——跟分组走的菜（没单独设、
// 分组的默认档口在用、和自己的不一样）把自己的档口改成它，换算前后出单一样；导入的草稿因为小类设了默认档口才算配好档口的，
// 去掉「出品档口」这一样标记；然后清掉餐饮规则里的分组默认档口（各门店的一起清）。
// 锁：调用方已取「菜品维护」咨询锁 → 菜品行（id 升序）→ 规则锁 → 菜品草稿那一行设置（最后），与上传菜品表一样。不碰钱。

import { DEFAULT_DINING_RULES, diningOutletsOf, diningSlotOf, slotKey, type DiningRules } from '@shared/dining';
import type { DishDraftField } from '@shared/dishes';
import type { Tx } from '../db';
import { writeAudit } from '../lib/audit';
import { lockSettings } from '../lib/rule-settings';
import { loadDishDrafts, writeDishDrafts } from './dish-drafts';

interface Stored {
  storeId: number | null;
  value: Partial<DiningRules> & { groupStations?: Record<string, number> | null };
}

/** 换算一次；没有要换的（各门店都没存分组默认档口）返回 null，换了返回改了几道菜的档口、去掉了几道草稿的标记 */
export async function materializeGroupStations(tx: Tx): Promise<{ moved: number; drafts: number } | null> {
  const has = await tx<{ n: number }[]>`
    SELECT ((SELECT count(*) FROM settings WHERE key = 'dining_rules' AND value ? 'groupStations')
          + (SELECT count(*) FROM store_settings WHERE key = 'dining_rules' AND value ? 'groupStations'))::int AS n`;
  if (!has[0]?.n) return null;
  const dishes = await tx<{ id: number; name: string; category: string; diningOutlet: string | null; diningGroup: string; stationId: number; stationName: string; stationPinned: boolean }[]>`
    SELECT i.id, i.name, i.category, i.dining_outlet, i.dining_group, i.station_id, s.name AS station_name, i.station_pinned
    FROM service_items i JOIN kitchen_stations s ON s.id = i.station_id
    WHERE NOT i.technician_required AND i.dish_deleted_at IS NULL
    ORDER BY i.id FOR NO KEY UPDATE OF i`;
  await lockSettings(tx);
  const stored = [
    ...(await tx<Stored[]>`SELECT NULL::bigint AS store_id, value FROM settings WHERE key = 'dining_rules' AND value ? 'groupStations'`),
    ...(await tx<Stored[]>`SELECT store_id, value FROM store_settings WHERE key = 'dining_rules' AND value ? 'groupStations' ORDER BY store_id`),
  ];
  // 菜品与档口全公司一套：按本店（全公司那一份规则）的分组默认档口落；第二家店单独设过、又和本店不一样的，记进审计
  const own = stored.find((r) => r.storeId === null);
  const groupStations = own?.value.groupStations ?? {};
  const others = stored.filter((r) => r.storeId !== null && JSON.stringify(r.value.groupStations ?? {}) !== JSON.stringify(groupStations)).map((r) => Number(r.storeId));
  const wanted = [...new Set(Object.values(groupStations).map(Number))];
  const stations = wanted.length ? await tx<{ id: number; name: string; active: boolean }[]>`SELECT id, name, active FROM kitchen_stations WHERE id IN ${tx(wanted)}` : [];
  const outlets = diningOutletsOf({ ...DEFAULT_DINING_RULES, ...own?.value } as DiningRules);
  const drafts = await loadDishDrafts(tx);
  const moved: { id: number; name: string; from: string; to: string }[] = [];
  const draftDone = new Map<number, DishDraftField[]>();
  for (const d of dishes) {
    const slot = diningSlotOf({ outlet: d.diningOutlet, group: d.diningGroup, category: d.category, stationName: d.stationName }, outlets);
    const targetId = groupStations[slotKey(slot)];
    if (targetId === undefined) continue;
    // 导入的草稿：小类设了默认档口的原来就算配好了档口（不管那个档口在不在用），去掉这一样标记
    const draft = drafts.get(Number(d.id));
    if (draft?.includes('出品档口'))
      draftDone.set(
        Number(d.id),
        draft.filter((f) => f !== '出品档口'),
      );
    const target = stations.find((s) => Number(s.id) === Number(targetId));
    if (d.stationPinned || !target?.active || Number(target.id) === Number(d.stationId)) continue;
    // 出品口没存的老菜按档口名字推（diningSlotOf）：换了档口会跟着变，先把换之前推出来的出品口与分类存上，点单页、维护权限不变（Codex 审查）
    if (slot.assigned) await tx`UPDATE service_items SET station_id = ${target.id}, updated_at = now() WHERE id = ${d.id}`;
    else await tx`UPDATE service_items SET station_id = ${target.id}, dining_outlet = ${slot.outlet}, dining_group = ${slot.group}, updated_at = now() WHERE id = ${d.id}`;
    moved.push({ id: Number(d.id), name: d.name, from: d.stationName, to: target.name });
  }
  await tx`UPDATE settings SET value = value - 'groupStations', updated_at = now() WHERE key = 'dining_rules' AND value ? 'groupStations'`;
  await tx`UPDATE store_settings SET value = value - 'groupStations', updated_at = now() WHERE key = 'dining_rules' AND value ? 'groupStations'`;
  await writeDishDrafts(tx, draftDone, null);
  await writeAudit(tx, {
    staffId: null,
    action: 'dish_group_stations_materialized',
    targetType: 'dish',
    detail: {
      summary: (
        `分组默认档口落到菜上：${moved.length} 道菜改成原来实际出到的档口` +
        (moved.length ? `（${moved.map((m) => `${m.name} ${m.from}→${m.to}`).join('、')}）` : '') +
        (draftDone.size ? `；${draftDone.size} 道导入的草稿算配好了档口` : '') +
        (others.length ? `；门店 ${others.join('、')} 单独设过不一样的分组默认档口，一并清掉（菜照本店的落）` : '')
      ).slice(0, 500),
      moved: moved.length,
      drafts: draftDone.size,
      groupStations,
      ...(others.length ? { otherStores: others } : {}),
    },
  });
  return { moved: moved.length, drafts: draftDone.size };
}
