// 菜品理顺第 1 批「列表干净」：要清理的菜（店主 2026-12-13，docs/DISH_UNIFY.md 第 3 节，docs/PENDING_DECISIONS.md LS6、LS12、LS13）。
// 「包括之前我所有菜品信息都删除了，这里就不应该还有这些菜品显示」——菜品管理顶上列一张清理单，店主、店总勾选后成批删除：
//   · 菜：下架了、还没删的菜（多半是 12-09 按品牌部的表覆盖时下架的旧菜、试用时录的）。对接了价目表的连价目表那一项一起删
//     （对接关系拿掉，生效中的与草稿里同名的那一项都标删除），不然下次切换生效又把它建回来；
//   · 价目表条目：生效中的价目表「零点菜品」里停用了、还没删的那几项（演示服上名字叫「1」的那几条也在里面），
//     对接的菜已经删了或没有对接的；对接的菜还在卖的不列（删了条目菜就没人管价了）。
//   每一行带最近卖出的营业日与 30 天内卖了几份，页面有「全选 30 天没卖过的」。删了照 LS6：各处列表不再列，
//   以前的账单、报表照旧显示当时的名称与价格；菜在菜品管理底下「已删除的菜」里能恢复（恢复后是下架的，价目表那一项不回来）。
//
// 权限：「管理充值套餐与消费项目」（catalog.manage，店主、店总；与价目表同一个）。
// 加锁（docs/LOCKING.md「菜品管理」）：操作编号的咨询锁（dish_ops，类型 cleanup）→「菜品维护」咨询锁 → 这家门店价目表的咨询锁
//   → 这家门店全部价目表行（id 升序 FOR UPDATE）→ 要删的价目表条目（id 升序 FOR UPDATE）→ 对接关系 → 这几道菜（id 升序 FOR NO KEY UPDATE）。
//   与价目表的切换、对接、改条目同一个方向（价目表 → 收银项目）；价目表那几条路径不取「菜品维护」锁，不会反过来等。
// 多门店：菜全公司一份，只有本店（编号 1）的价目表建菜、上下架；第二家店的清理单只删那家店价目表的条目与对接，
//   本店价目表还对接着的菜在第二家店删不掉（PRICE_LINKED，与菜品管理的删除同一条规矩）。

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DINING_OUTLET_LABELS } from '@shared/dining';
import { MAX_DISH_BATCH, type DishCleanupList, type DishCleanupResult, type DishCleanupRow } from '@shared/dishes';
import { dishTwinKey, priceNameKey, type PriceCatalogEntry } from '@shared/price-catalog';
import type { Db, Tx } from '../db';
import { guard } from '../auth/guard';
import { writeAudit } from '../lib/audit';
import { ctxOf, type Deps, type OpContext } from '../lib/context';
import { conflict, notFound, unprocessable } from '../lib/errors';
import { hashRequest } from '../lib/idempotency';
import { currentStoreId } from '../lib/store-context';
import { parse } from '../lib/validate';
import { isDishState, lockItems, readItems, runDishOp, slotOfState } from './dishes';
import { businessDate } from './frontdesk';
import { assertNotPriceLinked, ENTRY_COLUMNS, entryOf, lockSets, logChange, type LockedSet } from './price-catalog';

const CLEANUP_PERMISSION = 'catalog.manage';
/** 「30 天没卖过」按营业日往前数 */
const QUIET_DAYS = 30;

interface Sold {
  lastSold: string | null;
  sold30: number;
}

/** 这几个收银项目最近卖出的营业日、近 30 天卖了几份（作废的不算） */
async function soldOf(db: Db | Tx, ids: number[], today: string): Promise<Map<number, Sold>> {
  if (ids.length === 0) return new Map();
  const rows = await db<{ itemId: number; lastSold: string | null; sold30: number }[]>`
    SELECT l.item_id, max(l.business_date)::text AS last_sold,
           coalesce(sum(l.quantity) FILTER (WHERE l.business_date > ${today}::date - ${QUIET_DAYS}::int), 0)::int AS sold30
    FROM bill_lines l JOIN bills b ON b.id = l.bill_id AND b.store_id = ${currentStoreId()}
    WHERE l.item_id IN ${db(ids)} AND l.status = 'active' GROUP BY l.item_id`;
  return new Map(rows.map((r) => [Number(r.itemId), { lastSold: r.lastSold, sold30: Number(r.sold30) }]));
}

