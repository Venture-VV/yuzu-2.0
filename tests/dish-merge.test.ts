// 菜品理顺第 4d 批（店主 2026-12-13 LS4，docs/DISH_UNIFY.md 第 6 节）：菜品管理的「同名菜」清单与确认合并。
//   · 同一处、同名、同价的几道列成一组（留编号最小的），同名不同价的单列、不合；
//   · 合并：别的菜的加料、套餐里放的（份数加上）、券、次卡、成本卡、平板位置挪到留下的那道，售卖餐段合起来，
//     留下的那道下架着、要合掉的在卖的合完上架；要合掉的按删除处理；
//   · 卖出去的次卡除了退了卡的都加上留下的那道（用完、过期的反结账退回次数后还能用）；
//   · 同一个操作编号再提返回第一次的结果；版本对不上拒绝；留下的那道还是草稿的不能合；第二家店本店价不一样的不合；没有「管理价目」权限的进不来。
// 全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { test } from './steps';
import type { DishesBoard, DishTwinGroup, DishTwinList } from '../src/shared/dishes';
import { mergedTwinPeriods } from '../src/shared/menu-rules';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;
let station = 0;
const id = { keep: 0, gone: 0, addonOwner: 0, combo: 0, beef: 0, beef2: 0 };

const create = async (name: string, price: number, extra: Record<string, unknown> = {}) => {
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes', {
    clientKey: randomUUID(),
    name,
    category: '餐饮',
    slot: 'restaurant:餐饮',
    stationId: station,
    prices: { standard: price },
    ...extra,
  });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  const [row] = await ctx.sql<{ id: number }[]>`SELECT id FROM service_items WHERE name = ${name} AND dish_deleted_at IS NULL ORDER BY id DESC LIMIT 1`;
  return Number(row!.id);
};
/** 先用别的名字建、再改成同名（菜品管理不让建同名的菜；同名菜是以前分节建出来的） */
const twin = async (name: string, price: number) => {
  const other = await create(`${name}（另一道）`, price);
  await ctx.sql`UPDATE service_items SET name = ${name} WHERE id = ${other}`;
  return other;
};
const twins = async () => {
  const r = await api(ctx.app, ctx.owner, 'GET', '/api/dining/dishes/twins');
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as DishTwinList;
};
const groupOf = async (name: string) => (await twins()).groups.find((g) => g.name === name);
const merge = (g: DishTwinGroup, key: string = randomUUID()) =>
  api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes/twins/merge', { clientKey: key, ids: g.ids, revs: [g.keep.rev, ...g.others.map((o) => o.rev)] });
const board = async () => (await api(ctx.app, ctx.owner, 'GET', '/api/dining/dishes')).body as DishesBoard;

beforeAll(async () => {
  ctx = await setup();
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/rules', { enabled: true })).status).toBe(200);
  const st = await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/stations', { name: '合成面档' });
  station = st.body.stations.find((s: { name: string }) => s.name === '合成面档').id as number;

  id.keep = await create('合成炸酱面', 2800);
  id.gone = await twin('合成炸酱面', 2800);
  id.addonOwner = await create('合成拌面', 1800, { addons: [id.gone] });
  id.combo = await create('合成面套餐', 5000, {
    combo: [
      { itemId: id.keep, quantity: 1 },
      { itemId: id.gone, quantity: 1 },
    ],
  });
  id.beef = await create('合成牛肉面', 3800);
  id.beef2 = await twin('合成牛肉面', 4200);
  // 留下的那道午餐卖、下架着；要合掉的那道晚餐卖、在卖
  await ctx.sql`UPDATE service_items SET sale_periods = '{lunch}', active = false WHERE id = ${id.keep}`;
  await ctx.sql`UPDATE service_items SET sale_periods = '{dinner}' WHERE id = ${id.gone}`;
  // 券（还没发出去）、次卡、成本卡、平板位置都挂在要合掉的那道上
  const [owner] = await ctx.sql<{ id: number }[]>`SELECT id FROM staff WHERE username = 'owner'`;
  await ctx.sql`
    INSERT INTO coupon_templates (name, kind, face_value, scope, scope_items, validity, valid_days, created_by)
    VALUES ('合成面食券', 'cash', 500, 'items', ${[id.gone]}::bigint[], 'days', 30, ${owner!.id})`;
  await ctx.sql`INSERT INTO count_card_types (name, item_ids, uses, price, created_by) VALUES ('合成面食次卡', ${[id.gone]}::bigint[], 5, 10000, ${owner!.id})`;
  // 卖出去的次卡（期初录入的）：还在用、用完、过期、退了卡各一张
  const [member] = await ctx.sql<{ id: number }[]>`INSERT INTO members (member_no, name, phone) VALUES ('HCM001', '合成会员', '13900009001') RETURNING id`;
  for (const [no, status, remaining] of [
    ['HCC-active', 'active', 2],
    ['HCC-used-up', 'used_up', 0],
    ['HCC-expired', 'expired', 0],
    ['HCC-refunded', 'refunded', 0],
  ] as const) {
    await ctx.sql`
      INSERT INTO count_cards (card_no, member_id, name, item_ids, total_uses, remaining, price, source, status, business_date, sold_by, sold_at)
      VALUES (${no}, ${member!.id}, '合成面食次卡', ${[id.gone]}::bigint[], 5, ${remaining}, 0, 'opening', ${status}, CURRENT_DATE, ${owner!.id}, now())`;
  }
  const [mat] = await ctx.sql<{ id: number }[]>`
    INSERT INTO materials (code, name, inventory_unit, purchase_unit, purchase_factor_milli) VALUES ('HC01', '合成面条', '克', '箱', 1000000) RETURNING id`;
  const [recipe] = await ctx.sql<{ id: number }[]>`
    INSERT INTO item_recipes (item_id, version, created_by) VALUES (${id.gone}, 1, ${owner!.id}) RETURNING id`;
  await ctx.sql`INSERT INTO item_recipe_lines (recipe_id, material_id, qty_milli) VALUES (${recipe!.id}, ${mat!.id}, 150000)`;
  const tablet = await api(ctx.app, ctx.owner, 'POST', '/api/admin/emenu/dishes/from-item', { itemId: id.gone });
  expect(tablet.status, JSON.stringify(tablet.body)).toBeLessThan(300);
});
afterAll(async () => ctx?.close());

