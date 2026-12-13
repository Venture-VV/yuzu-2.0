// 价目表重做第一批：落库到收银项目（docs/PRICE_CATALOG.md 第 7 节，PC19–PC21；迁移 240）。
// 生效中的价目表每一项都对上一个收银项目，前台开单、房态中心登记、点单页取的就是这一份：
//   · 已对接的（第四批手动 / 按名称对上的）照旧用原来那个，只补上分类编码、分类名称、上一级、排序；
//   · 没对接的新建一个（catalog_managed）并对接上，价格随后由 syncLinkedPrices 写；
//   · 价目表新建的那些，名称、时长、是否要技师、适用性别、停用跟着价目表走；待定价、不可下单、已停用的停用（不能下单）。
// 不落库的：服务费（比例，结账时算）、房型 / 轰趴房 / 餐饮包房（房间按房态中心开房，不是卖给客人的项目，试算照旧按价目表算）。
// 只有本店（编号 1）新建收银项目（收银项目全公司一份）；第二家店只同步本店价（第四批）。
// 菜品要挂出品档口才能进点单页与厨房屏。菜品理顺第 4 批（店主 2026-12-13 LS7、LS8）起新建的菜按它在哪一节定出品口（水吧、果吧两节是那一处的，
// 别的是餐厅）、小类（分类与那一处的小类同名的用它，不然那一处的第一个小类）、售卖餐段（早餐、午餐、晚餐三节按那一餐，别的全天），
// 挂小类的默认档口；小类没设默认档口的先挂第一个在用的档口、记成草稿「缺出品档口」、先不上架（菜品管理能筛出来，补好再上架）；
// 一个在用的档口都没有时不建，列出来。不再挂「餐厅原有的菜用得最多的档口」（PC20 取消）。
// 对上门店原有的同名收银项目（不是价目表新建的）时，补齐上得了房态中心、点单页的那几样（PC28，店主 2026-11-24：正式服原有同名项目
// 对上以后房态中心、点单页看不到）：按摩及助浴标「需要技师」、时长照价目表；菜品没挂（或挂的停用了）档口的挂上；名称、类别、点单分区、价格以外的不动。
// 双价的「专业 / 优选」两档由 syncLinkedPrices 写（本店去掉原来的「标准」档）。

import { diningSlotOf, outletDef, slotKey, type DiningOutletDef, type DiningSlot } from '@shared/dining';
import {
  dishOutletOfSection,
  dishSectionsPeriods,
  dishTwinKey,
  PRICE_NOT_ITEM_KINDS,
  priceCategoriesOf,
  priceNameKey,
  priceNameNorm,
  widenedSalePeriods,
  type PriceCatalogEntry,
  type PriceCategory,
} from '@shared/price-catalog';
import type { Tx } from '../../db';
import { currentStoreId, DEFAULT_STORE_ID } from '../../lib/store-context';
import { groupStationsNow, loadDishDrafts, writeDishDrafts } from '../dish-drafts';
import { loadDiningOutlets } from '../dining-v8139';

/**
 * 不落库的类型。门票、夜间票（8.1.34，店主 2026-11-24 价目重构）也不建收银项目：门票费由前台结账按「门票」票种（ticket_types）按在店时长算，
 * 再建一个能挂单的「入场」项目会重复收费（docs/PRICE_V8134.md）。餐票 1206-03 起也不建（客人吃饭走餐厅入口登记，餐价只认「餐段」）；
 * 这三类 1206-03 起整个不在价目表里管（读条目时就略过，@shared/price-catalog PRICE_MOVED_KINDS），以前建出来的由迁移 866 停用。
 */
export const NOT_ITEMS = PRICE_NOT_ITEM_KINDS;

/** 收银项目上的类别（部门营业额、券、会员折扣按它算；PC21） */
export function itemCategoryOf(e: Pick<PriceCatalogEntry, 'sheet' | 'kind' | 'section'>): string {
  switch (e.sheet) {
    case 'store':
      return e.kind === 'meal_ticket' ? '餐饮' : '入场';
    case 'entertainment':
      return '娱乐';
    case 'dish':
      return '餐饮';
    case 'massage':
      return e.section || '康美';
    default:
      return '其他';
  }
}

