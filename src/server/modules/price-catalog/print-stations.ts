// 菜品「同时出单档口」进导入模板（店主 2026-12-14「顺便要把导入菜品的模版也改了」，docs/PENDING_DECISIONS.md TS10，
// docs/DINING_BUFFET_ROOM.md 第 5.4 节）：全品类价目表的零点菜品表多一列「同时出单档口」。
//   · 导入：写法在 parse.ts 查（@shared/dish-print-stations parsePrintStationsCell），这里对着库查档口在不在、在不在用，有错整份不导；
//   · 切换生效：这份价目表里写了的，写到对接的菜上（同名同价跟着别人的那几项写到同一道菜；一道菜几项写得不一样的用排在前面的）；
//     空着的不改，写「无」的去掉；那一刻档口没了、停用了、是这道菜的主档口的不写，记进审计；
//   · 导出：写这道菜现在的设置（草稿里写了还没切换的照写的），导回来原样。
// 菜全公司一套：只有本店（编号 1）的价目表切换生效时写（与落库同一条，materialize.ts），第二家店不改菜。

import { parsePrintStationsCell, PRINT_STATIONS_HEAD, printStationsCellOf } from '@shared/dish-print-stations';
import { PRICE_SHEET_NAMES, priceNameKey, type PriceCatalogEntry, type PriceImportIssue } from '@shared/price-catalog';
import type { Db, Tx } from '../../db';
import { writeAudit } from '../../lib/audit';
import type { OpContext } from '../../lib/context';
import { currentStoreId, DEFAULT_STORE_ID } from '../../lib/store-context';
import { printStationsOf, writePrintStations } from '../dish-print-stations';
import { dishTwins, NOT_ITEMS } from './materialize';

interface StationRow {
  id: number;
  name: string;
  active: boolean;
}

/** 档口名 → 档口（不分大小写、不管首尾空格，与档口名的唯一索引同一个键） */
async function stationsByName(db: Db | Tx): Promise<Map<string, StationRow>> {
  const rows = await db<StationRow[]>`SELECT id, name, active FROM kitchen_stations ORDER BY id`;
  return new Map(rows.map((s) => [s.name.trim().toLowerCase(), { ...s, id: Number(s.id) }]));
}

/** 导入预览、导入：零点菜品「同时出单档口」写的档口要有、要在用（有错整份不导） */
export async function catalogPrintStationIssues(db: Db | Tx, entries: readonly PriceCatalogEntry[]): Promise<PriceImportIssue[]> {
  const written = entries.filter((e) => e.sheet === 'dish' && e.printStations);
  if (written.length === 0) return [];
  const stations = await stationsByName(db);
  const issues: PriceImportIssue[] = [];
  for (const e of written) {
    const cell = parsePrintStationsCell(e.printStations!);
    if (!cell.ok || cell.cell.kind !== 'set') continue;
    for (const { name } of cell.cell.list) {
      const s = stations.get(name.toLowerCase());
      const message = !s ? `「${e.name}」：没有叫「${name}」的档口（写后台「档口与出品」里的档口名）` : !s.active ? `「${e.name}」：档口「${s.name}」已停用` : null;
      if (message) issues.push({ sheet: PRICE_SHEET_NAMES.dish, row: e.sourceRow, field: PRINT_STATIONS_HEAD, message, level: 'error' });
    }
  }
  return issues;
}

/** 对接表与「同名同价跟着别人」（与落库同一套）：条目 → 对接的菜 */
async function itemOfEntry(db: Db | Tx, entries: readonly PriceCatalogEntry[]): Promise<(e: PriceCatalogEntry) => number | null> {
  const links = new Map(
    (await db<{ entryKey: string; itemId: number }[]>`SELECT entry_key, item_id FROM price_catalog_links WHERE store_id = ${currentStoreId()}`).map((l) => [l.entryKey, Number(l.itemId)]),
  );
  const byKey = new Map<string, { e: PriceCatalogEntry }>();
  for (const e of entries) {
    if (NOT_ITEMS.has(e.kind)) continue;
    const k = priceNameKey(e);
    const had = byKey.get(k);
    if (!had || (!had.e.active && e.active)) byKey.set(k, { e });
  }
  const { leadOf } = dishTwins(byKey, links);
  return (e) => {
    const k = priceNameKey(e);
    return links.get(k) ?? links.get(leadOf.get(k) ?? '') ?? null;
  };
}

