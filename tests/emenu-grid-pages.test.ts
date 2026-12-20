// 工作台自定义版式（店主 2026-12-16，docs/EMENU_STUDIO_1216.md 第 6 节）在后台排页、平板菜单上：
//   · 排页能选工作台里新建的自定义版式（编号写着几道、每道几张、怎么排）：最多放几道照编号；写法不对的不收；
//   · 迁移 706 的约束认同样的写法；裁切只留这种排法里有的图片位置（每道两张图的才有第 2 张图）；
//   · 后台下拉里列工作台草稿与已发布版面里的自定义版式（没发布的标出来），平板拿到的页照存的编号。
// 拦的缺陷：后台排页存不进自定义版式（约束或校验只认 11 种）、存进去的超了位置数、平板拿到认不出的版式。
// 全部是合成数据。
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import type { EmenuAdmin, EmenuMenu } from '../src/shared/emenu';
import { defaultStudioDoc, type StudioState } from '../src/shared/studio';
import { createStaff } from '../src/server/modules/staff';
import { api, login, mapItems, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;
let pad: string;
let designer: string;
let catId: number;
const card: number[] = [];

const FOUR = 'grid_four_two_row_abc';
const SIDE = 'grid_two_one_side_xyz';

const admin = async () => (await api<EmenuAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/emenu')).body;
const save = async (pages: unknown[]) => {
  const version = (await admin()).categories.find((c) => c.id === catId)!.version;
  return api<EmenuAdmin>(ctx.app, ctx.owner, 'PUT', `/api/admin/emenu/categories/${catId}/pages`, { version, pages });
};
const draft = async (grids: Record<string, { name: string }>) => {
  const s = (await api<StudioState>(ctx.app, designer, 'GET', '/api/studio/emenu')).body;
  const r = await api(ctx.app, designer, 'PUT', '/api/studio/emenu/draft', { rev: s.draft.rev, doc: { ...defaultStudioDoc('emenu'), grids } });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};

beforeAll(async () => {
  ctx = await setup();
  await createStaff(ctx.sql, { username: 'padgrid', displayName: '自定义版式平板', role: 'tablet', password: PASSWORD, mustChangePassword: false });
  await createStaff(ctx.sql, { username: 'designgrid', displayName: '版式设计师', role: 'designer', password: PASSWORD, mustChangePassword: false });
  pad = await login(ctx.app, 'padgrid');
  designer = await login(ctx.app, 'designgrid');
  const names = ['一号菜', '二号菜', '三号菜', '四号菜', '五号菜'];
  const items: number[] = [];
  for (const name of names) {
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/items', { name, category: '午餐', price: 3800 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    items.push(r.body.items.find((i: { name: string }) => i.name === name).id);
  }
  const st = await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/stations', { name: '厨房' });
  const stationId = st.body.stations.find((s: { name: string }) => s.name === '厨房').id;
  await mapItems(
    ctx,
    items.map((id) => ({ id, stationId })),
  );
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/rules', { enabled: true })).status).toBe(200);
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/emenu/rules', { rev: (await admin()).rulesRev, enabled: true })).status).toBe(200);
  for (const [i, name] of names.entries()) {
    const r = await api<EmenuAdmin>(ctx.app, ctx.owner, 'POST', '/api/admin/emenu/dishes', { name, specs: [{ itemId: items[i] }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    card.push(r.body.dishes.find((d) => d.name === name)!.id);
  }
  const cat = await api<EmenuAdmin>(ctx.app, ctx.owner, 'POST', '/api/admin/emenu/categories', { name: '招牌' });
  expect(cat.status, JSON.stringify(cat.body)).toBe(200);
  catId = cat.body.categories.find((c) => c.name === '招牌')!.id;
}, 60_000);

afterAll(async () => {
  await ctx?.close();
});

test('后台排页用自定义版式', async ({ step }) => {
  await step('四道、每道两张图：放四道存得进；裁切只留这种排法里有的', async () => {
    const r = await save([
      {
        layout: FOUR,
        dishIds: card.slice(0, 4),
        crops: { 'a.photo': { x: 40, y: 60, zoom: 1.5 }, 'a.detail': { x: 50, y: 50, zoom: 2 }, 'e.photo': { x: 1, y: 1, zoom: 1 } },
      },
      { layout: SIDE, dishIds: [card[4]], crops: { 'a.photo': { x: 30, y: 30, zoom: 1.2 }, 'a.detail': { x: 50, y: 50, zoom: 2 } } },
    ]);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const pages = r.body.categories.find((c) => c.id === catId)!.pages;
    expect(pages.map((p) => p.layout)).toEqual([FOUR, SIDE]);
    expect(pages[0]!.crops).toEqual({ 'a.photo': { x: 40, y: 60, zoom: 1.5 }, 'a.detail': { x: 50, y: 50, zoom: 2 } });
    // 每道一张图的没有第 2 张图那一块
    expect(pages[1]!.crops).toEqual({ 'a.photo': { x: 30, y: 30, zoom: 1.2 } });
  });

  await step('放五道：照编号说最多放四道；写法不对的版式不收', async () => {
    const many = await save([{ layout: FOUR, dishIds: card }]);
    expect(many.status).toBe(422);
    expect((many.body as unknown as { error: unknown }).error).toMatchObject({ code: 'PAGE_TOO_MANY', message: '第 1 页「自定义 · 4 道 · 每道 2 张图 · 一排」最多放 4 道菜' });
    for (const layout of ['grid_nine_one_row_abc', 'grid_four_two_row', 'grid_four_two_col_abc', 'grid_four_two_row_abcde']) {
      const bad = await save([{ layout, dishIds: [card[0]] }]);
      expect(bad.status, layout).toBe(400);
      expect(JSON.stringify(bad.body), layout).toContain('版面不对');
    }
  });

  await step('迁移 706 的约束：认 11 种与自定义版式的写法，别的不收', async () => {
    const [p] = await ctx.sql<{ id: number }[]>`SELECT id FROM emenu_pages WHERE category_id = ${catId} ORDER BY sort_no LIMIT 1`;
    await ctx.sql`UPDATE emenu_pages SET layout = 'grid_eight_one_rows_q' WHERE id = ${p!.id}`;
    await ctx.sql`UPDATE emenu_pages SET layout = 'trio_row' WHERE id = ${p!.id}`;
    await expect(ctx.sql`UPDATE emenu_pages SET layout = 'grid_nine_one_rows_q' WHERE id = ${p!.id}`).rejects.toMatchObject({ code: '23514' });
    await expect(ctx.sql`UPDATE emenu_pages SET layout = 'grid_four' WHERE id = ${p!.id}`).rejects.toMatchObject({ code: '23514' });
    await ctx.sql`UPDATE emenu_pages SET layout = ${FOUR} WHERE id = ${p!.id}`;
  });

  await step('平板拿到的页照存的编号', async () => {
    const m = (await api<EmenuMenu>(ctx.app, pad, 'GET', '/api/emenu/menu')).body;
    const pages = m.categories.find((c) => c.name === '招牌')!.pages;
    expect(pages.map((p) => p.layout)).toEqual([FOUR, SIDE]);
    expect(pages[0]!.dishes.map((d) => d?.name ?? null)).toEqual(['一号菜', '二号菜', '三号菜', '四号菜']);
  });
});

test('后台下拉里的自定义版式：草稿里的标「没发布」，发布了的草稿删了也还在', async ({ step }) => {
  await step('工作台草稿里新建两种：后台列出来，都没发布', async () => {
    await draft({ [FOUR]: { name: '四菜两图' }, [SIDE]: { name: '左图右字' } });
    expect((await admin()).grids).toEqual([
      { key: FOUR, name: '四菜两图', published: false },
      { key: SIDE, name: '左图右字', published: false },
    ]);
  });

  await step('发布以后：都标已发布；草稿里删掉一种、改名一种，删掉的照发布的名字还在', async () => {
    const s = (await api<StudioState>(ctx.app, designer, 'GET', '/api/studio/emenu')).body;
    const pub = await api(ctx.app, designer, 'POST', '/api/studio/emenu/publish', { clientKey: crypto.randomUUID(), rev: s.draft.rev, note: '自定义版式' });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    expect((await admin()).grids?.every((g) => g.published)).toBe(true);
    await draft({ [FOUR]: { name: '四菜' } });
    expect((await admin()).grids).toEqual([
      { key: FOUR, name: '四菜', published: true },
      { key: SIDE, name: '左图右字', published: true },
    ]);
  });
});