/** 能不能卖：在用、可以下单、有价（待定价的不行） */
export const sellable = (e: PriceCatalogEntry) => e.active && e.orderable && e.priceMode !== 'none' && e.priceCents !== null;

export interface MaterializeResult {
  created: number;
  /** 没建的：菜品没有出品档口…… */
  skipped: { key: string; name: string; reason: string }[];
  /** 补齐了设置的原有收银项目 */
  fitted: { itemId: number; name: string; changes: string[] }[];
  /** 写了图片、英文名、单位的菜（品牌部零点总表，迁移 922） */
  dressed: { itemId: number; name: string; changes: string[] }[];
  /** 覆盖餐厅原有的菜：下架的（没对上这份零点菜品的餐厅菜） */
  retired: { itemId: number; name: string }[];
  /** 新建成草稿、先不上架的菜（小类没设默认档口，LS8） */
  drafts: { itemId: number; name: string; reason: string }[];
}

/** 零点菜品这一项的菜在哪一处、哪个小类（LS7）：分类与那一处的小类同名的用它，不然那一处的第一个小类；果吧没有小类 */
export function dishSlotOf(e: Pick<PriceCatalogEntry, 'section' | 'category'>, outlets: readonly DiningOutletDef[]): DiningSlot {
  const outlet = dishOutletOfSection(e.section);
  const groups = outletDef(outlet, outlets).groups;
  return { outlet, group: groups.includes(e.category) ? e.category : (groups[0] ?? '') };
}

/** 菜品上的单位只放得下 4 个字（与电子菜单一样）；更长的不写 */
const DISH_UNIT_MAX = 4;

/**
 * 零点菜品的图、英文名、单位写到菜品（迁移 922）。平板读的就是菜品上的这几样（菜品理顺第 2 批，迁移 929），不再另写电子菜单。
 * 平时（新对上的菜）表里空着的不动（不把原来的图、英文清掉）；strict（勾了「覆盖餐厅原有的菜」）一律照表：
 * 表里没有图、没有英文的清掉原来的，平板上另写的菜名也去掉、显示表里的菜名（店主 2026-12-10：名称、图片、英文一一对应）。单位表里没写或超过 4 个字的照旧。
 * 调用方已按 id 升序锁住这个收银项目
 */
async function dressDish(tx: Tx, id: number, e: PriceCatalogEntry, strict: boolean): Promise<string[]> {
  const nameEn = (e.nameEn ?? '').trim();
  const unit = e.unit.trim().length <= DISH_UNIT_MAX ? e.unit.trim() : '';
  const imageId = e.imageId ?? null;
  if (!strict && !nameEn && !unit && imageId === null) return [];
  const [it] = await tx<{ dishNameEn: string; dishUnit: string; dishImageId: number | null }[]>`
    SELECT dish_name_en, dish_unit, dish_image_id FROM service_items WHERE id = ${id}`;
  if (!it) return [];
  const changes: string[] = [];
  const hadImage = it.dishImageId === null ? null : Number(it.dishImageId);
  const next = {
    nameEn: strict ? nameEn : nameEn || it.dishNameEn,
    unit: unit || it.dishUnit,
    imageId: strict ? imageId : (imageId ?? hadImage),
  };
  if (next.nameEn !== it.dishNameEn) changes.push(next.nameEn ? `英文名「${next.nameEn}」` : '去掉了英文名（表里没有）');
  if (next.unit !== it.dishUnit) changes.push(`单位「${next.unit}」`);
  if (next.imageId !== hadImage) changes.push(next.imageId === null ? '去掉了图片（表里没有）' : '换了图片');
  // 平板上的菜名（菜品理顺第 2 批，迁移 929）：照表覆盖时去掉另写的菜单名，平板显示价目表的菜名
  const [m] = strict ? await tx<{ dishMenuName: string }[]>`SELECT dish_menu_name FROM service_items WHERE id = ${id}` : [];
  if (m?.dishMenuName) changes.push(`平板菜名改回「${e.name.trim()}」`);
  if (changes.length) {
    await tx`
      UPDATE service_items SET dish_name_en = ${next.nameEn}, dish_unit = ${next.unit}, dish_image_id = ${next.imageId},
        dish_menu_name = CASE WHEN ${strict} THEN '' ELSE dish_menu_name END, updated_at = clock_timestamp()
      WHERE id = ${id}`;
  }
  return changes;
}

