// 菜品理顺第 3 批（店主 2026-12-13 LS1、LS5，docs/DISH_UNIFY.md 第 5 节）：在「餐饮 → 菜品管理」里改对接了「全品类价目表」的菜
// （改价、改名、删除、单道新增），同一个事务里写回价目表——生效中的那一项改了、留了改价留痕，下次导出就是新的，切换生效也不会改回去。
//
// 加锁（docs/LOCKING.md 第 1 节「菜品管理」）：操作编号与「菜品维护」咨询锁（调用方 runDishOp 已取）→ 这家门店价目表的咨询锁
// → 这家门店全部价目表行（lockSets，id 升序 FOR UPDATE）→ 这道菜对接的那一项与草稿里同名键的那一项（id 升序 FOR UPDATE）
// → 之后调用方才锁菜（service_items）。与「要清理的菜」、切换生效、对接、改条目同一个方向（价目表 → 收银项目）；价目表那几条路径
// 不取「菜品维护」锁，不成环。
//
// 只在本店（编号 1）写回：菜的名称、价格全公司一份，只跟本店的价目表走（materialize.ts）；第二家店改到对接的菜照旧拒绝（PRICE_LINKED）。

import type { DishPriceEntry } from '@shared/dishes';
import { dishTwinKey, priceNameKey, RESTAURANT_DISH_SECTIONS, withDerivedPrice, type DishSection, type PriceCatalogEntry } from '@shared/price-catalog';
import type { TierPrice } from '@shared/catalog';
import type { Db, Tx } from '../../db';
import type { OpContext } from '../../lib/context';
import { conflict, unprocessable } from '../../lib/errors';
import { currentStoreId, DEFAULT_STORE_ID } from '../../lib/store-context';
import { assertUniqueName, assertValid, lockSets, logChange, readEntry, type LockedSet } from './edit';
import { assignItemCodes, registerRenamedItemCode, usedItemCodes } from './item-codes';
import { syncLinkedPrices } from './links';
import { ENTRY_COLUMNS, entryOf, rowOf } from './read';

interface Locked {
  set: LockedSet;
  entry: PriceCatalogEntry;
}

/**
 * 一道菜在价目表里的那几项：生效中 / 草稿里同名键的那一项，与同一份价目表里同名同价、跟着它的几项（菜品理顺第 4d 批 LS4，
 * 写在午餐、晚餐两节的「炸酱面」是一道菜，改价、改名、上下架、删除几项一起改，不然下次切换生效又按不一样的那几项另建一道）
 */
interface DishEntries {
  active?: Locked;
  draft?: Locked;
  along: { active: Locked[]; draft: Locked[] };
}

/** 锁好的价目表：这几道菜对接的名称键，与它们在生效中 / 草稿里的那几项 */
export interface DishCatalog {
  active: LockedSet | null;
  draft: LockedSet | null;
  keyOf: Map<number, string>;
  entries: Map<string, DishEntries>;
}

const onlyStore = () => currentStoreId() === DEFAULT_STORE_ID;

/**
 * 改菜之前、锁菜之前调用（「菜品维护」锁已取）。没有对接的菜不取价目表的锁、返回 null（调用方照旧在锁住菜以后查 assertNotPriceLinked，
 * 两步之间刚对接上的在那里拒绝）；第二家店返回 null。
 * withSets：单道新增要往生效中的价目表加一行，没对接也要锁上价目表
 */
