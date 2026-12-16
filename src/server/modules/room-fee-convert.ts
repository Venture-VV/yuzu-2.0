// 旧设置换算成房型收费的预览（店主 2026-12-15，docs/ROOM_BILLING_1215.md 第 8 节、FJ47；第 2 批 2c）：
// 照结账时实际用的那一处，逐间读出房间现在怎么收房费——
//   · 开单即占用的房间：价目表「轰趴房」写了房号的几档（「按导入的房间价格」开着时），否则按业态的计费；
//   · 房态中心的房间：价目表「房间价格」（同一个开关开着时），否则房态中心规则里按业态的房费；
//   · 客房：房间挂的客房房型（全天房、钟点房）；
//   · 虫洞位（2d）：入住时挂的虫洞费（「房间 → 规则」里设的项目）。
// 再按房型交给 @shared/room-fee-convert 换。只读、不加锁：店主勾选确认后由 saveFeePlans 在锁里按版本号写。

import { defaultTier, tierPrice } from '@shared/catalog';
import { roomKindOf, type RoomCategoriesAdmin } from '@shared/room-center';
import { isWormholeType, roomFeeRuleOf } from '@shared/room-center-rules';
import { convertOldPrices, type FeeConvertRoom, type FeeConvertPreview, type OldRoomPrice } from '@shared/room-fee-convert';
import type { RoomFeePlan } from '@shared/room-fees';
import type { Db } from '../db';
import { currentStoreId } from '../lib/store-context';
import { loadPricedItems } from './pricing';
import { loadRoomCenterRules } from './room-center-fees';
import { catalogPartyRoomPrices, catalogRoomPrices } from './room-price';
import { loadUsageRules, pricingOf, usagePricingViews } from './usages';

const planPart = ({ categoryId: _c, version: _v, updatedAt: _u, updatedByName: _n, ...plan }: RoomCategoriesAdmin['feePlans'][number]): RoomFeePlan => plan;

