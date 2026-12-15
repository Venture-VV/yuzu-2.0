// 菜品「同时出单档口」进导入模板（店主 2026-12-14「顺便要把导入菜品的模版也改了」，docs/PENDING_DECISIONS.md TS10，
// docs/DINING_BUFFET_ROOM.md 第 5.4 节）：全品类价目表的零点菜品表多一列「同时出单档口」。
//   · 模板有这一列；预览查写法（最多 3 个、括号配对、做什么最多 10 个字）与档口（有没有、在不在用），有错整份不导；
//   · 切换生效写到对接的菜上：空着不改、写「无」去掉、写到主档口的不写（记审计）；每道改了的记菜品操作记录；
//   · 导出写这道菜现在的设置；从别的一份带过来的条目不再写一遍（不盖掉菜品管理后来的改动）。全部是合成数据。
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import type { DishesBoard } from '../src/shared/dishes';
import type { PriceCatalogOverview, PriceCatalogSet, PriceImportPreview } from '../src/shared/price-catalog';
import { readXlsx } from '../src/server/lib/xlsx-read';
import { priceSheet, priceWorkbook, type Row } from './price-workbook';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;
const station: Record<string, number> = {};

const HEAD: Row = ['序号', '菜品分类', '菜品名称', '售价', '单位', '同时出单档口'];
const book = (rows: Row[], water: Row[] = []) =>
  priceWorkbook({ 零点菜品价格: priceSheet('零点菜品价格', [['午餐自助零点菜品'], HEAD, ...rows, ...(water.length ? [['水吧饮品'], HEAD, ...water] : [])]) });

const preview = async (xlsxBase64: string) => {
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/import/preview', { fileName: 'dish.xlsx', xlsxBase64, sheet: 'dish' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as PriceImportPreview & { digest: string };
};
const importDishes = async (xlsxBase64: string) => {
  const p = await preview(xlsxBase64);
  return api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/import', {
    fileName: 'dish.xlsx',
    xlsxBase64,
    sheet: 'dish',
    previewDigest: p.digest,
    title: '合成零点',
    opKey: randomUUID(),
  });
};
const importAndActivate = async (xlsxBase64: string) => {
  const imp = await importDishes(xlsxBase64);
  expect(imp.status, JSON.stringify(imp.body)).toBe(201);
  const r = await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/activate', { draftId: (imp.body as PriceCatalogSet).id, opKey: randomUUID(), countReason: '用例：只有零点菜品' });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
};
const board = async () => (await api(ctx.app, ctx.owner, 'GET', '/api/dining/dishes')).body as DishesBoard;
const dish = async (name: string) => {
  const d = (await board()).dishes.find((x) => x.name === name && !x.deleted);
  if (!d) throw new Error(`菜品表里没有「${name}」`);
  return d;
};
const printsOf = async (name: string) => ((await dish(name)).printStations ?? []).map((s) => (s.task ? `${s.stationName}（${s.task}）` : s.stationName));
/** 导出的零点菜品表：菜名 → 「同时出单档口」一格 */
const exported = async () => {
  const active = ((await api(ctx.app, ctx.owner, 'GET', '/api/admin/price-catalog')).body as PriceCatalogOverview).active!;
  const res = await ctx.app.inject({ method: 'GET', url: `/api/admin/price-catalog/sets/${active.id}/export-sheets?sheet=dish`, headers: { cookie: ctx.owner } });
  expect(res.statusCode).toBe(200);
  const sheet = readXlsx(res.rawPayload).sheets[0]!;
  const cells = [...sheet.rows.values()].map((r) => [...r.values()].map((c) => c.value ?? ''));
  const head = cells.find((r) => r.includes('菜品名称'))!;
  const nameAt = head.indexOf('菜品名称');
  const printAt = head.indexOf('同时出单档口');
  expect(printAt).toBeGreaterThan(0);
  const byName = new Map<string, string>();
  for (const r of sheet.rows.values()) {
    const name = r.get(nameAt)?.value;
    if (name && name !== '菜品名称') byName.set(name, r.get(printAt)?.value ?? '');
  }
  return byName;
};

beforeAll(async () => {
  ctx = await setup();
  for (const name of ['合成烤炉', '合成面点', '合成凉菜', '合成停用']) {
    const [s] = await ctx.sql<{ id: number }[]>`INSERT INTO kitchen_stations (name, active) VALUES (${name}, ${name !== '合成停用'}) RETURNING id`;
    station[name] = Number(s!.id);
  }
  // 价目表新建的菜挂小类的默认档口：餐厅「餐饮」挂合成烤炉（主档口）
  const r = await api(ctx.app, ctx.owner, 'PUT', '/api/admin/dining/group-stations', { groupStations: { 'restaurant:餐饮': station['合成烤炉'] } });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
});
afterAll(async () => ctx?.close());