interface SetIds {
  active: number | null;
  draft: number | null;
}

async function setIdsOf(db: Db | Tx): Promise<SetIds> {
  const rows = await db<{ id: number; status: string }[]>`
    SELECT id, status FROM price_catalog_sets WHERE store_id = ${currentStoreId()} AND status IN ('active', 'draft')`;
  return { active: Number(rows.find((r) => r.status === 'active')?.id ?? 0) || null, draft: Number(rows.find((r) => r.status === 'draft')?.id ?? 0) || null };
}

interface EntryRow {
  entry: PriceCatalogEntry;
  setId: number;
  key: string;
}

/** 这几份价目表里没删的零点菜品条目 */
async function dishEntries(db: Db | Tx, setIds: number[], opts: { lock?: boolean } = {}): Promise<EntryRow[]> {
  if (setIds.length === 0) return [];
  const rows = await db<Record<string, unknown>[]>`
    SELECT ${db.unsafe(ENTRY_COLUMNS)}, set_id FROM price_catalog_entries
    WHERE set_id IN ${db(setIds)} AND sheet = 'dish' AND deleted_at IS NULL ORDER BY id ${opts.lock ? db`FOR UPDATE` : db``}`;
  return rows.map((r) => {
    const entry = entryOf(r);
    return { entry, setId: Number(r.setId), key: priceNameKey(entry) };
  });
}

/** 对接关系：价目表的名称键 → 收银项目 */
async function linksOf(db: Db | Tx): Promise<Map<string, number>> {
  const rows = await db<{ entryKey: string; itemId: number }[]>`SELECT entry_key, item_id FROM price_catalog_links WHERE store_id = ${currentStoreId()}`;
  return new Map(rows.map((r) => [r.entryKey, Number(r.itemId)]));
}

/**
 * 同名同价跟着对接那一项的几项（菜品理顺第 4d 批 LS4，与价目表落库的 dishTwins 同一条）：`价目表编号|名称键` → 对接菜的那一项的名称键。
 * 同一份价目表里、自己没对接别的菜的才算；它们与对接的那一项是同一道菜，清理单上不另列、删菜时一起删
 */
function twinLeads(rows: EntryRow[], links: ReadonlyMap<string, number>): Map<string, string> {
  const lead = new Map<string, string>();
  for (const r of rows) {
    const t = dishTwinKey(r.entry);
    if (t && links.has(r.key)) lead.set(`${r.setId}|${t}`, r.key);
  }
  const out = new Map<string, string>();
  for (const r of rows) {
    const t = dishTwinKey(r.entry);
    const l = t && !links.has(r.key) ? lead.get(`${r.setId}|${t}`) : undefined;
    if (l) out.set(`${r.setId}|${r.key}`, l);
  }
  return out;
}

const entryWhere = (e: PriceCatalogEntry) => ['价目表', e.section, e.category].filter(Boolean).join(' · ');

/** 清理单：下架了、没删的菜，加上生效中的价目表里停用了、没删、对接的菜不在卖的零点菜品条目 */
export async function dishCleanupList(deps: Deps): Promise<DishCleanupList> {
  const db = deps.sql;
  const today = await businessDate(db, deps, new Date());
  const sets = await setIdsOf(db);
  const entries = sets.active ? await dishEntries(db, [sets.active]) : [];
  const links = await linksOf(db);
  const keyOfItem = new Map([...links].map(([key, itemId]) => [itemId, key]));
  const entryByKey = new Map(entries.map((r) => [r.key, r]));

  const off = await db<{ id: number }[]>`
    SELECT id FROM service_items WHERE station_id IS NOT NULL AND NOT technician_required AND NOT active AND dish_deleted_at IS NULL ORDER BY id`;
  const offIds = off.map((r) => Number(r.id));
  const linkedIds = [...new Set(entries.flatMap((r) => (links.has(r.key) ? [links.get(r.key)!] : [])))];
  const items = await readItems(db, [...new Set([...offIds, ...linkedIds])]);
  const sold = await soldOf(db, [...items.keys()], today);

  const rows: DishCleanupRow[] = [];
  const covered = new Set<string>();
  for (const id of offIds) {
    const it = items.get(id);
    if (!it || !isDishState(it)) continue;
    const key = keyOfItem.get(id);
    const entry = key ? entryByKey.get(key) : undefined;
    if (key) covered.add(key);
    const slot = slotOfState(it);
    rows.push({
      kind: 'dish',
      id,
      name: it.name,
      where: [DINING_OUTLET_LABELS[slot.outlet], slot.group].filter(Boolean).join(' · '),
      why: ['下架了', ...(entry ? [entry.entry.active ? '价目表里还在用（一起删）' : '价目表里已停用（一起删）'] : [])],
      lastSold: sold.get(id)?.lastSold ?? null,
      sold30: sold.get(id)?.sold30 ?? 0,
      rev: it.rev,
    });
  }
  const twins = twinLeads(entries, links);
  for (const r of entries) {
    // 跟着对接那一项的（LS4）按那一项算：那道菜列了的不另列，对接的菜还在卖的也不列
    const linkKey = twins.get(`${r.setId}|${r.key}`) ?? r.key;
    if (r.entry.active || covered.has(linkKey)) continue;
    const itemId = links.get(linkKey);
    const it = itemId ? items.get(itemId) : undefined;
    // 对接的菜还在卖（或是别的、没删的收银项目）：不列，删了条目就没人管它的价了
    if (it && !it.deleted) continue;
    rows.push({
      kind: 'entry',
      id: r.entry.id!,
      name: r.entry.name,
      where: entryWhere(r.entry),
      why: ['价目表里已停用', it ? '对接的菜已经删了' : '没有对接的菜'],
      lastSold: itemId ? (sold.get(itemId)?.lastSold ?? null) : null,
      sold30: itemId ? (sold.get(itemId)?.sold30 ?? 0) : 0,
      version: r.entry.version,
    });
  }
  return { businessDate: today, quietDays: QUIET_DAYS, rows };
}