export async function lockDishCatalog(tx: Tx, itemIds: number[], opts: { withSets?: boolean } = {}): Promise<DishCatalog | null> {
  if (!onlyStore()) return null;
  const storeId = currentStoreId();
  const peek = itemIds.length ? await tx<{ itemId: number }[]>`SELECT item_id FROM price_catalog_links WHERE store_id = ${storeId} AND item_id IN ${tx(itemIds)}` : [];
  if (!peek.length && !opts.withSets) return null;
  const sets = (await lockSets(tx)).filter((s) => s.status !== 'retired');
  const active = sets.find((s) => s.status === 'active') ?? null;
  const draft = sets.find((s) => s.status === 'draft') ?? null;
  // 锁住价目表以后再读对接（对接、取消对接都先锁价目表，这时读到的不会再变）
  const links = itemIds.length ? await tx<{ entryKey: string; itemId: number }[]>`SELECT entry_key, item_id FROM price_catalog_links WHERE store_id = ${storeId} AND item_id IN ${tx(itemIds)}` : [];
  const keyOf = new Map(links.map((l) => [Number(l.itemId), l.entryKey]));
  const entries = new Map<string, DishEntries>();
  const slotOf = (k: string) => entries.get(k) ?? { along: { active: [], draft: [] } };
  if (keyOf.size && sets.length) {
    const keys = new Set(keyOf.values());
    const rows = await tx<Record<string, unknown>[]>`
      SELECT set_id, ${tx.unsafe(ENTRY_COLUMNS)} FROM price_catalog_entries
      WHERE set_id IN ${tx(sets.map((s) => s.id))} AND deleted_at IS NULL ORDER BY id`;
    const all = rows.map((r) => ({ setId: Number(r.setId), entry: entryOf(r) }));
    const hit = all.filter((r) => keys.has(priceNameKey(r.entry)));
    // 同名同价跟着对接那一项的几项（LS4，与 materialize 的 dishTwins 同一条）：同一份价目表里、没对接别的菜的
    const linkedKeys = new Set((await tx<{ entryKey: string }[]>`SELECT entry_key FROM price_catalog_links WHERE store_id = ${storeId}`).map((l) => l.entryKey));
    const leadOf = new Map<string, string>();
    for (const h of hit) {
      const t = dishTwinKey(h.entry);
      if (t) leadOf.set(`${h.setId}|${t}`, priceNameKey(h.entry));
    }
    const twinOf = (r: { setId: number; entry: PriceCatalogEntry }) => {
      const t = dishTwinKey(r.entry);
      return t === null || linkedKeys.has(priceNameKey(r.entry)) ? undefined : leadOf.get(`${r.setId}|${t}`);
    };
    const along = all.filter((r) => twinOf(r) !== undefined);
    if (hit.length) {
      await tx`SELECT id FROM price_catalog_entries WHERE id IN ${tx([...hit, ...along].map((h) => h.entry.id!))} ORDER BY id FOR UPDATE`;
    }
    for (const h of hit) {
      const set = sets.find((s) => s.id === h.setId)!;
      const k = priceNameKey(h.entry);
      const slot = slotOf(k);
      const which = set.status === 'active' ? 'active' : 'draft';
      // 同名键在用的优先（与落库、对接同一个规则）；锁住以后重读一遍，读到的是锁里的
      if (!slot[which] || (!slot[which]!.entry.active && h.entry.active)) slot[which] = { set, entry: await readEntry(tx, h.entry.id!) };
      entries.set(k, slot);
    }
    for (const r of along) {
      const set = sets.find((s) => s.id === r.setId)!;
      const k = twinOf(r)!;
      const slot = slotOf(k);
      slot.along[set.status === 'active' ? 'active' : 'draft'].push({ set, entry: await readEntry(tx, r.entry.id!) });
      entries.set(k, slot);
    }
  }
  return { active, draft, keyOf, entries };
}

/** 对接了价目表的菜只有一个价（价目表的零点菜品一项一个价）：几档价不一样的拒绝 */
function singlePrice(prices: TierPrice[], name: string): number {
  const values = new Set(prices.map((p) => p.price));
  if (values.size !== 1) {
    throw unprocessable('PRICE_LINKED_TIERS', `「${name}」对接了全品类价目表，价目表里一道菜只有一个价：几个规格请填同一个价`);
  }
  return prices[0]!.price;
}

async function rewrite(tx: Tx, ctx: OpContext, at: Locked, next: PriceCatalogEntry, reason: string): Promise<PriceCatalogEntry> {
  const { set_id: _s, sheet: _sh, kind: _k, active: _a, source_row: _r, sort_order: _o, ...cols } = rowOf(at.set.id, next);
  await tx`
    UPDATE price_catalog_entries SET ${tx({ ...cols, variants: tx.json(next.variants as never) } as never)}, version = version + 1, updated_at = now()
    WHERE id = ${at.entry.id!}`;
  const after = await readEntry(tx, at.entry.id!);
  await logChange(tx, ctx, { set: at.set, action: 'update', before: at.entry, after, reason, opKey: null });
  return after;
}

/**
 * 改价写回（LS1）：生效中的那一项改成新价；草稿里同名键的那一项还是原来的价才跟着改（草稿里另定了价的不动，切换生效以后以草稿为准）。
 * 没对接、生效中的价目表里没有这一项的返回 null（调用方照旧只改菜）。返回写回了哪一项，与草稿里另定了价的那一项
 */