/** 餐厅里的酒水、饮品类小分类（不下架）。不写成 /饮/：默认的菜品小分类「餐饮」也带「饮」 */
const DRINK_GROUP = /酒|饮料|饮品|茶|咖啡/;

/**
 * 覆盖餐厅原有的菜（迁移 922，数据集勾了 replace_dishes、整份同步时）：餐厅里（不含酒水）在用的菜，没对上这份价目表里在用的零点菜品的，
 * 一律下架（不删；已开的单照旧显示原名称、原价）。水吧、果吧、要技师的项目不动；导入时新表没写到餐厅那几节的不勾这一项（LS9）。
 * 要下架的只从 locked 里挑：调用方在一开始就把对接的收银项目与这批候选合在一起按 id 升序锁上了，这里不再另锁一批
 * （另锁一批会与菜品导入「全部 id 升序」交叉等待，审查 P1）；锁完以后别人新建的菜不在 locked 里，这一次不动
 */
async function retireOtherDishes(tx: Tx, keep: Set<number>, locked: Set<number>): Promise<{ itemId: number; name: string }[]> {
  const rows = (
    await tx<{ id: number; name: string; category: string; diningOutlet: string | null; diningGroup: string; stationName: string }[]>`
    SELECT i.id, i.name, i.category, i.dining_outlet, i.dining_group, k.name AS station_name
    FROM service_items i JOIN kitchen_stations k ON k.id = i.station_id
    WHERE i.active AND NOT i.technician_required AND i.dish_deleted_at IS NULL ORDER BY i.id`
  ).filter((r) => locked.has(Number(r.id)));
  const outlets = await loadDiningOutlets(tx);
  const off = rows.filter((r) => {
    if (keep.has(Number(r.id))) return false;
    const slot = diningSlotOf({ outlet: r.diningOutlet, group: r.diningGroup, category: r.category, stationName: r.stationName }, outlets);
    return slot.outlet === 'restaurant' && !DRINK_GROUP.test(slot.group);
  });
  if (!off.length) return [];
  const ids = off.map((r) => Number(r.id));
  await tx`UPDATE service_items SET active = false, updated_at = clock_timestamp() WHERE id IN ${tx(ids)} AND active`;
  return off.map((r) => ({ itemId: Number(r.id), name: r.name }));
}

/** 餐厅原有的菜用得最多的档口（不挂到水吧、果吧）；还没有餐厅的菜时用第一个在用的档口；没有在用的档口为 null */
async function pickStation(tx: Tx): Promise<number | null> {
  const [s] = await tx<{ id: number }[]>`
    SELECT k.id FROM kitchen_stations k
    LEFT JOIN service_items i ON i.station_id = k.id AND i.active AND i.dining_outlet = 'restaurant' AND NOT i.catalog_managed
    WHERE k.active GROUP BY k.id, k.sort_order ORDER BY count(i.id) DESC, k.sort_order, k.id LIMIT 1`;
  return s ? Number(s.id) : null;
}

const NO_STATION = '还没有在用的出品档口，菜品上不了点单页（先在后台建一个档口，再切换生效一次）';

/**
 * 门店原有的收银项目对上价目表的一项以后，补齐上得了房态中心、点单页的设置（PC28）。只补缺的，已经对的不动；
 * 返回改了哪几样（空的说明本来就齐），或者补不了的原因
 */