const clientKey = z.uuid('缺少有效的操作编号，请刷新页面后重试');
const rev = z.string('缺少版本，请刷新后重试').regex(/^[0-9]{1,20}$/, '版本不对，请刷新后重试');
const CleanupInput = z
  .object({
    clientKey,
    dishes: z.array(z.object({ id: z.number().int().positive(), rev }), '请选要删的菜').max(MAX_DISH_BATCH, `一次最多 ${MAX_DISH_BATCH} 道`),
    entries: z.array(z.object({ id: z.number().int().positive(), version: z.number().int().nonnegative() }), '请选要删的条目').max(MAX_DISH_BATCH, `一次最多 ${MAX_DISH_BATCH} 项`),
  })
  .refine((v) => v.dishes.length + v.entries.length > 0, '请先勾选要删的菜')
  .refine((v) => new Set(v.dishes.map((d) => d.id)).size === v.dishes.length && new Set(v.entries.map((e) => e.id)).size === v.entries.length, '同一项选了两次');

const changedSince = (name: string) => conflict('VERSION_CONFLICT', `「${name}」刚被别人改过（上架了、改了价或已经删了），请刷新后再选`);

/**
 * 成批删除：一次全做或全不做。菜照「删除」的老办法（下架并标删除）；价目表条目标删除（一定停用），生效中与草稿里同名键的一起标，
 * 对接关系拿掉；每删一项价目表条目记一条改价留痕（delete）
 */