describe('售卖餐段合起来（规则）', () => {
  it('都按餐段卖的合起来；有一道全天的改成全天；有一道没按餐段设的不动', () => {
    expect(mergedTwinPeriods([['lunch'], ['dinner'], ['lunch']])).toEqual(['lunch', 'dinner']);
    expect(mergedTwinPeriods([['lunch'], ['all']])).toEqual(['all']);
    expect(mergedTwinPeriods([['lunch'], null])).toBeUndefined();
    expect(mergedTwinPeriods([['lunch', 'dinner'], ['dinner']])).toBeUndefined();
  });
});

test('「同名菜」清单', async ({ step }) => {
  await step('同名同价的一组（留编号最小的）写明会挪什么；同名不同价的单列', async () => {
    const list = await twins();
    const g = list.groups.find((x) => x.name === '合成炸酱面')!;
    expect(g.ids).toEqual([id.keep, id.gone]);
    expect(g.keep).toMatchObject({ id: id.keep, active: false, salePeriods: ['lunch'] });
    expect(g.blockers).toEqual([]);
    const moves = g.moves.join('\n');
    for (const word of ['加料', '套餐', '券', '次卡', '成本卡', '平板', '上架', '售卖餐段']) expect(moves, word).toContain(word);
    expect(list.groups.some((x) => x.name === '合成牛肉面')).toBe(false);
    expect(list.differentPrice.find((x) => x.name === '合成牛肉面')!.dishes.map((d) => d.id)).toEqual([id.beef, id.beef2]);
  });
  await step('没有「管理价目」权限的看不到、合不了', async () => {
    expect((await api(ctx.app, ctx.clerk, 'GET', '/api/dining/dishes/twins')).status).toBe(403);
    expect((await api(ctx.app, ctx.clerk, 'POST', '/api/dining/dishes/twins/merge', { clientKey: randomUUID(), ids: [id.keep, id.gone], revs: ['1', '1'] })).status).toBe(403);
  });
});

