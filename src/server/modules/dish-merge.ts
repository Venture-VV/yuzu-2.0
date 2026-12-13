// 菜品理顺第 4d 批（店主 2026-12-13 LS4，docs/DISH_UNIFY.md 第 6 节）：菜品管理顶上的「同名菜」清单，店主或店总看过点确认才合。
//
// 同一处（餐厅 / 水吧 / 果吧）、同名（不管空格、大小写）、价格每一档都一样的几道菜算一组：留编号最小的那道，别的按删除处理
// （LS13：不再列，历史账单照旧显示原名原价；删错了能在「已删除的菜」里找回）。挂在要合掉的那几道上的东西挪到留下的那道：
//   · 别的菜的加料、别的套餐里放的菜与换菜选项（已经放了留下这道的，份数加上）；
//   · 券模板（兑换、买一送一、限用这几样）——还没发出去的换成留下的那道；已经发出去的不能改，整组不合，先照提示办；
//   · 次卡（种类与卖出去的卡）：加上留下的那道（原来的照旧留着，客人手里的卡两道都能用）；卖出去的卡除了退了卡的都加，
//     用完、过期的也加——反结账把次数退回去以后它又能用（returnCheckoutCountCards），得认得留下的那道；
//   · 成本卡：留下的那道没有的，复制一份；平板位置：留下的那道没上平板的，用要合掉的那道的位置；
//   · 本店价目表的对接：留下的那道没对接的接过来，别的拿掉——那几项与留下那道对接的那一项同名同价，切换生效时跟着它（不再另建菜）；
//   · 售卖餐段：都按餐段卖的合起来；留下的那道下架了、要合掉的有在卖的，合完上架（还是草稿的不能合）。
// 团队套餐、团队预订、第二家店的价目表对接里有这几道的不合（钱怎么算由那几处定，先在那里换成留下的那道）；
// 第二家店设的本店价（service_item_store_prices）几道不一样的也不合：合了那家店按留下那道的本店价收钱，悄悄变价；
// 小程序扫码点餐的菜单只提示（小程序线的设置不在这里改）。
//
// 加锁（docs/LOCKING.md 第 1 节「菜品管理」）：与别的菜品维护同一个开头——操作编号的咨询锁（dish_ops，类型 merge）→「菜品维护」咨询锁
// → 本店价目表（lockDishCatalog：价目表咨询锁 → 价目表行 → 这几道对接的那几项与同名同价跟着的几项）→ 这一组菜（id 升序 FOR NO KEY UPDATE）
// → 在锁里重新核对一遍（还是同一组、版本对得上、没有不能合的）→ 券模板（id 升序 FOR UPDATE）→ 次卡种类 → 卖出去的次卡
// → 电子菜单的「生成初稿」咨询锁（emenu_draft，只改规格挂的项目）→ 改菜 → 设置（dish_drafts，最后）。
// 别的菜的加料、套餐由「菜品维护」锁串行（改它们的都先取这把锁），不另锁那几道菜。

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DINING_OUTLET_LABELS } from '@shared/dining';
import { MAX_DISH_BATCH, type DishMergeResult, type DishTwinDish, type DishTwinList } from '@shared/dishes';
import { mergedTwinPeriods } from '@shared/menu-rules';
import { priceNameNorm } from '@shared/price-catalog';
import type { Db, Tx } from '../db';
import { guard } from '../auth/guard';
import { writeAudit } from '../lib/audit';
import { ctxOf, type Deps, type OpContext } from '../lib/context';
import { conflict, unprocessable } from '../lib/errors';
import { hashRequest } from '../lib/idempotency';
import { currentStoreId } from '../lib/store-context';
import { parse } from '../lib/validate';
import { assertDraftComplete, loadDishDrafts, writeDishDrafts } from './dish-drafts';
import { isDishState, lockItems, readItems, runDishOp, setDishActiveTx, slotOfState, type ItemState } from './dishes';
import { lockDishCatalog } from './price-catalog';

const MERGE_PERMISSION = 'catalog.manage' as const;
/** 次卡一种最多放 50 样（迁移 054 的约束）、券限用最多 100 样、套餐一样最多 99 份 */
const COUNT_CARD_MAX = 50;
const COUPON_SCOPE_MAX = 100;
const COMBO_QTY_MAX = 99;

