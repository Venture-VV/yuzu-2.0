// 菜品理顺第 4c 批（店主 2026-12-13 LS1，docs/DISH_UNIFY.md 第 6 节）：菜成批只从全品类价目表导入。
// 菜品管理的导入接口去掉了；商品库导入里菜那几行只改类目与备注，改了名称、价格、状态的写明「在菜品管理改，没用上」。全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ProductImportPreview, ProductLibrary } from '../src/shared/product-library';
import { loadItems } from '../src/server/modules/catalog';
import { editableOf } from '../src/server/modules/product-library/import';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;
let dishId = 0;
beforeAll(async () => {
  ctx = await setup();
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/rules', { enabled: true })).status).toBe(200);
  const st = await api(ctx.app, ctx.owner, 'POST', '/api/admin/dining/stations', { name: '热菜' });
  expect(st.status, JSON.stringify(st.body)).toBe(200);
  const stationId = st.body.stations.find((s: { name: string }) => s.name === '热菜').id as number;
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes', {
    clientKey: randomUUID(),
    name: '葱油拌面',
    category: '餐饮',
    slot: 'restaurant:餐饮',
    stationId,
    prices: { standard: 2200 },
  });
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
  dishId = Number((await loadItems(ctx.sql, true, true)).find((i) => i.name === '葱油拌面')!.id);
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/product-library/sync')).status).toBe(200);
});
afterAll(async () => ctx.close());

const BASE = '/api/admin/product-library';
const csvOf = (head: readonly string[], rows: string[][]) => [head, ...rows].map((r) => r.join(',')).join('\r\n');

describe('菜品管理不再有导入（菜品理顺第 4c 批）', () => {
  it('模板、预览、导入三个接口都没有了', async () => {
    expect((await api(ctx.app, ctx.owner, 'GET', '/api/dining/dishes/import/template')).status).toBe(404);
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes/import/preview', { fileName: 'a.csv', csv: '名称\r\n面' })).status).toBe(404);
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/dining/dishes/import', { fileName: 'a.csv', csv: '名称\r\n面' })).status).toBe(404);
    // 导出照旧
    expect((await api(ctx.app, ctx.owner, 'GET', '/api/dining/dishes/export.xlsx')).status).toBe(200);
  });
});

describe('商品库导入里的菜只改类目与备注（菜品理顺第 4c 批 LS1）', () => {
  it('「导入能改」写明在菜品管理改；名称、价格、状态改了不用、写在那一行上，备注照改', async () => {
    const lib = (await api(ctx.app, ctx.owner, 'GET', BASE)).body as ProductLibrary;
    const noodle = lib.products.find((p) => p.name === '葱油拌面')!;
    expect(noodle).toBeTruthy();

    const head = ['登记号', 'SKU编码', '类目编码', '名称', '标准价', '专业价', '资深价', '状态', '备注'];
    const csv = csvOf(head, [[String(noodle.id), '', '', '葱油面', '26', '', '', '停用', '招牌']]);
    const res = await api(ctx.app, ctx.owner, 'POST', `${BASE}/import/preview`, { fileName: 'a.csv', csv });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const p = res.body as ProductImportPreview;
    expect(p.issues).toEqual([]);
    const change = p.changes.find((c) => c.row === 2)!;
    expect(change).toMatchObject({ action: 'update', fields: ['备注 → 招牌'], notes: ['「葱油拌面」是菜：名称、价格、状态在「餐饮 → 菜品管理」改，这几格没用上'] });

    const done = await api(ctx.app, ctx.owner, 'POST', `${BASE}/import`, { fileName: 'a.csv', csv, planHash: p.planHash });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const after = (await loadItems(ctx.sql, true, true)).find((i) => Number(i.id) === dishId)!;
    expect(after).toMatchObject({ name: '葱油拌面', active: true });
    expect(after.prices.find((x) => x.tier === 'standard')!.price).toBe(2200);

    const sku = { sourceKind: 'service_item' as const, sourceKey: String(dishId), gone: false };
    const item = { catalogLinked: true, catalogManaged: true, deleted: false, dish: true };
    expect(editableOf(sku, item, false)).toBe('dish');
    expect(editableOf(sku, { ...item, dish: false }, false)).toBe('no_name_price');
  });
});