async function fitExisting(tx: Tx, id: number, e: PriceCatalogEntry, station: () => Promise<number | null>): Promise<string[] | { reason: string }> {
  const [it] = await tx<{ technicianRequired: boolean; durationMinutes: number | null; stationId: number | null; stationActive: boolean | null }[]>`
    SELECT i.technician_required, i.duration_minutes, i.station_id, k.active AS station_active
    FROM service_items i LEFT JOIN kitchen_stations k ON k.id = i.station_id WHERE i.id = ${id}`;
  if (!it) return [];
  const changes: string[] = [];
  if (e.sheet === 'massage') {
    const minutes = minutesOf(e) ?? it.durationMinutes;
    if (!it.technicianRequired || minutes !== it.durationMinutes) {
      if (!it.technicianRequired) changes.push('标为需要技师');
      if (minutes !== it.durationMinutes) changes.push(`时长 ${it.durationMinutes ?? '—'} → ${minutes} 分钟`);
      await tx`UPDATE service_items SET technician_required = true, duration_minutes = ${minutes}, updated_at = clock_timestamp() WHERE id = ${id}`;
    }
  }
  // 点单页列的是挂在在用档口上、在用、不要技师的菜；没写点单分区的按类别归到默认分区（diningSlotOf），这里不改它
  if (e.sheet === 'dish' && (it.stationId === null || !it.stationActive)) {
    const sid = await station();
    if (sid === null) return { reason: NO_STATION };
    changes.push(it.stationId === null ? '挂上出品档口' : '换到在用的出品档口');
    await tx`UPDATE service_items SET station_id = ${sid}, updated_at = clock_timestamp() WHERE id = ${id}`;
  }
  return changes;
}

/**
 * 在调用方的事务里（价目表那几行已经锁住）把生效中的价目表落到收银项目。keys 给了只处理这几项。
 * 返回新建了几个、哪些没建。
 */