const priceSig = (s: ItemState) =>
  [...s.prices]
    .sort((a, b) => a.tier.localeCompare(b.tier))
    .map((p) => `${p.tier}:${p.price}`)
    .join(',');
const whereOf = (s: ItemState) => [DINING_OUTLET_LABELS[slotOfState(s).outlet], slotOfState(s).group].filter(Boolean).join(' · ');
const nameGroupKey = (s: ItemState) => `${slotOfState(s).outlet}|${priceNameNorm(s.name)}`;

async function salePeriodsOf(db: Db, ids: number[]): Promise<Map<number, string[] | null>> {
  if (ids.length === 0) return new Map();
  const rows = await db<{ id: number; salePeriods: string[] | null }[]>`SELECT id, sale_periods FROM service_items WHERE id IN ${db(ids)}`;
  return new Map(rows.map((r) => [Number(r.id), r.salePeriods]));
}

const brief = (s: ItemState, periods: Map<number, string[] | null>): DishTwinDish => ({
  id: s.id,
  name: s.name,
  where: whereOf(s),
  active: s.active,
  salePeriods: (periods.get(s.id) ?? null) as DishTwinDish['salePeriods'],
  rev: s.rev,
});

/** 没删的菜，按「同一处 + 同名」分组（只留两道以上的） */
async function nameGroups(db: Db): Promise<ItemState[][]> {
  const ids = (
    await db<{ id: number }[]>`
    SELECT id FROM service_items WHERE station_id IS NOT NULL AND NOT technician_required AND dish_deleted_at IS NULL ORDER BY id`
  ).map((r) => Number(r.id));
  const items = [...(await readItems(db, ids)).values()].filter(isDishState).sort((a, b) => a.id - b.id);
  const groups = new Map<string, ItemState[]>();
  for (const it of items) groups.set(nameGroupKey(it), [...(groups.get(nameGroupKey(it)) ?? []), it]);
  return [...groups.values()].filter((g) => g.length > 1);
}

interface MergePlan {
  moves: string[];
  todo: string[];
  blockers: string[];
}

/**
 * 合并会挪什么、要人去办什么、有没有不能合的（清单上看的与锁里重新核对的是同一份）。只读
 */
