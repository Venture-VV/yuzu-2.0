// 电子菜单第 E4 批：平板上菜怎么显示（店主 2026-12-14 确认，docs/EMENU_MENUS.md 第 8 节，MU30），和下单核对同一条规则：
//   · 现在不在 SKU 表的出餐时间：灰显、写几点开卖（规格 state = closed、opensAt）；到点能点；
//   · 选好了桌（?table=）：这张桌的出餐位置不卖的菜不显示；排了菜、这张桌一道都不卖的整页不显示；
//   · 没选桌（欢迎页之前、工作台）的照旧全显示。
// 拦的缺陷：删掉电子菜单自己的早中晚以后，平板上任何时候都显示所有的菜、只能等下单被拒（第 E4 批删旧前补上）。
// 全部是合成数据。
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { DiningZonesAdmin } from '../src/shared/dining';
import type { DishesBoard } from '../src/shared/dishes';
import type { EmenuAdmin, EmenuMenu } from '../src/shared/emenu';
import { convertDishLocationsAtStartup } from '../src/server/modules/dish-sheet';
import { createStaff } from '../src/server/modules/staff';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;
let pad: string;
const item: Record<string, number> = {};
const card: Record<string, number> = {};

const zoneId = async (name: string) => (await api<DiningZonesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/dining/zones')).body.zones.find((z) => z.name === name)!.id;
const admin = async () => (await api<EmenuAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/emenu')).body;
/** 平板看到的菜单：在某个时刻（北京时间），可选带桌 */
const seen = async (at: string, table?: string) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(at));
  const r = await api<EmenuMenu>(ctx.app, pad, 'GET', `/api/emenu/menu${table ? `?table=${encodeURIComponent(table)}` : ''}`);
  vi.useRealTimers();
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
};
const specOf = (m: EmenuMenu, name: string) => m.categories.flatMap((c) => c.pages.flatMap((p) => p.dishes)).find((d) => d?.name === name)?.specs[0];
const LUNCH = '2026-12-15T04:00:00Z'; // 12:00
const MORNING = '2026-12-15T01:00:00Z'; // 09:00

beforeAll(async () => {
  ctx = await setup();
  await createStaff(ctx.sql, { username: 'paddisplay', displayName: '大厅平板', role: 'tablet', password: PASSWORD, mustChangePassword: false });
  pad = await login(ctx.app, 'paddisplay');
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/rules', { enabled: true, tablesEnabled: true })).status).toBe(200);
  const st = await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/stations', { name: '中厨' });
  const stationId = st.body.stations.find((s: { name: string }) => s.name === '中厨').id;
  for (const [name, area] of [
    ['D1', '大厅'],
    ['P1', '露台'],
  ] as const) {
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/tables', { name, area, seats: 4 })).status).toBe(200);
  }
  // SKU 表：白粥只卖早餐；小炒肉中、晚；红烧肉中午、只在大厅
  for (const [name, periods] of [
    ['白粥', ['breakfast']],
    ['小炒肉', ['lunch', 'dinner']],
    ['红烧肉', ['lunch']],
  ] as const) {
    const r = await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes', {
      clientKey: randomUUID(),
      name,
      category: '餐饮',
      slot: 'restaurant:餐饮',
      stationId,
      prices: { standard: 2800 },
      salePeriods: periods,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    item[name] = r.body.dish.id;
  }
  const pork = (await api<DishesBoard>(ctx.app, ctx.owner, 'GET', '/api/dining/dishes')).body.dishes.find((d) => d.name === '红烧肉')!;
  const fields = { name: pork.name, category: pork.category, slot: 'restaurant:餐饮', stationId: pork.stationId, imageId: null, methods: [], addons: [], combo: [] };
  expect((await api(ctx.app, ctx.owner, 'PUT', `/api/dining/dishes/${pork.id}`, { clientKey: randomUUID(), rev: pork.rev, ...fields, zoneIds: [await zoneId('大厅')] })).status).toBe(200);
  // 已换算的门店（SM28「更新版本就换」）：每道菜勾的出餐位置
  const errors: unknown[] = [];
  await convertDishLocationsAtStartup(
    ctx.sql,
    () => {},
    (_m, e) => errors.push(e),
  );
  expect(errors).toEqual([]);
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/emenu/rules', { rev: (await admin()).rulesRev, enabled: true })).status).toBe(200);
  for (const name of ['白粥', '小炒肉', '红烧肉']) {
    const r = await api<EmenuAdmin>(ctx.app, ctx.owner, 'POST', '/api/admin/emenu/dishes', { name, specs: [{ itemId: item[name] }] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    card[name] = r.body.dishes.find((d) => d.name === name)!.id;
  }
  const cat = await api<EmenuAdmin>(ctx.app, ctx.owner, 'POST', '/api/admin/emenu/categories', { name: '全天' });
  const c = cat.body.categories.find((x) => x.name === '全天')!;
  // 第 1 页三道；第 2 页只有红烧肉（露台一道都不卖 → 露台整页不显示）
  const pages = [
    { layout: 'trio_row', dishIds: [card['白粥'], card['小炒肉'], card['红烧肉']] },
    { layout: 'trio_row', dishIds: [card['红烧肉']] },
  ];
  const r = await api(ctx.app, ctx.owner, 'PUT', `/api/admin/emenu/categories/${c.id}/pages`, { version: c.version, pages });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
});
afterEach(() => vi.useRealTimers());
afterAll(async () => ctx?.close());

describe('平板上菜怎么显示（MU30）', () => {
  it('不在出餐时间的灰显、写几点开卖；在的能点', async () => {
    const lunch = await seen(LUNCH);
    expect(specOf(lunch, '小炒肉')).toMatchObject({ state: 'ok' });
    expect(specOf(lunch, '白粥')).toMatchObject({ state: 'closed', opensAt: 6 * 60 });
    expect(specOf(lunch, '小炒肉')).not.toHaveProperty('opensAt');
    const morning = await seen(MORNING);
    expect(specOf(morning, '白粥')).toMatchObject({ state: 'ok' });
    // 早上 9 点：中午 11:00 开卖
    expect(specOf(morning, '小炒肉')).toMatchObject({ state: 'closed', opensAt: 11 * 60 });
  });

  it('选好桌的只显示这张桌的出餐位置卖的；一道都不卖的整页不显示；没选桌的都显示', async () => {
    const all = await seen(LUNCH);
    expect(all.categories[0]!.pages).toHaveLength(2);
    const hall = await seen(LUNCH, 'D1');
    expect(hall.categories[0]!.pages).toHaveLength(2);
    expect(specOf(hall, '红烧肉')).toMatchObject({ state: 'ok' });
    const terrace = await seen(LUNCH, 'P1');
    // 红烧肉只在大厅：露台第 1 页那个位置空着，第 2 页整页不显示
    expect(terrace.categories[0]!.pages).toHaveLength(1);
    expect(terrace.categories[0]!.pages[0]!.dishes.map((d) => d?.name ?? null)).toEqual(['白粥', '小炒肉', null]);
  });
});