/**
 * 切换生效（调用方事务里：价目表那几行已锁、syncLinkedPrices 已落库并按 id 升序锁住对接的菜）：这份价目表零点菜品写了
 * 「同时出单档口」的，写到对接的菜上，每道改了的记一条菜品操作记录，整份记一条价目表审计。返回改了几道
 */
export async function applyCatalogPrintStations(tx: Tx, ctx: OpContext, set: { id: number; entries: readonly PriceCatalogEntry[] }, why: string): Promise<number> {
  const { entries } = set;
  if (currentStoreId() !== DEFAULT_STORE_ID) return 0;
  const written = entries.filter((e) => e.sheet === 'dish' && e.active && e.printStations).sort((a, b) => a.sortOrder - b.sortOrder);
  if (written.length === 0) return 0;
  const itemOf = await itemOfEntry(tx, entries);
  // 一道菜几项都写了的：用排在前面的那一项
  const want = new Map<number, PriceCatalogEntry>();
  for (const e of written) {
    const id = itemOf(e);
    if (id !== null && !want.has(id)) want.set(id, e);
  }
  if (want.size === 0) return 0;
  const ids = [...want.keys()].sort((a, b) => a - b);
  // 已经锁过（syncLinkedPrices）；同一个顺序再锁一次是空操作，留着防以后调用方变了
  const dishes = await tx<{ id: number; name: string; stationId: number | null }[]>`
    SELECT id, name, station_id FROM service_items WHERE id IN ${tx(ids)} ORDER BY id FOR NO KEY UPDATE`;
  const stations = await stationsByName(tx);
  const changed: { itemId: number; name: string; before: string; after: string }[] = [];
  const skipped: string[] = [];
  for (const d of dishes) {
    const e = want.get(Number(d.id))!;
    const cell = parsePrintStationsCell(e.printStations!);
    if (!cell.ok || cell.cell.kind === 'keep' || d.stationId === null) continue;
    const next: { stationId: number; task: string }[] = [];
    if (cell.cell.kind === 'set') {
      for (const x of cell.cell.list) {
        const s = stations.get(x.name.toLowerCase());
        if (!s || !s.active) skipped.push(`「${d.name}」的「${x.name}」（档口${s ? '已停用' : '没有了'}）`);
        else if (s.id === Number(d.stationId)) skipped.push(`「${d.name}」的「${x.name}」（是这道菜的主档口）`);
        else next.push({ stationId: s.id, task: x.task });
      }
    }
    const changes = await writePrintStations(tx, Number(d.id), next, Number(d.stationId), ctx.actor.id);
    for (const c of changes) {
      changed.push({ itemId: Number(d.id), name: d.name, before: c.before, after: c.after });
      await writeAudit(tx, {
        staffId: ctx.actor.id,
        action: 'dish_saved',
        targetType: 'item',
        targetId: Number(d.id),
        detail: { name: d.name, changes: [c], summary: `${why}：「${d.name}」${c.label} ${c.before} → ${c.after}`.slice(0, 500) },
        ip: ctx.ip,
      });
    }
  }
  if (changed.length || skipped.length) {
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'price_catalog',
      targetType: 'price_catalog_set',
      targetId: String(set.id),
      detail: {
        action: 'print_stations',
        label: `${why}：${changed.length} 道菜按表改了同时出单档口${skipped.length ? `；没写上的：${skipped.join('、')}` : ''}`.slice(0, 500),
        changed,
        skipped,
      },
      ip: ctx.ip,
    });
  }
  return changed.length;
}

/** 导出：零点菜品「同时出单档口」写这道菜现在的设置；草稿里写了、还没切换生效的照写的（导回来原样） */
export async function withDishPrintStations(db: Db, entries: PriceCatalogEntry[], draft: boolean): Promise<PriceCatalogEntry[]> {
  const dishes = entries.filter((e) => e.sheet === 'dish');
  if (dishes.length === 0) return entries;
  const itemOf = await itemOfEntry(db, entries);
  const ids = dishes.map(itemOf).filter((id): id is number => id !== null);
  const current = await printStationsOf(db, ids);
  return entries.map((e) => {
    if (e.sheet !== 'dish' || (draft && e.printStations)) return e;
    const id = itemOf(e);
    return id === null ? e : { ...e, printStations: printStationsCellOf(current.get(id) ?? []) };
  });
}