async function planMerge(db: Db, keep: ItemState, others: ItemState[]): Promise<MergePlan> {
  const ids = others.map((o) => o.id);
  const all = [keep.id, ...ids];
  const moves: string[] = [];
  const todo: string[] = [];
  const blockers: string[] = [];
  const names = (rows: { name: string }[]) =>
    rows
      .slice(0, 3)
      .map((r) => `「${r.name}」`)
      .join('') + (rows.length > 3 ? ` 等 ${rows.length} 个` : '');

  // 加料
  const addonOwners = await db<{ itemId: number }[]>`
    SELECT DISTINCT item_id FROM dish_addons WHERE addon_item_id IN ${db(ids)} AND item_id NOT IN ${db(ids)}`;
  if (addonOwners.length) moves.push(`加料：${addonOwners.length} 道菜的加料换成留下的这道`);

  // 套餐（别的套餐里放的、换菜选项）
  const combos = await db<{ comboItemId: number; itemId: number; quantity: number }[]>`
    SELECT combo_item_id, item_id, quantity FROM dish_combo_items WHERE item_id IN ${db(ids)} AND combo_item_id NOT IN ${db(ids)}`;
  const swaps = await db<{ n: number }[]>`
    SELECT count(*)::int AS n FROM dish_combo_swaps WHERE to_item_id IN ${db(ids)} AND combo_item_id NOT IN ${db(ids)}`;
  if (combos.length || Number(swaps[0]!.n)) {
    const [keepIsCombo] = await db<{ n: number }[]>`SELECT count(*)::int AS n FROM dish_combo_items WHERE combo_item_id = ${keep.id}`;
    if (combos.some((c) => Number(c.comboItemId) !== keep.id) && Number(keepIsCombo!.n) > 0) {
      blockers.push(`留下的这道是套餐，别的套餐里不能再放套餐：先在那几个套餐里去掉「${others[0]!.name}」`);
    }
    const together = new Map<number, number>();
    for (const c of combos) together.set(Number(c.comboItemId), (together.get(Number(c.comboItemId)) ?? 0) + Number(c.quantity));
    const keepRows = together.size
      ? await db<{ comboItemId: number; quantity: number }[]>`
          SELECT combo_item_id, quantity FROM dish_combo_items WHERE item_id = ${keep.id} AND combo_item_id IN ${db([...together.keys()])}`
      : [];
    for (const r of keepRows) together.set(Number(r.comboItemId), (together.get(Number(r.comboItemId)) ?? 0) + Number(r.quantity));
    if ([...together.values()].some((q) => q > COMBO_QTY_MAX)) blockers.push(`合起来以后有套餐里这道菜超过 ${COMBO_QTY_MAX} 份：先在套餐里改份数`);
    const outside = new Set(combos.map((c) => Number(c.comboItemId)).filter((c) => c !== keep.id));
    moves.push(`套餐：${outside.size ? `${outside.size} 个套餐里放的` : ''}${outside.size && Number(swaps[0]!.n) ? '、' : ''}${Number(swaps[0]!.n) ? '换菜选项' : ''}换成留下的这道`);
  }

  // 券模板
  const coupons = await db<{ id: number; name: string; issued: boolean; scope: number }[]>`
    SELECT t.id, t.name, EXISTS (SELECT 1 FROM coupons c WHERE c.template_id = t.id) AS issued,
           cardinality(ARRAY(SELECT DISTINCT x FROM unnest(t.scope_items || ${keep.id}::bigint) x WHERE x <> ALL(${ids}::bigint[]))) AS scope
    FROM coupon_templates t
    WHERE t.exchange_item_id IN ${db(ids)} OR t.buy_item_id IN ${db(ids)} OR t.scope_items && ${ids}::bigint[]
    ORDER BY t.id`;
  const issued = coupons.filter((c) => c.issued);
  if (issued.length) blockers.push(`券${names(issued)}已经发出去了、用得上要合掉的那道：客人手里的券改不了，合了就对不上留下的那道。先给要合掉的那道改个名区分，或等这批券用完`);
  else if (coupons.some((c) => Number(c.scope) > COUPON_SCOPE_MAX)) blockers.push(`券的「限用这几样」合起来超过 ${COUPON_SCOPE_MAX} 样：先在券里减几样`);
  else if (coupons.length) moves.push(`券：${coupons.length} 个券模板里换成留下的这道`);

  // 次卡（种类、卖出去的卡）：加上留下的那道
  const cardTypes = await db<{ name: string; n: number }[]>`
    SELECT name, cardinality(item_ids) + cardinality(ticket_type_ids) + (CASE WHEN ${keep.id}::bigint = ANY(item_ids) THEN 0 ELSE 1 END) AS n
    FROM count_card_types WHERE item_ids && ${ids}::bigint[]`;
  const cards = await db<{ n: number }[]>`
    SELECT cardinality(item_ids) + cardinality(ticket_type_ids) + (CASE WHEN ${keep.id}::bigint = ANY(item_ids) THEN 0 ELSE 1 END) AS n
    FROM count_cards WHERE item_ids && ${ids}::bigint[] AND status <> 'refunded'`;
  if ([...cardTypes, ...cards].some((r) => Number(r.n) > COUNT_CARD_MAX)) blockers.push(`次卡里能用的项目加上留下的这道超过 ${COUNT_CARD_MAX} 样：先在次卡里减几样`);
  else if (cardTypes.length || cards.length) {
    moves.push(
      `次卡：${[cardTypes.length ? `${cardTypes.length} 种次卡` : '', cards.length ? `${cards.length} 张卖出去的次卡（用完、过期的也加：反结账退回次数后还能用）` : ''].filter(Boolean).join('、')}加上留下的这道（原来的照旧能用）`,
    );
  }

  // 成本卡（用料）
  const recipes = await db<{ itemId: number }[]>`SELECT item_id FROM item_recipes WHERE item_id IN ${db(all)} AND status = 'active'`;
  const withRecipe = new Set(recipes.map((r) => Number(r.itemId)));
  const recipeFrom = others.find((o) => withRecipe.has(o.id));
  if (!withRecipe.has(keep.id) && recipeFrom) moves.push(`成本卡：留下的这道没有，复制编号 ${recipeFrom.id} 的那份`);

  // 平板位置
  const specs = await db<{ itemId: number }[]>`SELECT item_id FROM emenu_dish_specs WHERE item_id IN ${db(all)}`;
  const onTablet = new Set(specs.map((r) => Number(r.itemId)));
  const tabletFrom = others.find((o) => onTablet.has(o.id));
  if (!onTablet.has(keep.id) && tabletFrom) moves.push(`平板：留下的这道没上平板，用编号 ${tabletFrom.id} 的位置`);

  // 第二家店的本店价：哪一档在哪家店算下来不一样的不合（合了那家店按留下那道的本店价收，悄悄变价）。
  // 改本店价先锁这道菜的那一行（catalog.ts、links.ts），合并时这几道已经锁住，锁里重新核对的这一遍读到的就是合的时候的价
  const overrides = await db<{ storeId: number; itemId: number; tier: string; price: number }[]>`
    SELECT store_id, item_id, tier, price FROM service_item_store_prices WHERE item_id IN ${db(all)} ORDER BY store_id, item_id, tier`;
  if (overrides.length) {
    const effective = (storeId: number, s: ItemState) =>
      s.prices.map((p) => `${p.tier}:${overrides.find((o) => Number(o.storeId) === storeId && Number(o.itemId) === s.id && o.tier === p.tier)?.price ?? p.price}`).join(',');
    const differ = [...new Set(overrides.map((o) => Number(o.storeId)))].filter((storeId) => others.some((o) => effective(storeId, o) !== effective(storeId, keep)));
    if (differ.length) {
      const stores = await db<{ name: string }[]>`SELECT name FROM stores WHERE id IN ${db(differ)} ORDER BY id`;
      blockers.push(`${names(stores)}设的本店价这几道不一样：合了那家店会按留下这道的本店价收钱。先在那家店把本店价改成一样，或给其中一道改个名区分`);
    }
  }

  // 价目表对接：第二家店对接了的不合
  const links = await db<{ storeId: number; itemId: number }[]>`SELECT store_id, item_id FROM price_catalog_links WHERE item_id IN ${db(all)}`;
  if (links.some((l) => Number(l.storeId) !== currentStoreId() && ids.includes(Number(l.itemId)))) {
    blockers.push('别的门店的全品类价目表对接了要合掉的那道：先在那家店的价目表里取消对接');
  }
  const mine = links.filter((l) => Number(l.storeId) === currentStoreId());
  if (mine.some((l) => ids.includes(Number(l.itemId)))) {
    moves.push(mine.some((l) => Number(l.itemId) === keep.id) ? '价目表：要合掉的那几项跟着留下这道对接的那一项' : '价目表：留下的这道接过要合掉的那道的对接');
  }

  // 团队套餐、预订、在店的团队：钱由那几处定，先在那里换
  const packages = await db<{ name: string }[]>`
    SELECT name FROM group_packages p
    WHERE p.included_item_ids && ${ids}::bigint[] OR p.self_pay_item_ids && ${ids}::bigint[]
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(p.lines) l WHERE l->>'kind' = 'item' AND (l->>'refId') = ANY(${ids.map(String)}::text[]))`;
  if (packages.length) blockers.push(`团队套餐${names(packages)}里有要合掉的那道：先在「团队套餐」里换成留下的这道`);
  const idText = ids.map(String);
  const bookings = await db<{ n: number }[]>`
    SELECT count(*)::int AS n FROM group_bookings
    WHERE status IN ('reserved', 'in_progress')
      AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(master_cover_rules -> 'includedItemIds', '[]') || coalesce(master_cover_rules -> 'selfPayItemIds', '[]')) x WHERE x = ANY(${idText}::text[]))`;
  const open = await db<{ n: number }[]>`
    SELECT count(*)::int AS n FROM visit_groups
    WHERE status = 'open' AND master_cover_rules IS NOT NULL
      AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(master_cover_rules -> 'includedItemIds', '[]') || coalesce(master_cover_rules -> 'selfPayItemIds', '[]')) x WHERE x = ANY(${idText}::text[]))`;
  if (Number(bookings[0]!.n) + Number(open[0]!.n) > 0) blockers.push('有团队预订（或在店的团队）的主手牌付款项目里有要合掉的那道：等这几批团队结束再合');

  // 留下的那道下架了、要合掉的有在卖的：合完上架，还是草稿的不能合
  if (!keep.active && others.some((o) => o.active)) {
    try {
      await assertDraftComplete(db, keep.id);
      moves.push('上架：留下的这道下架着，要合掉的有在卖的，合完上架');
    } catch (error) {
      blockers.push(`留下的这道还是草稿、不能上架：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // 售卖餐段
  const periods = await salePeriodsOf(db, all);
  const next = mergedTwinPeriods(all.map((id) => periods.get(id) ?? null));
  if (next !== undefined) moves.push('售卖餐段：几道的餐段合起来');

  // 小程序扫码点餐的菜单（小程序线的设置，只提示）
  const [mp] = await db<{ ids: string[] | null }[]>`SELECT ARRAY(SELECT jsonb_array_elements_text(value -> 'itemIds')) AS ids FROM settings WHERE key = 'mp_food_rules'`;
  const mpIds = new Set(mp?.ids ?? []);
  if (ids.some((id) => mpIds.has(String(id))) && !mpIds.has(String(keep.id))) todo.push('小程序扫码点餐勾了要合掉的那道：合完到「微信小程序 → 扫码点餐」勾上留下的这道');

  return { moves, todo, blockers };
}

/** 「同名菜」清单：同名同价的几组（能不能合、合了挪什么），与同名不同价的几组（建议改名区分） */
export async function dishTwinList(db: Db): Promise<DishTwinList> {
  const out: DishTwinList = { groups: [], differentPrice: [] };
  for (const g of await nameGroups(db)) {
    const byPrice = new Map<string, ItemState[]>();
    for (const it of g) byPrice.set(priceSig(it), [...(byPrice.get(priceSig(it)) ?? []), it]);
    const periods = await salePeriodsOf(
      db,
      g.map((x) => x.id),
    );
    if (byPrice.size > 1) {
      out.differentPrice.push({ name: g[0]!.name, dishes: g.map((x) => ({ id: x.id, name: x.name, where: whereOf(x), prices: x.prices })) });
    }
    for (const same of byPrice.values()) {
      if (same.length < 2) continue;
      const [keep, ...others] = same as [ItemState, ...ItemState[]];
      const plan = await planMerge(db, keep, others);
      out.groups.push({
        ids: same.map((x) => x.id),
        name: keep.name,
        prices: keep.prices,
        keep: brief(keep, periods),
        others: others.map((o) => brief(o, periods)),
        ...plan,
      });
    }
  }
  return out;
}

const MergeInput = z
  .object({
    clientKey: z.uuid('缺少有效的操作编号，请刷新页面后重试'),
    ids: z.array(z.number().int().positive(), '请选要合并的菜').min(2, '至少两道才能合并').max(MAX_DISH_BATCH, `一次最多 ${MAX_DISH_BATCH} 道`),
    revs: z.array(z.string().regex(/^[0-9]{1,20}$/, '版本不对，请刷新后重试'), '缺少版本，请刷新后重试'),
  })
  .refine((v) => v.revs.length === v.ids.length, '版本与菜品对不上，请刷新后重试')
  .refine((v) => new Set(v.ids).size === v.ids.length, '同一道菜选了两次');

const changedSince = (name: string) => conflict('DISH_CHANGED', `「${name}」刚被改过（或已经合并、删除），请刷新「同名菜」清单后再合`);

/** 确认合并一组同名同价的菜（LS4） */
async function mergeDishes(deps: Deps, raw: unknown, ctx: OpContext): Promise<DishMergeResult> {
  const { clientKey: key, ids, revs } = parse(MergeInput, raw);
  const revOf = new Map(ids.map((id, i) => [id, revs[i]!]));
  const sorted = [...ids].sort((a, b) => a - b);
  const requestHash = hashRequest({ ids: sorted, revs: sorted.map((id) => revOf.get(id)) });
  const run = await runDishOp(deps, { key, opType: 'merge', requestHash, staffId: ctx.actor.id }, async (tx) => {
    const cat = await lockDishCatalog(tx, sorted);
    const locked = await lockItems(tx, sorted);
    for (const id of sorted) {
      const cur = locked.get(id);
      if (!cur || !isDishState(cur) || cur.deleted || cur.rev !== revOf.get(id)) throw changedSince(cur?.name ?? `编号 ${id}`);
    }
    const [keep, ...others] = sorted.map((id) => locked.get(id)!) as [ItemState, ...ItemState[]];
    if (others.some((o) => nameGroupKey(o) !== nameGroupKey(keep))) throw unprocessable('DISH_MERGE_MISMATCH', '只能合并同一处、同名的菜');
    if (others.some((o) => priceSig(o) !== priceSig(keep))) throw unprocessable('DISH_MERGE_MISMATCH', '价格不一样的不合并：建议改名区分');
    const plan = await planMerge(tx, keep, others);
    if (plan.blockers.length) throw unprocessable('DISH_MERGE_BLOCKED', `「${keep.name}」先不能合：${plan.blockers.join('；')}`);
    const gone = others.map((o) => o.id);
    await moveReferences(tx, ctx, keep.id, gone);
    await moveCatalogLinks(tx, keep.id, gone);
    // 售卖餐段合起来
    const periods = await salePeriodsOf(tx, sorted);
    const next = mergedTwinPeriods(sorted.map((id) => periods.get(id) ?? null));
    if (next !== undefined) await tx`UPDATE service_items SET sale_periods = ${next}::text[], updated_at = clock_timestamp() WHERE id = ${keep.id}`;
    // 要合掉的按删除处理；名称键拿掉（价目表那几项跟着留下的那道，切换生效不再对回删掉的这几道）
    await tx`
      UPDATE service_items SET active = false, dish_deleted_at = clock_timestamp(), dish_deleted_by = ${ctx.actor.id}, catalog_key = NULL, updated_at = clock_timestamp()
      WHERE id IN ${tx(gone)}`;
    if (!keep.active && others.some((o) => o.active)) await setDishActiveTx(tx, ctx, keep.id, true, { catalog: cat });
    const drafts = await loadDishDrafts(tx);
    const stale = gone.filter((id) => drafts.has(id));
    if (stale.length) await writeDishDrafts(tx, new Map(stale.map((id) => [id, null])), ctx.actor.id);
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'dishes_merged',
      targetType: 'dish',
      targetId: keep.id,
      detail: {
        summary: `合并同名菜「${keep.name}」：留编号 ${keep.id}，合掉 ${gone.join('、')}`.slice(0, 500),
        kept: keep.id,
        merged: gone,
        moves: plan.moves,
      },
      ip: ctx.ip,
    });
    return { itemId: keep.id, result: { keptId: keep.id, merged: gone.length } };
  });
  return { keptId: Number(run.result.keptId), merged: Number(run.result.merged), replayed: run.replayed };
}

/** 挪加料、套餐、券、次卡、成本卡、平板位置（规则见文件开头） */
async function moveReferences(tx: Tx, ctx: OpContext, keepId: number, gone: number[]) {
  // 加料：别的菜加的是要合掉的那道 → 留下的这道（已经加了留下这道的、留下这道自己的，去掉）
  for (const r of await tx<{ itemId: number; addonItemId: number }[]>`
    SELECT item_id, addon_item_id FROM dish_addons WHERE addon_item_id IN ${tx(gone)} AND item_id NOT IN ${tx(gone)} ORDER BY item_id, addon_item_id`) {
    const owner = Number(r.itemId);
    const [has] = await tx`SELECT 1 FROM dish_addons WHERE item_id = ${owner} AND addon_item_id = ${keepId}`;
    if (owner === keepId || has) await tx`DELETE FROM dish_addons WHERE item_id = ${owner} AND addon_item_id = ${r.addonItemId}`;
    else await tx`UPDATE dish_addons SET addon_item_id = ${keepId} WHERE item_id = ${owner} AND addon_item_id = ${r.addonItemId}`;
  }
  // 套餐里放的：换成留下的这道（放了的份数加上），换菜选项跟着；留下这道自己的套餐里放了要合掉的，去掉
  for (const r of await tx<{ comboItemId: number; itemId: number; quantity: number; sortNo: number }[]>`
    SELECT combo_item_id, item_id, quantity, sort_no FROM dish_combo_items WHERE item_id IN ${tx(gone)} AND combo_item_id NOT IN ${tx(gone)} ORDER BY combo_item_id, item_id`) {
    const combo = Number(r.comboItemId);
    const from = Number(r.itemId);
    if (combo !== keepId) {
      const [has] = await tx<{ quantity: number }[]>`SELECT quantity FROM dish_combo_items WHERE combo_item_id = ${combo} AND item_id = ${keepId}`;
      if (has) await tx`UPDATE dish_combo_items SET quantity = quantity + ${r.quantity} WHERE combo_item_id = ${combo} AND item_id = ${keepId}`;
      else await tx`INSERT INTO dish_combo_items (combo_item_id, item_id, quantity, sort_no) VALUES (${combo}, ${keepId}, ${r.quantity}, ${r.sortNo})`;
      await tx`
        INSERT INTO dish_combo_swaps (combo_item_id, item_id, to_item_id, price_diff, sort_no)
        SELECT combo_item_id, ${keepId}, to_item_id, price_diff, sort_no FROM dish_combo_swaps
        WHERE combo_item_id = ${combo} AND item_id = ${from} AND to_item_id <> ${keepId} AND to_item_id <> ALL(${gone}::bigint[])
        ON CONFLICT DO NOTHING`;
    }
    await tx`DELETE FROM dish_combo_swaps WHERE combo_item_id = ${combo} AND item_id = ${from}`;
    await tx`DELETE FROM dish_combo_items WHERE combo_item_id = ${combo} AND item_id = ${from}`;
  }
  // 换菜选项换成要合掉的那道 → 留下的这道（换成自己、已经有的，去掉）
  for (const r of await tx<{ comboItemId: number; itemId: number; toItemId: number }[]>`
    SELECT combo_item_id, item_id, to_item_id FROM dish_combo_swaps WHERE to_item_id IN ${tx(gone)} AND combo_item_id NOT IN ${tx(gone)}
    ORDER BY combo_item_id, item_id, to_item_id`) {
    const [has] = await tx`SELECT 1 FROM dish_combo_swaps WHERE combo_item_id = ${r.comboItemId} AND item_id = ${r.itemId} AND to_item_id = ${keepId}`;
    if (has || Number(r.itemId) === keepId || Number(r.comboItemId) === keepId) {
      await tx`DELETE FROM dish_combo_swaps WHERE combo_item_id = ${r.comboItemId} AND item_id = ${r.itemId} AND to_item_id = ${r.toItemId}`;
    } else {
      await tx`UPDATE dish_combo_swaps SET to_item_id = ${keepId} WHERE combo_item_id = ${r.comboItemId} AND item_id = ${r.itemId} AND to_item_id = ${r.toItemId}`;
    }
  }
  // 券模板（planMerge 核对过都还没发出去）：发券先取模板的 FOR SHARE，锁住以后再核对一遍，核对与锁之间发出去的整笔不合
  const swap = (list: number[]) => [...new Set(list.map((x) => (gone.includes(Number(x)) ? keepId : Number(x))))];
  const templates = await tx<{ id: number; name: string; scopeItems: number[]; exchangeItemId: number | null; buyItemId: number | null }[]>`
    SELECT id, name, scope_items, exchange_item_id, buy_item_id FROM coupon_templates
    WHERE exchange_item_id IN ${tx(gone)} OR buy_item_id IN ${tx(gone)} OR scope_items && ${gone}::bigint[]
    ORDER BY id FOR UPDATE`;
  const issued = templates.length
    ? await tx<{ name: string }[]>`SELECT t.name FROM coupon_templates t WHERE t.id IN ${tx(templates.map((t) => t.id))} AND EXISTS (SELECT 1 FROM coupons c WHERE c.template_id = t.id) ORDER BY t.id`
    : [];
  if (issued.length) throw unprocessable('DISH_MERGE_BLOCKED', `券「${issued.map((t) => t.name).join('、')}」刚发出去了，发出去的券不能改，这一组先不合`);
  for (const t of templates) {
    const pick = (v: number | null) => (v !== null && gone.includes(Number(v)) ? keepId : v);
    await tx`
      UPDATE coupon_templates SET scope_items = ${swap(t.scopeItems)}::bigint[], exchange_item_id = ${pick(t.exchangeItemId)}, buy_item_id = ${pick(t.buyItemId)},
        version = version + 1, updated_at = now()
      WHERE id = ${t.id}`;
  }
  // 次卡：加上留下的这道（原来的留着）
  await tx`SELECT id FROM count_card_types WHERE item_ids && ${gone}::bigint[] AND NOT (${keepId}::bigint = ANY(item_ids)) ORDER BY id FOR UPDATE`;
  await tx`
    UPDATE count_card_types SET item_ids = item_ids || ${keepId}::bigint, version = version + 1
    WHERE item_ids && ${gone}::bigint[] AND NOT (${keepId}::bigint = ANY(item_ids))`;
  // 卖出去的卡：退了卡的不加（不会再用）；用完、过期的也加，反结账退回次数以后照样认得留下的这道
  await tx`SELECT id FROM count_cards WHERE item_ids && ${gone}::bigint[] AND NOT (${keepId}::bigint = ANY(item_ids)) AND status <> 'refunded' ORDER BY id FOR UPDATE`;
  await tx`
    UPDATE count_cards SET item_ids = item_ids || ${keepId}::bigint, version = version + 1
    WHERE item_ids && ${gone}::bigint[] AND NOT (${keepId}::bigint = ANY(item_ids)) AND status <> 'refunded'`;
  // 成本卡：留下的这道没有的，复制编号最小的那份
  const [own] = await tx`SELECT 1 FROM item_recipes WHERE item_id = ${keepId} AND status = 'active'`;
  if (!own) {
    const [src] = await tx<{ id: number; warehouseId: number | null; note: string }[]>`
      SELECT id, warehouse_id, note FROM item_recipes WHERE item_id IN ${tx(gone)} AND status = 'active' ORDER BY item_id LIMIT 1`;
    if (src) {
      const [made] = await tx<{ id: number }[]>`
        INSERT INTO item_recipes (item_id, version, status, warehouse_id, note, created_by)
        SELECT ${keepId}, coalesce(max(version), 0) + 1, 'active', ${src.warehouseId}, ${src.note}, ${ctx.actor.id} FROM item_recipes WHERE item_id = ${keepId}
        RETURNING id`;
      await tx`
        INSERT INTO item_recipe_lines (recipe_id, material_id, qty_milli, loss_bp)
        SELECT ${made!.id}, material_id, qty_milli, loss_bp FROM item_recipe_lines WHERE recipe_id = ${src.id}`;
    }
  }
  // 平板位置：留下的这道没上平板的，用编号最小的那道的规格（电子菜单的「生成初稿」锁里改，与电子菜单后台同一把）
  await tx`SELECT pg_advisory_xact_lock(hashtext('emenu_draft'))`;
  const [onTablet] = await tx`SELECT 1 FROM emenu_dish_specs WHERE item_id = ${keepId}`;
  if (!onTablet) {
    const [spec] = await tx<{ itemId: number }[]>`SELECT item_id FROM emenu_dish_specs WHERE item_id IN ${tx(gone)} ORDER BY item_id LIMIT 1`;
    if (spec) await tx`UPDATE emenu_dish_specs SET item_id = ${keepId} WHERE item_id = ${spec.itemId}`;
  }
}

/** 本店价目表的对接：留下的这道没对接的接过第一个，别的拿掉（那几项与留下那道对接的那一项同名同价，切换生效时跟着它） */
async function moveCatalogLinks(tx: Tx, keepId: number, gone: number[]) {
  const storeId = currentStoreId();
  const rows = await tx<{ entryKey: string; itemId: number }[]>`
    SELECT entry_key, item_id FROM price_catalog_links WHERE store_id = ${storeId} AND item_id IN ${tx([keepId, ...gone])} ORDER BY item_id, entry_key`;
  let keepLinked = rows.some((r) => Number(r.itemId) === keepId);
  for (const r of rows) {
    if (Number(r.itemId) === keepId) continue;
    if (!keepLinked) {
      await tx`UPDATE price_catalog_links SET item_id = ${keepId} WHERE store_id = ${storeId} AND entry_key = ${r.entryKey}`;
      keepLinked = true;
    } else await tx`DELETE FROM price_catalog_links WHERE store_id = ${storeId} AND entry_key = ${r.entryKey}`;
  }
}

export function registerDishMergeRoutes(app: FastifyInstance, deps: Deps) {
  const manage = guard(MERGE_PERMISSION);
  app.get('/api/dining/dishes/twins', { preHandler: manage }, async () => dishTwinList(deps.sql));
  app.post('/api/dining/dishes/twins/merge', { preHandler: manage }, async (req) => mergeDishes(deps, req.body, ctxOf(req)));
}