export async function materializeCatalog(
  tx: Tx,
  entries: PriceCatalogEntry[],
  opts: { keys?: string[]; staffId: number; /** 这份价目表勾了「覆盖餐厅原有的菜」（迁移 922） */ replaceDishes?: boolean },
): Promise<MaterializeResult> {
  const storeId = currentStoreId();
  const out: MaterializeResult = { created: 0, skipped: [], fitted: [], dressed: [], retired: [], drafts: [] };
  // 收银项目全公司一份，名称、分类、停用只跟本店（编号 1）的价目表走；第二家店的价目表只写本店价（syncLinkedPrices），
  // 不碰收银项目这一行——否则第二家店切换生效时会按它那份把总店在售的项目停用、改名（测试会话 8.1.32 报告：分店启用后总店的「斯诺克」被停用）
  if (storeId !== DEFAULT_STORE_ID) return out;
  const { byEntry } = priceCategoriesOf(entries);
  // 同名的在用项优先（与对比、对接同一个键）
  const byKey = new Map<string, { e: PriceCatalogEntry; c: PriceCategory }>();
  entries.forEach((e, i) => {
    if (NOT_ITEMS.has(e.kind)) return;
    const k = priceNameKey(e);
    const had = byKey.get(k);
    if (!had || (!had.e.active && e.active)) byKey.set(k, { e, c: byEntry[i]! });
  });
  const wanted = opts.keys ? new Set(opts.keys) : null;
  const links = new Map((await tx<{ entryKey: string; itemId: number }[]>`SELECT entry_key, item_id FROM price_catalog_links WHERE store_id = ${storeId}`).map((l) => [l.entryKey, Number(l.itemId)]));
  // 同名同价写在几节里的成一道（菜品理顺第 4d 批 LS4）：每一组留一项对接菜，别的几项跟着它、不另建菜；只同步其中一项时整组一起。
  // 对接菜的那一项这次没了、跟着它的还在的，先把对接挪过去（adoptOrphanLinks），菜还是那一道
  await adoptOrphanLinks(tx, storeId, byKey, links);
  const twins = dishTwins(byKey, links);
  if (wanted) for (const [k, lead] of twins.leadOf) if (wanted.has(k)) wanted.add(lead);
  /** 这一组（对接菜的那一项与跟着它的几项）有没有能卖的 */
  const groupSellable = (key: string, e: PriceCatalogEntry) => sellable(e) || (twins.of.get(key) ?? []).some(sellable);
  // 已对接的收银项目按 id 升序先锁上（与 syncLinkedPrices、后台价目、菜品维护同一个顺序），再逐个改分类。
  // 勾了「覆盖餐厅原有的菜」的整份同步：可能要下架的那批（挂了档口、在用、不要技师的）也在这一次里一起按 id 升序锁上，不分两批
  const replacing = !!opts.replaceDishes && !wanted;
  const lockIds = new Set(links.values());
  if (replacing) {
    for (const r of await tx<{ id: number }[]>`
      SELECT i.id FROM service_items i JOIN kitchen_stations k ON k.id = i.station_id
      WHERE i.active AND NOT i.technician_required AND i.dish_deleted_at IS NULL`) {
      lockIds.add(Number(r.id));
    }
  }
  if (lockIds.size) await tx`SELECT id FROM service_items WHERE id IN ${tx([...lockIds])} ORDER BY id FOR NO KEY UPDATE`;
  // 已有同名收银项目的（名称不管空格、大小写，恰好一个在用、还没对接、价目表里也只有一项叫这个名字）对上它，不另建（与按名称自动对接同一条规则）
  const usedItems = new Set(links.values());
  const nameKey = (s: string) => s.replace(/\s+/g, '').toLowerCase();
  const itemsByName = new Map<string, number[]>();
  for (const it of await tx<{ id: number; name: string }[]>`SELECT id, name FROM service_items WHERE active AND NOT catalog_managed ORDER BY id`) {
    itemsByName.set(nameKey(it.name), [...(itemsByName.get(nameKey(it.name)) ?? []), Number(it.id)]);
  }
  const entriesByName = new Map<string, number>();
  for (const [k, { e }] of byKey) if (e.active && !twins.leadOf.has(k)) entriesByName.set(nameKey(e.name), (entriesByName.get(nameKey(e.name)) ?? 0) + 1);
  let station: number | null | undefined;
  const stationOf = async () => {
    if (station === undefined) station = await pickStation(tx);
    return station;
  };
  // 新建的菜放在哪（LS7、LS8）：小类的默认档口（在用的）；没有的先挂第一个在用的档口、记成草稿；一个在用的档口都没有为 null
  let placing: { outlets: readonly DiningOutletDef[]; groupStations: Record<string, number>; active: Set<number>; first: number | null } | undefined;
  const placeOf = async (e: PriceCatalogEntry) => {
    if (!placing) {
      const stations = await tx<{ id: number }[]>`SELECT id FROM kitchen_stations WHERE active ORDER BY sort_order, id`;
      placing = {
        outlets: await loadDiningOutlets(tx),
        groupStations: await groupStationsNow(tx),
        active: new Set(stations.map((s) => Number(s.id))),
        first: stations[0] ? Number(stations[0].id) : null,
      };
    }
    if (placing.first === null) return null;
    const slot = dishSlotOf(e, placing.outlets);
    const def = placing.groupStations[slotKey(slot)];
    if (def !== undefined && placing.active.has(Number(def))) return { slot, stationId: Number(def), draft: null };
    return { slot, stationId: placing.first, draft: '小类没设默认档口：先挂第一个在用的档口、先不上架，在菜品管理里选好出品档口再上架' };
  };
  const newDrafts = new Map<number, { name: string; reason: string }>();
  // 草稿（导入成的、价目表建的缺档口的）切换生效时不跟着价目表上架
  const drafts = await loadDishDrafts(tx);
  // 原有的同名收银项目：补齐设置（PC28），记下改了什么、补不了的原因
  const fit = async (id: number, key: string, e: PriceCatalogEntry) => {
    const r = await fitExisting(tx, id, e, stationOf);
    if (Array.isArray(r)) {
      if (r.length) out.fitted.push({ itemId: id, name: e.name, changes: r });
    } else out.skipped.push({ key, name: e.name, reason: r.reason });
  };
  // 图片、英文名、单位：新对上（新建或按名称对上）的菜写上；勾了「覆盖餐厅原有的菜」的整份同步时已经对接的也照这份写一遍。
  // 平时（导别的表、改一项价）切换不动已经对接的菜，免得把菜品管理、电子菜单里后来换的图又换回去
  const overwrite = replacing;
  const dress = async (id: number, e: PriceCatalogEntry) => {
    if (e.sheet !== 'dish' || !sellable(e)) return;
    const changes = await dressDish(tx, id, e, overwrite);
    if (changes.length) out.dressed.push({ itemId: id, name: e.name, changes });
  };
  for (const [key, { e, c }] of byKey) {
    if (wanted && !wanted.has(key)) continue;
    if (twins.leadOf.has(key)) continue;
    const itemId = links.get(key);
    const along = (twins.of.get(key) ?? []).filter(sellable);
    if (itemId !== undefined) {
      // 已对接：补分类；价目表新建的还跟着改名称、时长、停用
      await tx`
        UPDATE service_items SET catalog_key = ${key}, catalog_category_code = ${c.code}, catalog_category_name = ${c.name}, catalog_group = ${c.group}, catalog_sort = ${c.sort},
          catalog_code = ${e.code || null}, updated_at = clock_timestamp()
        WHERE id = ${itemId}`;
      await tx`
        UPDATE service_items SET name = ${e.name}, duration_minutes = ${minutesOf(e)}, gender = ${genderOf(e)}, technician_required = ${e.sheet === 'massage'},
          active = ${groupSellable(key, e) && !drafts.has(itemId)}, updated_at = clock_timestamp()
        WHERE id = ${itemId} AND catalog_managed AND dish_deleted_at IS NULL`;
      if (sellable(e)) await fit(itemId, key, e);
      // 又多写在几节里的（LS4）：售卖餐段补上那几节的餐段，只加不减
      if (along.length) {
        const [cur] = await tx<{ salePeriods: string[] | null }[]>`SELECT sale_periods FROM service_items WHERE id = ${itemId} AND dish_deleted_at IS NULL`;
        const next = cur
          ? widenedSalePeriods(
              cur.salePeriods,
              along.map((x) => x.section),
            )
          : null;
        if (next) await tx`UPDATE service_items SET sale_periods = ${next}::text[], updated_at = clock_timestamp() WHERE id = ${itemId}`;
      }
      if (overwrite) await dress(itemId, e);
      continue;
    }
    // 待定价的先不建（收银项目必须有价），补价后再建
    if (!sellable(e)) continue;
    // 以前建过、后来取消了对接的：重新对上，不再建一个
    const [had] = await tx<{ id: number }[]>`SELECT id FROM service_items WHERE catalog_key = ${key} AND catalog_managed FOR NO KEY UPDATE`;
    let id = had ? Number(had.id) : null;
    const same = itemsByName.get(nameKey(e.name));
    if (id === null && same?.length === 1 && !usedItems.has(same[0]!) && entriesByName.get(nameKey(e.name)) === 1) {
      id = same[0]!;
      await tx`
        UPDATE service_items SET catalog_key = ${key}, catalog_category_code = ${c.code}, catalog_category_name = ${c.name}, catalog_group = ${c.group}, catalog_sort = ${c.sort},
          catalog_code = ${e.code || null}, updated_at = clock_timestamp()
        WHERE id = ${id}`;
      await fit(id, key, e);
    }
    if (id === null) {
      const dish = e.sheet === 'dish';
      // 菜（LS7、LS8）：按节定出品口、小类、售卖餐段，挂小类的默认档口；没设默认档口的先挂第一个在用的档口、成草稿先不上架
      const place = dish ? await placeOf(e) : null;
      if (dish && !place) {
        out.skipped.push({ key, name: e.name, reason: NO_STATION });
        continue;
      }
      const [row] = await tx<{ id: number }[]>`
        INSERT INTO service_items ${tx({
          name: e.name,
          category: itemCategoryOf(e),
          price: e.priceCents!,
          active: !place?.draft,
          sort_order: c.sort,
          duration_minutes: minutesOf(e),
          gender: genderOf(e),
          technician_required: e.sheet === 'massage',
          station_id: place ? place.stationId : null,
          dining_outlet: place ? place.slot.outlet : null,
          dining_group: place ? place.slot.group : '',
          catalog_key: key,
          catalog_managed: true,
          catalog_category_code: c.code,
          catalog_category_name: c.name,
          catalog_group: c.group,
          catalog_sort: c.sort,
          catalog_code: e.code || null,
        } as never)}
        RETURNING id`;
      id = Number(row!.id);
      // 价格档：双价 → 专业 + 优选（PC7），单价 → 标准；随后 syncLinkedPrices 照价目表写一遍
      const tiers =
        e.priceMode === 'dual' && e.price2Cents !== null
          ? [
              ['professional', e.priceCents!],
              ['premium', e.price2Cents],
            ]
          : [['standard', e.priceCents!]];
      for (const [tier, price] of tiers) await tx`INSERT INTO service_item_prices (item_id, tier, price) VALUES (${id}, ${tier as string}, ${price as number})`;
      // 售卖餐段：这一项与跟着它的几项写在哪几节就卖哪几餐（LS4；只有一项的就是那一节的餐段）
      const periods = place ? dishSectionsPeriods([e, ...along].map((x) => x.section)) : null;
      if (periods) await tx`UPDATE service_items SET sale_periods = ${periods}::text[] WHERE id = ${id}`;
      if (place?.draft) newDrafts.set(id, { name: e.name, reason: place.draft });
      out.created += 1;
    }
    await tx`INSERT INTO price_catalog_links (store_id, entry_key, item_id, created_by) VALUES (${storeId}, ${key}, ${id}, ${opts.staffId})`;
    links.set(key, id);
    usedItems.add(id);
    await dress(id, e);
  }
  if (newDrafts.size) {
    await writeDishDrafts(tx, new Map([...newDrafts.keys()].map((id) => [id, ['出品档口'] as const])), opts.staffId);
    for (const [itemId, d] of newDrafts) out.drafts.push({ itemId, ...d });
  }
  // 整份同步（切换生效、回滚）时：价目表新建的、这份价目表里已经没有的那些停用（已开的单照旧显示原名称、原价）
  if (!wanted) {
    const keep = [...byKey.keys()];
    // 菜只停这份价目表里有的那几处的（LS9：导入时新表没写到的那几处照原来的带过来；回滚到一份没有水吧、果吧的旧价目表时，价目表建的水吧、果吧的菜不动）
    const present = new Set(entries.filter((e) => e.sheet === 'dish').map((e) => dishOutletOfSection(e.section)));
    await tx`
      UPDATE service_items SET active = false, updated_at = clock_timestamp()
      WHERE catalog_managed AND active AND NOT (catalog_key = ANY(${keep}::text[]))
        AND (station_id IS NULL OR technician_required OR coalesce(dining_outlet, 'restaurant') = ANY(${[...present]}::text[]))`;
    // 覆盖餐厅原有的菜：留下的是对上这份价目表里在用的零点菜品的那几个，别的餐厅菜下架
    if (replacing) {
      const live = new Set([...byKey].filter(([k, { e }]) => e.sheet === 'dish' && groupSellable(k, e)).map(([k]) => k));
      out.retired = await retireOtherDishes(tx, new Set([...links].filter(([k]) => live.has(k)).map(([, id]) => id)), lockIds);
    }
  }
  return out;
}