test('模板与预览', async ({ step }) => {
  await step('零点菜品的模板有「同时出单档口」一列', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/admin/price-catalog/template?sheet=dish', headers: { cookie: ctx.owner } });
    expect(res.statusCode).toBe(200);
    const texts = [...readXlsx(res.rawPayload).sheets[0]!.rows.values()].flatMap((r) => [...r.values()].map((c) => c.value));
    expect(texts).toContain('同时出单档口');
  });
  await step('写法不对、档口没有或停用了：预览报在那一行那一列，整份不导', async () => {
    const file = book([
      [1, '中式零点', '合成甲', 38, '份', '合成面点、合成凉菜、合成烤炉、合成停用'],
      [2, '中式零点', '合成乙', 38, '份', '合成面点（饼'],
      [3, '中式零点', '合成丙', 38, '份', '合成蒸笼'],
      [4, '中式零点', '合成丁', 38, '份', '合成停用（饼）'],
      [5, '中式零点', '合成戊', 38, '份', '合成面点（饼）、合成凉菜（酱料、葱丝）'],
    ]);
    const p = await preview(file);
    const errs = p.issues.filter((i) => i.field === '同时出单档口');
    expect(errs.map((i) => [i.row, i.level])).toEqual([
      [3, 'error'],
      [4, 'error'],
      [5, 'error'],
      [6, 'error'],
    ]);
    expect(errs.map((i) => i.message).join('\n')).toMatch(/最多 3 个[\s\S]*括号没配对[\s\S]*没有叫「合成蒸笼」的档口[\s\S]*「合成停用」已停用/);
    expect(p.entries.find((e) => e.name === '合成戊')?.printStations).toBe('合成面点（饼）、合成凉菜（酱料、葱丝）');
    const imp = await importDishes(file);
    expect(imp.status).toBe(422);
    expect(imp.body.error.code).toBe('IMPORT_INVALID');
  });
});

test('切换生效写到菜上', async ({ step }) => {
  await step('写了的写上（主档口不写）；空着的不改；每道改了的记菜品操作记录', async () => {
    await importAndActivate(
      book(
        [
          [1, '中式零点', '合成烤鸭', 168, '只', '合成面点（饼）、合成凉菜（酱料、葱丝）'],
          [2, '中式零点', '合成乳鸽', 68, '只', ''],
          [3, '中式零点', '合成叉烧', 58, '份', '合成烤炉、合成凉菜'],
        ],
        [[1, '手作饮料', '合成柠檬茶', 28, '杯', '合成面点（吸管）']],
      ),
    );
    expect((await dish('合成烤鸭')).stationId).toBe(station['合成烤炉']);
    expect(await printsOf('合成烤鸭')).toEqual(['合成面点（饼）', '合成凉菜（酱料、葱丝）']);
    expect(await printsOf('合成乳鸽')).toEqual([]);
    expect(await printsOf('合成柠檬茶')).toEqual(['合成面点（吸管）']);
    // 合成烤炉是叉烧的主档口：不写，记进价目表的审计
    expect(await printsOf('合成叉烧')).toEqual(['合成凉菜']);
    const [log] = await ctx.sql<{ detail: { summary: string } }[]>`
      SELECT detail FROM audit_logs WHERE action = 'dish_saved' AND target_id = ${String((await dish('合成烤鸭')).id)} ORDER BY id DESC LIMIT 1`;
    expect(log!.detail.summary).toContain('价目表切换生效');
    expect(log!.detail.summary).toContain('合成面点（饼）、合成凉菜（酱料、葱丝）');
    const [cat] = await ctx.sql<{ detail: { label: string } }[]>`
      SELECT detail FROM audit_logs WHERE action = 'price_catalog' AND detail->>'action' = 'print_stations' ORDER BY id DESC LIMIT 1`;
    expect(cat!.detail.label).toContain('「合成叉烧」的「合成烤炉」（是这道菜的主档口）');
  });
  await step('导出写菜现在的设置；再导入：空着不改（不把带过来的旧写法再写一遍），写「无」去掉', async () => {
    // 菜品管理里改：烤鸭只留凉菜，乳鸽加面点，柠檬茶去掉
    const roast = await dish('合成烤鸭');
    const pigeon = await dish('合成乳鸽');
    const lemon = await dish('合成柠檬茶');
    for (const [d, list] of [
      [roast, [{ stationId: station['合成凉菜'], task: '' }]],
      [pigeon, [{ stationId: station['合成面点'], task: '' }]],
      [lemon, []],
    ] as const) {
      const r = await api(ctx.app, ctx.owner, 'PUT', `/api/dining/dishes/${d.id}`, {
        clientKey: randomUUID(),
        rev: d.rev,
        name: d.name,
        category: d.category,
        slot: `${d.outlet}:${d.group}`,
        stationId: d.stationId,
        imageId: d.imageId,
        methods: d.methods,
        addons: d.addons.map((a) => a.itemId),
        combo: d.combo.map((c) => ({ itemId: c.itemId, quantity: c.quantity })),
        printStations: list,
      });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
    }
    const out = await exported();
    expect(out.get('合成烤鸭')).toBe('合成凉菜');
    expect(out.get('合成乳鸽')).toBe('合成面点');
    expect(out.get('合成叉烧')).toBe('合成凉菜');
    // 新表只写餐厅：烤鸭空着（不改）、乳鸽写「无」（去掉）、叉烧不在表里（停售，设置不动）；
    // 水吧的柠檬茶照原来的带过来——带过来的那一项不再把「合成面点（吸管）」写一遍，菜品管理去掉的不回来
    await importAndActivate(
      book([
        [1, '中式零点', '合成烤鸭', 168, '只', ''],
        [2, '中式零点', '合成乳鸽', 68, '只', '无'],
      ]),
    );
    expect(await printsOf('合成烤鸭')).toEqual(['合成凉菜']);
    expect(await printsOf('合成乳鸽')).toEqual([]);
    expect(await printsOf('合成柠檬茶')).toEqual([]);
    // 只导了零点菜品：带过来的别的表条目这一格是空的；生效的这一份里烤鸭的那一项也是空的
    const [n] = await ctx.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM price_catalog_entries e JOIN price_catalog_sets s ON s.id = e.set_id
      WHERE s.status = 'active' AND e.print_stations <> '' AND e.name <> '合成乳鸽'`;
    expect(n!.n).toBe(0);
  });
});