export async function writeBackDishPrice(
  tx: Tx,
  ctx: OpContext,
  cat: DishCatalog | null,
  itemId: number,
  name: string,
  prices: TierPrice[],
  reason: string,
): Promise<{ entry: PriceCatalogEntry; draftKept: PriceCatalogEntry | null } | null> {
  const key = cat?.keyOf.get(itemId);
  const slot = key ? cat!.entries.get(key) : undefined;
  if (!slot?.active) return null;
  const cents = singlePrice(prices, name);
  const a = slot.active;
  if (a.entry.priceMode !== 'single' && a.entry.priceMode !== 'none') {
    throw unprocessable('PRICE_LINKED_MODE', `「${name}」在价目表里不是单一价（${a.entry.section} · ${a.entry.category}），请到全品类价目表里改`);
  }
  const why = `菜品管理改价${reason ? `：${reason}` : ''}`;
  const same = (e: PriceCatalogEntry) => e.priceMode === a.entry.priceMode && e.priceCents === a.entry.priceCents;
  const reprice = (at: Locked) => rewrite(tx, ctx, at, withDerivedPrice({ ...at.entry, priceMode: 'single', priceCents: cents, price2Cents: null }), why);
  const entry = a.entry.priceCents === cents ? a.entry : await reprice(a);
  // 同名同价跟着的几项一起改（LS4：本来就与这一项同价）
  for (const at of slot.along.active) if (at.entry.priceCents !== cents) await reprice(at);
  let draftKept: PriceCatalogEntry | null = null;
  if (slot.draft) {
    if (same(slot.draft.entry)) {
      if (slot.draft.entry.priceCents !== cents) await reprice(slot.draft);
      for (const at of slot.along.draft) if (at.entry.priceCents !== cents) await reprice(at);
    } else draftKept = slot.draft.entry;
  }
  return { entry, draftKept };
}

/**
 * 改名写回（LS1）：生效中与草稿里同名键的那一项一起改名，对接与菜上的名称键跟着走，新名称也登记到这一项的编码。
 * 新名称在价目表同一节、同一分类里已经有在用的拒绝（PRICE_NAME_DUPLICATE）。没对接的返回 false
 */
export async function writeBackDishName(tx: Tx, ctx: OpContext, cat: DishCatalog | null, itemId: number, name: string): Promise<boolean> {
  const key = cat?.keyOf.get(itemId);
  const slot = key ? cat!.entries.get(key) : undefined;
  if (!slot?.active) return false;
  let to = key!;
  for (const at of [slot.active, slot.draft, ...slot.along.active, ...slot.along.draft]) {
    if (!at || at.entry.name === name) continue;
    const next = { ...at.entry, name };
    await assertUniqueName(tx, at.set.id, next, at.entry.id!);
    const after = await rewrite(tx, ctx, at, next, '菜品管理改名');
    if (at === slot.active) {
      to = priceNameKey(after);
      if (after.active) await registerRenamedItemCode(tx, currentStoreId(), after, ctx.actor.id);
    }
  }
  if (to !== key) {
    const taken = await tx`SELECT 1 FROM price_catalog_links WHERE store_id = ${currentStoreId()} AND entry_key = ${to} AND item_id <> ${itemId}`;
    if (taken.length) throw conflict('PRICE_NAME_DUPLICATE', `价目表里「${name}」已经对接了别的菜，换个名字`);
    await tx`UPDATE price_catalog_links SET entry_key = ${to} WHERE store_id = ${currentStoreId()} AND entry_key = ${key!}`;
    await tx`UPDATE service_items SET catalog_key = ${to} WHERE id = ${itemId} AND catalog_key = ${key!}`;
  }
  return true;
}

/**
 * 删除写回（LS1、LS12）：拿掉对接，生效中与草稿里同名键的那一项标删除并记改价留痕（不然切换生效又把菜建回来）。
 * 与「要清理的菜」同一个写法。没对接的返回 false
 */
export async function writeBackDishDelete(tx: Tx, ctx: OpContext, cat: DishCatalog | null, itemId: number): Promise<boolean> {
  const key = cat?.keyOf.get(itemId);
  if (!key) return false;
  await tx`DELETE FROM price_catalog_links WHERE store_id = ${currentStoreId()} AND entry_key = ${key}`;
  const slot = cat!.entries.get(key);
  for (const at of [slot?.active, slot?.draft, ...(slot?.along.active ?? []), ...(slot?.along.draft ?? [])]) {
    if (!at) continue;
    await tx`
      UPDATE price_catalog_entries SET active = false, deleted_at = clock_timestamp(), deleted_by = ${ctx.actor.id}, version = version + 1, updated_at = now()
      WHERE id = ${at.entry.id!}`;
    await logChange(tx, ctx, {
      set: at.set,
      action: 'delete',
      before: at.entry,
      after: { ...at.entry, active: false, version: (at.entry.version ?? 0) + 1 },
      reason: '菜品管理里删除',
      opKey: null,
    });
  }
  return true;
}