/** 每个在用房型：现在怎么收、换成什么（admin 是后台房型那一份，房间归哪个房型照它） */
export async function feeConvertPreview(db: Db, admin: RoomCategoriesAdmin): Promise<FeeConvertPreview> {
  const rules = await loadRoomCenterRules(db);
  const usage = await loadUsageRules(db);
  const usageViews = await usagePricingViews(db, usage);
  const catalogOn = rules.roomPrice.enabled;
  const grace = rules.roomPrice.graceMinutes;
  const spaces = admin.spaces.filter((s) => !s.table && s.categoryId !== null);
  const ids = spaces.map((s) => s.spaceId);
  const roomPrices = catalogOn ? await catalogRoomPrices(db, ids) : new Map();
  const partyPrices = catalogOn ? await catalogPartyRoomPrices(db, ids) : new Map();
  // 按业态的房费记在收银项目上：项目的价就是每小时价
  const ruleItems = await loadPricedItems(db, [...rules.roomFees.flatMap((f) => (f.enabled && f.feeItemId ? [f.feeItemId] : [])), ...(rules.wormhole.feeItemId ? [rules.wormhole.feeItemId] : [])]);
  const wormholeOld = (): OldRoomPrice => {
    if (!rules.wormhole.feeItemId) return { kind: 'none' };
    const item = ruleItems.get(rules.wormhole.feeItemId);
    const tier = item?.active ? defaultTier(item.prices) : null;
    const price = item && tier ? tierPrice(item.prices, tier) : null;
    return item && price !== null ? { kind: 'wormhole', itemName: item.name, price } : { kind: 'broken', reason: '虫洞费的项目已停用或没有价格，旧设置换不出来' };
  };
  const ruleOld = (businessType: string): OldRoomPrice => {
    const rule = roomFeeRuleOf(rules, businessType);
    if (!rule) return { kind: 'none' };
    const item = ruleItems.get(rule.feeItemId!);
    const tier = item?.active ? defaultTier(item.prices) : null;
    const price = item && tier ? tierPrice(item.prices, tier) : null;
    if (!item || price === null) return { kind: 'broken', reason: `按业态「${businessType}」的房费项目已停用或没有价格，旧设置换不出来` };
    return { kind: 'rule', businessType, itemName: item.name, hourPrice: price, minMinutes: rule.minMinutes, stepMinutes: rule.stepMinutes, capCents: rule.capCents };
  };
  const usageOld = (businessType: string): OldRoomPrice => {
    const view = usageViews.get(businessType);
    if (view) {
      return {
        kind: 'usage',
        businessType,
        itemName: view.itemName,
        hourPrice: view.hourPrice,
        minMinutes: view.minMinutes,
        stepMinutes: view.stepMinutes,
        extraPrice: view.extraPrice ?? null,
        openFee: view.openFee,
      };
    }
    return pricingOf(usage, businessType) ? { kind: 'broken', reason: `开单即占用「${businessType}」的房费项目已停用或没有价格，旧设置换不出来` } : { kind: 'none' };
  };
  const roomsOf = new Map<number, FeeConvertRoom[]>();
  const add = (categoryId: number, room: FeeConvertRoom) => roomsOf.set(categoryId, [...(roomsOf.get(categoryId) ?? []), room]);
  for (const s of spaces) {
    let old: OldRoomPrice;
    if (isWormholeType(rules, s.businessType)) {
      old = wormholeOld();
    } else if (roomKindOf(s.businessType, usage.businessTypes) === 'party') {
      const p = partyPrices.get(s.spaceId);
      old = p ? { kind: 'party', name: p.name, tiers: p.tiers, graceMinutes: grace } : usageOld(s.businessType);
    } else {
      const p = roomPrices.get(s.spaceId);
      old = p
        ? {
            kind: 'catalog',
            name: p.name,
            priceCents: p.priceCents,
            durationMinutes: p.durationMinutes,
            extraPriceCents: p.extraPriceCents,
            extraMinutes: p.extraMinutes,
            capCents: p.capCents,
            graceMinutes: grace,
          }
        : ruleOld(s.businessType);
    }
    add(s.categoryId!, { code: s.code, old });
  }
  // 客房不在 admin.spaces 里：按客房房间挂的空间归房型。只有一个在用的客房房型时客房都归它；
  // 有几个时只认按房号直接指定了房型的（第 2 批 2d 客房房间自动挂接以后都会指定），其余列在 notes 里
  const hotelCats = admin.categories.filter((c) => c.active && c.source === 'hotel');
  const notes: string[] = [];
  if (hotelCats.length) {
    const rows = await db<{ roomNo: string; categoryId: number | null; typeName: string; kind: 'daily' | 'hourly'; price: number; blockMinutes: number | null }[]>`
      SELECT r.room_no, s.room_category_id AS category_id, t.name AS type_name, t.kind, t.price, t.block_minutes
      FROM rooms r JOIN room_types t ON t.id = r.room_type_id LEFT JOIN spaces s ON s.id = r.space_id
      WHERE r.active AND r.store_id = ${currentStoreId()}
      ORDER BY r.sort_order, r.room_no`;
    const lost: string[] = [];
    for (const r of rows) {
      const direct = r.categoryId === null ? undefined : hotelCats.find((c) => c.id === Number(r.categoryId));
      const cat = direct ?? (hotelCats.length === 1 ? hotelCats[0] : undefined);
      if (!cat) {
        lost.push(r.roomNo);
        continue;
      }
      add(cat.id, {
        code: r.roomNo,
        old: { kind: 'hotel', typeName: r.typeName, daily: r.kind === 'daily', price: Number(r.price), blockMinutes: r.blockMinutes === null ? null : Number(r.blockMinutes) },
      });
    }
    if (lost.length) notes.push(`客房 ${lost.join('、')} 没指定归哪个客房房型（有 ${hotelCats.length} 个客房房型），这次不算进去`);
  }
  const plans = new Map(admin.feePlans.map((p) => [p.categoryId, p]));
  const rows = admin.categories
    .filter((c) => c.active)
    .map((c) => {
      const view = plans.get(c.id) ?? null;
      const current = view ? planPart(view) : null;
      return { categoryId: c.id, name: c.name, source: c.source, version: view?.version ?? null, current, result: convertOldPrices(c.source, roomsOf.get(c.id) ?? [], current) };
    });
  return { rows, catalogOn, graceMinutes: grace, notes };
}