/**
 * 同名同价的几项（LS4，dishTwinKey）：跟着别人的那一项 → 对接菜的那一项（leadOf），对接菜的那一项 → 跟着它的几项（of）。
 * 对接菜的那一项：已经对接了的；都没对接的取第一个能卖的。已经对接了别的菜的不跟（以前分开建的几道，等菜品管理的「同名菜」清单确认合并）
 */
export function dishTwins(byKey: ReadonlyMap<string, { e: PriceCatalogEntry }>, links: ReadonlyMap<string, number>) {
  const groups = new Map<string, string[]>();
  for (const [key, { e }] of byKey) {
    const t = dishTwinKey(e);
    if (t) groups.set(t, [...(groups.get(t) ?? []), key]);
  }
  const leadOf = new Map<string, string>();
  const of = new Map<string, PriceCatalogEntry[]>();
  for (const keys of groups.values()) {
    if (keys.length < 2) continue;
    const lead = keys.find((k) => links.has(k)) ?? keys.find((k) => sellable(byKey.get(k)!.e)) ?? keys[0]!;
    for (const k of keys) {
      if (k === lead || links.has(k)) continue;
      leadOf.set(k, lead);
      of.set(lead, [...(of.get(lead) ?? []), byKey.get(k)!.e]);
    }
  }
  return { leadOf, of };
}