/**
 * 上架 / 下架写回（菜品理顺第 4 批，LS1、LS9）：生效中那一项跟着启用 / 停用并记改价留痕；草稿里同名键的那一项原来与生效中一样的跟着改
 * （草稿里另外停用、启用过的不动）。不写回的话，价目表新建的菜在下一次切换生效时又按价目表上架（菜品管理里的下架被改回去）。
 * 没对接、生效中的价目表里没有这一项的返回 false
 */
export async function writeBackDishActive(tx: Tx, ctx: OpContext, cat: DishCatalog | null, itemId: number, active: boolean): Promise<boolean> {
  const key = cat?.keyOf.get(itemId);
  const slot = key ? cat!.entries.get(key) : undefined;
  if (!slot?.active) return false;
  const was = slot.active.entry.active;
  // 草稿里另外停用、启用过的（与生效中原来的不一样）以草稿为准，跟着它的几项也不动
  const draftFollows = slot.draft?.entry.active === was;
  for (const at of [slot.active, ...slot.along.active, ...(draftFollows ? [slot.draft, ...slot.along.draft] : [])]) {
    if (!at || at.entry.active === active) continue;
    // 跟着的几项（LS4）：原来与这一项一样的才跟着改（另外停用了某一节的不动）
    if (at !== slot.active && at !== slot.draft && at.entry.active !== was) continue;
    await tx`UPDATE price_catalog_entries SET active = ${active}, version = version + 1, updated_at = now() WHERE id = ${at.entry.id!}`;
    const after = await readEntry(tx, at.entry.id!);
    await logChange(tx, ctx, { set: at.set, action: active ? 'reactivate' : 'deactivate', before: at.entry, after, reason: active ? '菜品管理上架' : '菜品管理下架', opKey: null });
  }
  return true;
}

export type { DishSection };

/**
 * 单道新增记进价目表（LS5）：在生效中的价目表「零点菜品」里加一项（记在哪一节由页面选），对接上刚建的菜。
 * 没有生效中的价目表、第二家店的返回 null（只建菜）。调用方先 lockDishCatalog(withSets) 再建菜、再调这个
 */
export async function writeBackNewDish(
  tx: Tx,
  ctx: OpContext,
  cat: DishCatalog | null,
  dish: { itemId: number; name: string; group: string; prices: TierPrice[]; section: DishSection },
): Promise<PriceCatalogEntry | null> {
  if (!cat?.active) return null;
  const set = cat.active;
  const cents = singlePrice(dish.prices, dish.name);
  const draft: PriceCatalogEntry = withDerivedPrice({
    sheet: 'dish',
    kind: 'dish',
    section: dish.section,
    category: (dish.group || dish.section).slice(0, 20),
    code: '',
    itemCode: null,
    name: dish.name,
    priceMode: 'single',
    priceCents: cents,
    price2Cents: null,
    rateBp: null,
    unit: '',
    durationMinutes: null,
    extraPriceCents: null,
    extraMinutes: null,
    capCents: null,
    unitsCount: null,
    roomNumbers: [],
    windowStart: null,
    windowEnd: null,
    includesMeal: null,
    venues: [],
    gender: null,
    audience: '',
    content: '',
    highlight: '',
    note: '',
    variants: [],
    orderable: true,
    active: true,
    sourceRow: null,
    sortOrder: 0,
  });
  assertValid(draft);
  await assertUniqueName(tx, set.id, draft, null);
  const key = priceNameKey(draft);
  const taken = await tx`SELECT 1 FROM price_catalog_links WHERE store_id = ${currentStoreId()} AND entry_key = ${key}`;
  if (taken.length) throw conflict('PRICE_NAME_DUPLICATE', `价目表「${dish.section}」里「${dish.name}」已经对接了别的菜，换个名字或换一节`);
  // 项目编码与价目表单条新增同一个取法（同名以前有过编码的用回它）
  const [entry] = (await assignItemCodes(tx, [draft], { storeId: currentStoreId(), staffId: ctx.actor.id, source: 'add', used: await usedItemCodes(tx, set.id) })).entries as [PriceCatalogEntry];
  const [last] = await tx<{ next: number }[]>`SELECT coalesce(max(sort_order), 0) + 1 AS next FROM price_catalog_entries WHERE set_id = ${set.id} AND sheet = 'dish'`;
  const row = { ...rowOf(set.id, { ...entry, sortOrder: Number(last!.next) }), variants: tx.json(entry.variants as never) };
  const [created] = await tx<{ id: number }[]>`INSERT INTO price_catalog_entries ${tx(row as never)} RETURNING id`;
  const after = await readEntry(tx, Number(created!.id));
  await logChange(tx, ctx, { set, action: 'create', before: null, after, reason: '菜品管理新增', opKey: null });
  // 对接上刚建的菜（与「门店原有、后来对接上的菜」一样：价格跟价目表，名称、上下架照旧在菜品管理，先不上架的不会被切换生效上架）；
  // 补分类、编码照落库的写法（同一个键、同一个事务，价格本来就一样）
  await tx`INSERT INTO price_catalog_links (store_id, entry_key, item_id, created_by) VALUES (${currentStoreId()}, ${key}, ${dish.itemId}, ${ctx.actor.id})`;
  await syncLinkedPrices(tx, ctx, { keys: [key], why: `菜品管理新增「${dish.name}」` });
  // 有导好还没切换的草稿：草稿里同时加一项（同名的已经有了就不加），不然草稿切换生效以后这道菜在价目表里就没了
  if (cat.draft) await addToDraft(tx, ctx, cat.draft, after, key);
  return after;
}