export async function cleanupDishes(deps: Deps, raw: unknown, ctx: OpContext): Promise<DishCleanupResult> {
  const input = parse(CleanupInput, raw);
  const dishes = [...input.dishes].sort((a, b) => a.id - b.id);
  const picked = [...input.entries].sort((a, b) => a.id - b.id);
  const requestHash = hashRequest({ dishes, entries: picked });
  const run = await runDishOp(deps, { key: input.clientKey, opType: 'cleanup', requestHash, staffId: ctx.actor.id }, async (tx) => {
    // 价目表 → 条目 → 对接 → 菜（与切换生效、对接、改条目同一个方向）
    const sets = (await lockSets(tx)).filter((s) => s.status !== 'retired');
    const setOf = new Map<number, LockedSet>(sets.map((s) => [s.id, s]));
    const activeSet = sets.find((s) => s.status === 'active') ?? null;
    const all = await dishEntries(
      tx,
      sets.map((s) => s.id),
      { lock: true },
    );
    const links = await linksOf(tx);
    const keyOfItem = new Map([...links].map(([key, itemId]) => [itemId, key]));

    // 勾的价目表条目：只能是生效中的价目表里停用了的零点菜品，版本对得上
    const byId = new Map(all.map((r) => [r.entry.id!, r]));
    const keys = new Set<string>();
    for (const p of picked) {
      const r = byId.get(p.id);
      if (!r || r.setId !== activeSet?.id) throw notFound('要删的价目表条目不在生效中的价目表里（可能已经删了），请刷新后再选');
      if (r.entry.version !== p.version) throw changedSince(r.entry.name);
      if (r.entry.active) throw unprocessable('CLEANUP_ENTRY_ACTIVE', `价目表里的「${r.entry.name}」刚被启用了，不能删，请刷新后再选`);
      keys.add(r.key);
    }

    // 勾的菜：锁住以后核对——还是菜、没删、还是下架的、版本对得上
    const locked = await lockItems(
      tx,
      dishes.map((d) => d.id),
    );
    for (const d of dishes) {
      const cur = locked.get(d.id);
      if (!cur || !isDishState(cur)) throw notFound('要删的菜不存在（或不是菜品），请刷新后再选');
      if (cur.deleted || cur.active || cur.rev !== d.rev) throw changedSince(cur.name);
      const key = keyOfItem.get(d.id);
      if (key) keys.add(key);
    }
    // 只勾了条目、对接的菜还在卖的：不删（清理单不会列出这种，晚到的旧请求在这里挡下）
    for (const p of picked) {
      const itemId = links.get(byId.get(p.id)!.key);
      if (itemId === undefined || dishes.some((d) => d.id === itemId)) continue;
      const [it] = (await readItems(tx, [itemId])).values();
      if (it && !it.deleted) throw unprocessable('CLEANUP_DISH_LIVE', `价目表里的「${byId.get(p.id)!.entry.name}」对接的菜还没删，先在清理单里删那道菜`);
    }

    // 对接关系拿掉；生效中与草稿里同名键的条目都标删除（不然切换生效又把菜建回来）
    const keyList = [...keys];
    if (keyList.length) await tx`DELETE FROM price_catalog_links WHERE store_id = ${currentStoreId()} AND entry_key IN ${tx(keyList)}`;
    // 菜全公司一份、只跟本店（编号 1）的价目表走：在第二家店删、本店价目表还对接着的不删（不然本店下次切换生效又把它上架、去掉删除标记）。
    // 在本店删的，上面已经拿掉了本店的对接
    await assertNotPriceLinked(
      tx,
      dishes.map((d) => d.id),
      { what: '删除' },
    );
    // 跟着这几项的同名同价项（LS4）一起删，不然切换生效又按它们把菜建回来
    const twins = twinLeads(all, links);
    const doomed = all.filter((r) => keys.has(r.key) || keys.has(twins.get(`${r.setId}|${r.key}`) ?? ''));
    for (const r of doomed) {
      await tx`
        UPDATE price_catalog_entries SET active = false, deleted_at = clock_timestamp(), deleted_by = ${ctx.actor.id}, version = version + 1, updated_at = now()
        WHERE id = ${r.entry.id!}`;
      await logChange(tx, ctx, {
        set: setOf.get(r.setId)!,
        action: 'delete',
        before: r.entry,
        after: { ...r.entry, active: false, version: (r.entry.version ?? 0) + 1 },
        reason: '菜品管理「要清理的菜」里删除',
        opKey: null,
      });
    }
    if (dishes.length) {
      await tx`
        UPDATE service_items SET active = false, dish_deleted_at = clock_timestamp(), dish_deleted_by = ${ctx.actor.id}, updated_at = clock_timestamp()
        WHERE id IN ${tx(dishes.map((d) => d.id))}`;
    }
    const names = [...dishes.map((d) => locked.get(d.id)!.name), ...picked.map((p) => byId.get(p.id)!.entry.name)];
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'dishes_cleanup',
      targetType: 'dishes',
      detail: {
        dishes: dishes.length,
        entries: doomed.length,
        summary: `清理单删除 ${dishes.length} 道菜、价目表 ${doomed.length} 项：${names.join('、')}`.slice(0, 500),
      },
      ip: ctx.ip,
    });
    return { itemId: null, result: { dishes: dishes.length, entries: doomed.length } };
  });
  return { dishes: Number(run.result.dishes), entries: Number(run.result.entries), replayed: run.replayed };
}

export function registerDishCleanupRoutes(app: FastifyInstance, deps: Deps) {
  const manage = guard(CLEANUP_PERMISSION);
  app.get('/api/dining/dishes/cleanup', { preHandler: manage }, async () => dishCleanupList(deps));
  app.post('/api/dining/dishes/cleanup', { preHandler: manage }, async (req) => cleanupDishes(deps, req.body, ctxOf(req)));
}