test('确认合并', async ({ step }) => {
  await step('挂在要合掉的那道上的都挪到留下的那道；要合掉的删掉；同一个编号再提返回第一次的结果', async () => {
    const g = (await groupOf('合成炸酱面'))!;
    const key = randomUUID();
    const r = await merge(g, key);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ keptId: id.keep, merged: 1, replayed: false });

    // 加料、套餐
    expect((await ctx.sql`SELECT addon_item_id FROM dish_addons WHERE item_id = ${id.addonOwner}`).map((x) => Number(x.addonItemId))).toEqual([id.keep]);
    expect((await ctx.sql`SELECT item_id, quantity FROM dish_combo_items WHERE combo_item_id = ${id.combo}`).map((x) => [Number(x.itemId), x.quantity])).toEqual([[id.keep, 2]]);
    // 券、次卡
    const [coupon] = await ctx.sql<{ scopeItems: string[] }[]>`SELECT scope_items FROM coupon_templates WHERE name = '合成面食券'`;
    expect(coupon!.scopeItems.map(Number)).toEqual([id.keep]);
    const [card] = await ctx.sql<{ itemIds: string[] }[]>`SELECT item_ids FROM count_card_types WHERE name = '合成面食次卡'`;
    expect(card!.itemIds.map(Number)).toEqual([id.gone, id.keep]);
    // 卖出去的卡：退了卡的不加；用完、过期的也加（反结账把次数退回去以后它又能用，得认得留下的这道）
    const cards = await ctx.sql<{ cardNo: string; itemIds: string[] }[]>`SELECT card_no, item_ids FROM count_cards WHERE card_no LIKE 'HCC-%' ORDER BY card_no`;
    expect(Object.fromEntries(cards.map((c) => [c.cardNo, c.itemIds.map(Number)]))).toEqual({
      'HCC-active': [id.gone, id.keep],
      'HCC-expired': [id.gone, id.keep],
      'HCC-refunded': [id.gone],
      'HCC-used-up': [id.gone, id.keep],
    });
    // 成本卡复制一份，原来那份留着（历史用料还连着它）
    const recipes = await ctx.sql<{ itemId: number; lines: number }[]>`
      SELECT r.item_id, (SELECT count(*)::int FROM item_recipe_lines l WHERE l.recipe_id = r.id) AS lines FROM item_recipes r WHERE r.status = 'active' ORDER BY r.item_id`;
    expect(recipes.map((x) => [Number(x.itemId), x.lines])).toEqual([
      [id.keep, 1],
      [id.gone, 1],
    ]);
    // 平板位置
    expect((await ctx.sql`SELECT item_id FROM emenu_dish_specs WHERE item_id IN ${ctx.sql([id.keep, id.gone])}`).map((x) => Number(x.itemId))).toEqual([id.keep]);
    // 留下的那道：餐段合起来、上架；要合掉的删掉、不再列
    const dishes = (await board()).dishes.filter((d) => d.name === '合成炸酱面');
    expect(dishes.filter((d) => !d.deleted).map((d) => [d.id, d.active, d.salePeriods])).toEqual([[id.keep, true, ['lunch', 'dinner']]]);
    expect(dishes.filter((d) => d.deleted).map((d) => d.id)).toEqual([id.gone]);
    const [gone] = await ctx.sql<{ deleted: boolean; active: boolean }[]>`SELECT dish_deleted_at IS NOT NULL AS deleted, active FROM service_items WHERE id = ${id.gone}`;
    expect(gone).toEqual({ deleted: true, active: false });
    expect(await groupOf('合成炸酱面')).toBeUndefined();

    // 同一个编号再提：返回第一次的结果，不再做一遍
    const again = await merge(g, key);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ keptId: id.keep, merged: 1, replayed: true });
    // 换个编号再提（清单是旧的）：已经合过了，拒绝
    const stale = await merge(g);
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('DISH_CHANGED');
  });
  await step('第二家店设的本店价几道不一样：不能合（合了那家店悄悄变价）；改成一样以后能合', async () => {
    const a = await create('合成凉皮', 1200);
    const b = await twin('合成凉皮', 1200);
    const [store2] = await ctx.sql<{ id: number }[]>`INSERT INTO stores (code, name, entity_id) VALUES ('HCB2', '合成乙店', 1) RETURNING id`;
    const [owner] = await ctx.sql<{ id: number }[]>`SELECT id FROM staff WHERE username = 'owner'`;
    await ctx.sql`INSERT INTO service_item_store_prices (store_id, item_id, tier, price, updated_by) VALUES (${store2!.id}, ${b}, 'standard', 1500, ${owner!.id})`;
    const g = (await groupOf('合成凉皮'))!;
    expect(g.ids).toEqual([a, b]);
    expect(g.blockers.join('')).toContain('合成乙店');
    const r = await merge(g);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('DISH_MERGE_BLOCKED');
    expect((await board()).dishes.filter((d) => d.name === '合成凉皮' && !d.deleted).length).toBe(2);
    // 本店价写成与全公司一样（算下来一样）：能合
    await ctx.sql`UPDATE service_item_store_prices SET price = 1200 WHERE store_id = ${store2!.id} AND item_id = ${b}`;
    const same = (await groupOf('合成凉皮'))!;
    expect(same.blockers).toEqual([]);
    expect((await merge(same)).status).toBe(200);
  });
  await step('留下的那道还是草稿、下架着，要合掉的在卖：不能合，清单上写明', async () => {
    const a = await create('合成酸辣粉', 1600);
    await twin('合成酸辣粉', 1600);
    await ctx.sql`UPDATE service_items SET active = false WHERE id = ${a}`;
    await ctx.sql`
      INSERT INTO settings (key, value) VALUES ('dish_drafts', ${ctx.sql.json({ [String(a)]: ['小类'] })})
      ON CONFLICT (key) DO UPDATE SET value = settings.value || EXCLUDED.value`;
    const g = (await groupOf('合成酸辣粉'))!;
    expect(g.blockers.join('')).toContain('草稿');
    const r = await merge(g);
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe('DISH_MERGE_BLOCKED');
    expect((await board()).dishes.filter((d) => d.name === '合成酸辣粉' && !d.deleted).length).toBe(2);
  });
});