async function addToDraft(tx: Tx, ctx: OpContext, set: LockedSet, src: PriceCatalogEntry, key: string) {
  const rows = await tx<{ sheet: PriceCatalogEntry['sheet']; section: string; category: string; name: string }[]>`
    SELECT sheet, section, category, name FROM price_catalog_entries
    WHERE set_id = ${set.id} AND deleted_at IS NULL AND sheet = ${src.sheet} AND section = ${src.section} AND category = ${src.category}`;
  if (rows.some((r) => priceNameKey(r) === key)) return;
  const [entry] = (await assignItemCodes(tx, [{ ...src, itemCode: null }], { storeId: currentStoreId(), staffId: ctx.actor.id, source: 'add', used: await usedItemCodes(tx, set.id) })).entries as [
    PriceCatalogEntry,
  ];
  const [last] = await tx<{ next: number }[]>`SELECT coalesce(max(sort_order), 0) + 1 AS next FROM price_catalog_entries WHERE set_id = ${set.id} AND sheet = 'dish'`;
  const row = { ...rowOf(set.id, { ...entry, sortOrder: Number(last!.next) }), variants: tx.json(entry.variants as never) };
  const [created] = await tx<{ id: number }[]>`INSERT INTO price_catalog_entries ${tx(row as never)} RETURNING id`;
  await logChange(tx, ctx, { set, action: 'create', before: null, after: await readEntry(tx, Number(created!.id)), reason: '菜品管理新增（草稿里同时加）', opKey: null });
}

/** 菜品管理的列表上用：每道对接了生效中价目表的菜记在哪一节、哪个分类（只读、不加锁）；第二家店、没有生效中的价目表的为空 */
export async function dishPriceEntries(db: Db | Tx): Promise<{ sections: DishSection[] | null; byItem: Map<number, DishPriceEntry> }> {
  const byItem = new Map<number, DishPriceEntry>();
  if (!onlyStore()) return { sections: null, byItem };
  const [active] = await db<{ id: number }[]>`SELECT id FROM price_catalog_sets WHERE store_id = ${currentStoreId()} AND status = 'active'`;
  if (!active) return { sections: null, byItem };
  const links = await db<{ entryKey: string; itemId: number }[]>`SELECT entry_key, item_id FROM price_catalog_links WHERE store_id = ${currentStoreId()}`;
  if (links.length) {
    const rows = await db<Record<string, unknown>[]>`
      SELECT ${db.unsafe(ENTRY_COLUMNS)} FROM price_catalog_entries WHERE set_id = ${Number(active.id)} AND deleted_at IS NULL ORDER BY active DESC, id`;
    const byKey = new Map<string, PriceCatalogEntry>();
    for (const e of rows.map(entryOf)) if (!byKey.has(priceNameKey(e))) byKey.set(priceNameKey(e), e);
    for (const l of links) {
      const e = byKey.get(l.entryKey);
      if (e) byItem.set(Number(l.itemId), { section: e.section, category: e.category, active: e.active });
    }
  }
  // 页面上新增餐厅的菜选记进哪一节：只列餐厅那几节（水吧、果吧的菜记进自己那一节，不用选）
  return { sections: [...RESTAURANT_DISH_SECTIONS], byItem };
}