/**
 * 对接菜的那一项这次没了、同名的几项还在（LS4）：同名同价写在几节里的只有一项对接了菜，跟着它的几项没有对接；
 * 那一项删了（或改了名）以后剩下的几项对不上这道菜，会另建一道、原来那道停用，加料、成本卡、平板位置、次卡就都对不上了。
 * 这里把对接挪到剩下的同一处、同名的那一组（剩下几组价不一样的，挑与这道菜现在的价一样的那组；挑不出来的不挪，照旧另建），
 * 菜还是那一道，跟着在 materializeCatalog 里改名称、价、上下架。只挪价目表建的、没删的菜。改了 links（调用方接着用）
 */
async function adoptOrphanLinks(tx: Tx, storeId: number, byKey: ReadonlyMap<string, { e: PriceCatalogEntry }>, links: Map<string, number>) {
  const orphans = [...links].filter(([k]) => !byKey.has(k));
  if (orphans.length === 0) return;
  const items = await tx<{ id: number; name: string; outlet: string }[]>`
    SELECT id, name, coalesce(dining_outlet, 'restaurant') AS outlet FROM service_items
    WHERE id IN ${tx(orphans.map(([, id]) => id))} AND catalog_managed AND dish_deleted_at IS NULL AND station_id IS NOT NULL AND NOT technician_required
    ORDER BY id`;
  if (items.length === 0) return;
  const tiers = await tx<{ itemId: number; tier: string; price: number }[]>`
    SELECT item_id, tier, price FROM service_item_prices WHERE item_id IN ${tx(items.map((i) => Number(i.id)))} ORDER BY item_id, tier`;
  // 与新建时写的价格档一样：双价 → 专业 + 优选，单价 → 标准（按档名排）
  const entrySig = (e: PriceCatalogEntry) => (e.priceMode === 'dual' && e.price2Cents !== null ? `premium:${e.price2Cents},professional:${e.priceCents}` : `standard:${e.priceCents}`);
  const taken = new Set<string>();
  for (const it of items) {
    const id = Number(it.id);
    const groups = new Map<string, string[]>();
    for (const [k, { e }] of byKey) {
      const t = dishTwinKey(e);
      if (t === null || links.has(k) || taken.has(t)) continue;
      if (dishOutletOfSection(e.section) !== it.outlet || priceNameNorm(e.name) !== priceNameNorm(it.name)) continue;
      groups.set(t, [...(groups.get(t) ?? []), k]);
    }
    let pick = [...groups];
    if (pick.length > 1) {
      const sig = tiers
        .filter((t) => Number(t.itemId) === id)
        .map((t) => `${t.tier}:${t.price}`)
        .sort()
        .join(',');
      pick = pick.filter(([, keys]) => entrySig(byKey.get(keys[0]!)!.e) === sig);
    }
    if (pick.length !== 1) continue;
    const [twin, keys] = pick[0]!;
    const lead = keys.find((k) => sellable(byKey.get(k)!.e)) ?? keys[0]!;
    const from = orphans.find(([, itemId]) => itemId === id)![0];
    await tx`UPDATE price_catalog_links SET entry_key = ${lead} WHERE store_id = ${storeId} AND entry_key = ${from}`;
    links.delete(from);
    links.set(lead, id);
    taken.add(twin);
  }
}

/** 收银项目上的时长：服务时长（按摩）/ 基础价含的时长（门票、娱乐）；超过一天的不写 */
const minutesOf = (e: PriceCatalogEntry) => (e.durationMinutes !== null && e.durationMinutes <= 1440 ? e.durationMinutes : null);
/** 只限一种性别的写上（男 / 女都行的不写） */
const genderOf = (e: PriceCatalogEntry) => (e.gender === 'female' || e.gender === 'male' ? e.gender : null);
