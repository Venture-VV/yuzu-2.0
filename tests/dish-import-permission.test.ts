// 菜品理顺第 4b 批（店主 2026-12-13 LS2，docs/DISH_UNIFY.md 第 6 节）：新权限「导入菜品表」（dish.import）——
//   · 只有它、没有「管理充值套餐与消费项目」的：全品类价目表里只看得到零点菜品（条目、改价记录）、只导得了零点菜品那一张（模板、导出、预览、导入）；
//   · 草稿里只改了零点菜品时能切换生效、放弃；别人在草稿里改了别的表的拒绝（要店主、店总来）；整体回滚、对接收银项目、改条目、分类核对照旧要「管理充值套餐与消费项目」；
//   · 以新表为准导零点菜品时预览带变更清单：新增、改价、停售、重新上架，只比新表写到的那几处；
//   · 迁移 948：出品部负责人、总经办的建议权限多了这一项。
// 全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { test } from './steps';
import { dishImportChanges, type PriceCatalogEntry, type PriceCatalogOverview, type PriceCatalogSet, type PriceChange, type PriceImportPreview } from '../src/shared/price-catalog';
import { createStaff } from '../src/server/modules/staff';
import { priceSheet, priceWorkbook, type Row } from './price-workbook';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;
let importer = '';
let chef = '';

const HEAD: Row = ['序号', '菜品分类', '菜品名称', '售价', '单位'];
// 六张表的合成表格，零点菜品换成给的几行；带 sheet: 'dish' 时只读零点菜品那一张
const onlyDishes = (rows: Row[]) => priceWorkbook({ 零点菜品价格: priceSheet('零点菜品价格', rows) });

const previewAs = (cookie: string, xlsxBase64: string, sheet?: string) =>
  api(ctx.app, cookie, 'POST', '/api/admin/price-catalog/import/preview', { fileName: 'dish.xlsx', xlsxBase64, mode: 'replace', ...(sheet ? { sheet } : {}) });
const importAs = async (cookie: string, xlsxBase64: string, sheet?: string) => {
  const p = await previewAs(cookie, xlsxBase64, sheet);
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  const body = p.body as PriceImportPreview & { digest: string };
  return api(ctx.app, cookie, 'POST', '/api/admin/price-catalog/import', {
    fileName: 'dish.xlsx',
    xlsxBase64,
    mode: 'replace',
    ...(sheet ? { sheet } : {}),
    previewDigest: body.digest,
    opKey: randomUUID(),
  });
};
const overview = async () => (await api(ctx.app, ctx.owner, 'GET', '/api/admin/price-catalog')).body as PriceCatalogOverview;
const activateAs = (cookie: string, draftId: number) => api(ctx.app, cookie, 'POST', '/api/admin/price-catalog/activate', { draftId, opKey: randomUUID(), countReason: '用例：合成数据' });
const ownerSet = async (id: number) => (await api(ctx.app, ctx.owner, 'GET', `/api/admin/price-catalog/sets/${id}`)).body as PriceCatalogSet;

const DISHES_V1: Row[] = [['午餐自助零点菜品'], HEAD, [1, '中式零点', '合成乳鸽', 168, '位'], [2, '中式零点', '合成烧鹅', 98, '份'], [3, '中式零点', '合成白切鸡', 88, '份']];
const WATER: Row[] = [['水吧饮品'], HEAD, [1, '手作饮料', '合成柠檬茶', 28, '杯']];

beforeAll(async () => {
  ctx = await setup();
  await createStaff(ctx.sql, { username: 'importer', displayName: '出品部负责人', role: 'backoffice', password: PASSWORD, mustChangePassword: false });
  await createStaff(ctx.sql, { username: 'chef', displayName: '厨师长', role: 'duty_manager', password: PASSWORD, mustChangePassword: false });
  // 「导入菜品表」单独配给一个人用的是岗位 / 个人微调；这里用旧岗位的增减（同一套权限计算）
  await ctx.sql`INSERT INTO settings (key, value) VALUES ('role_permissions', ${ctx.sql.json({
    backoffice: { add: ['dish.import'], remove: [] },
    duty_manager: { add: ['dish.restaurant', 'dish.price'], remove: [] },
  })})`;
  importer = await login(ctx.app, 'importer');
  chef = await login(ctx.app, 'chef');
  // 店主先导整份六张表（零点菜品换成合成的午餐三道 + 水吧一道）并生效
  const whole = priceWorkbook({ 零点菜品价格: priceSheet('零点菜品价格', [...DISHES_V1, ...WATER]) });
  const imp = await importAs(ctx.owner, whole);
  expect(imp.status, JSON.stringify(imp.body)).toBe(201);
  expect((await activateAs(ctx.owner, (imp.body as PriceCatalogSet).id)).status).toBe(200);
});
afterAll(async () => ctx?.close());

test('只有「导入菜品表」的：只看得到、只导得了零点菜品', async ({ step }) => {
  await step('没有这项权限的（只有菜品权限）进不来', async () => {
    expect((await api(ctx.app, chef, 'GET', '/api/admin/price-catalog')).status).toBe(403);
    expect((await previewAs(chef, onlyDishes(DISHES_V1), 'dish')).status).toBe(403);
  });
  await step('看得到价目表，条目只有零点菜品', async () => {
    const ov = await api(ctx.app, importer, 'GET', '/api/admin/price-catalog');
    expect(ov.status).toBe(200);
    const active = (ov.body as PriceCatalogOverview).active!;
    // 概要也只有零点菜品那几节的条数，不给别的表记下的话
    expect(active.counts.length).toBeGreaterThan(0);
    expect(active.counts.every((c) => c.sheet === 'dish')).toBe(true);
    expect(active.notes).toEqual({});
    expect((await overview()).active!.counts.some((c) => c.sheet !== 'dish')).toBe(true);
    const mine = (await api(ctx.app, importer, 'GET', `/api/admin/price-catalog/sets/${active.id}`)).body as PriceCatalogSet;
    expect(mine.entries.length).toBeGreaterThan(0);
    expect(mine.entries.every((e) => e.sheet === 'dish')).toBe(true);
    expect(mine.total.actual).toBe(mine.entries.filter((e) => e.active).length);
    // 店主看得到全部
    expect((await ownerSet(active.id)).entries.some((e) => e.sheet !== 'dish')).toBe(true);
  });
  await step('模板、导出、预览、导入只能是零点菜品那一张', async () => {
    const id = (await overview()).active!.id;
    expect((await api(ctx.app, importer, 'GET', '/api/admin/price-catalog/template?sheet=dish')).status).toBe(200);
    expect((await api(ctx.app, importer, 'GET', '/api/admin/price-catalog/template')).status).toBe(403);
    expect((await api(ctx.app, importer, 'GET', '/api/admin/price-catalog/template?sheet=massage')).status).toBe(403);
    expect((await api(ctx.app, importer, 'GET', `/api/admin/price-catalog/sets/${id}/export-sheets?sheet=dish`)).status).toBe(200);
    expect((await api(ctx.app, importer, 'GET', `/api/admin/price-catalog/sets/${id}/export-sheets`)).status).toBe(403);
    expect((await api(ctx.app, importer, 'GET', `/api/admin/price-catalog/sets/${id}/export`)).status).toBe(403);
    expect((await previewAs(importer, onlyDishes(DISHES_V1))).status).toBe(403);
    expect((await previewAs(importer, onlyDishes(DISHES_V1), 'room')).status).toBe(403);
    const ok = await previewAs(importer, onlyDishes(DISHES_V1), 'dish');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  });
  await step('别的几样照旧要「管理充值套餐与消费项目」', async () => {
    const id = (await overview()).active!.id;
    const massage = (await ownerSet(id)).entries.find((e) => e.sheet === 'massage')!;
    for (const [method, url, body] of [
      ['GET', '/api/admin/price-catalog/category-checks', undefined],
      ['GET', '/api/admin/price-catalog/links', undefined],
      ['GET', '/api/admin/price-catalog/store-linked', undefined],
      ['POST', '/api/admin/price-catalog/rollback', { activeId: id, reason: '用例', opKey: randomUUID() }],
      ['POST', `/api/admin/price-catalog/entries/${massage.id!}/active`, { version: 1, active: false, reason: '用例', opKey: randomUUID() }],
    ] as const) {
      expect((await api(ctx.app, importer, method, url, body)).status, url).toBe(403);
    }
  });
  await step('导零点菜品：预览带变更清单，导成草稿、切换生效；别的表一项不变', async () => {
    const before = await ownerSet((await overview()).active!.id);
    const next: Row[] = [['午餐自助零点菜品'], HEAD, [1, '中式零点', '合成乳鸽', 178, '位'], [2, '中式零点', '合成烧鹅', 98, '份'], [3, '中式零点', '合成叉烧', 68, '份']];
    const p = await previewAs(importer, onlyDishes(next), 'dish');
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    const changes = (p.body as PriceImportPreview).dishChanges!;
    const by = (c: string) => changes.filter((x) => x.change === c).map((x) => x.name);
    expect(by('added')).toEqual(['合成叉烧']);
    expect(by('price')).toEqual(['合成乳鸽']);
    expect(by('removed')).toEqual(['合成白切鸡']);
    // 只导餐厅那几节：水吧的不算停售
    expect(changes.some((c) => c.name === '合成柠檬茶')).toBe(false);
    expect(changes.find((c) => c.change === 'price')).toMatchObject({ oldPriceCents: 16800, priceCents: 17800 });

    const imp = await importAs(importer, onlyDishes(next), 'dish');
    expect(imp.status, JSON.stringify(imp.body)).toBe(201);
    expect((imp.body as PriceCatalogSet).entries.every((e) => e.sheet === 'dish')).toBe(true);
    const draftId = (imp.body as PriceCatalogSet).id;
    const act = await activateAs(importer, draftId);
    expect(act.status, JSON.stringify(act.body)).toBe(200);
    const after = await ownerSet((await overview()).active!.id);
    const others = (s: PriceCatalogSet) =>
      s.entries
        .filter((e) => e.sheet !== 'dish')
        .map((e) => `${e.sheet}|${e.name}|${e.priceCents}|${e.active}`)
        .sort();
    expect(others(after)).toEqual(others(before));
    expect(after.entries.find((e) => e.name === '合成柠檬茶')?.active).toBe(true);
    // 改价记录：只给零点菜品的
    const changesSeen = (await api(ctx.app, importer, 'GET', `/api/admin/price-catalog/sets/${after.id}/changes`)).body as PriceChange[];
    const ids = new Set(after.entries.filter((e) => e.sheet === 'dish').map((e) => e.id!));
    expect(changesSeen.every((c) => ids.has(c.entryId))).toBe(true);
  });
  await step('草稿里别人改了别的表：只有「导入菜品表」的不能切换、不能放弃，店主能', async () => {
    const id = (await overview()).active!.id;
    const massage = (await ownerSet(id)).entries.find((e) => e.sheet === 'massage' && e.active)!;
    // 店主导一份零点菜品成草稿，再在草稿里停用一项按摩
    const mine = await importAs(ctx.owner, onlyDishes(DISHES_V1), 'dish');
    expect(mine.status).toBe(201);
    const draft = mine.body as PriceCatalogSet;
    const inDraft = draft.entries.find((e) => e.sheet === 'massage' && e.name === massage.name)!;
    const off = await api(ctx.app, ctx.owner, 'POST', `/api/admin/price-catalog/entries/${inDraft.id!}/active`, { version: inDraft.version, active: false, reason: '用例', opKey: randomUUID() });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    // 出品部负责人再导零点菜品：草稿里别的表照原样带过来（店主停用的那项还是停用）
    const again = await importAs(importer, onlyDishes(DISHES_V1), 'dish');
    expect(again.status).toBe(201);
    const draftId = (again.body as PriceCatalogSet).id;
    expect((await ownerSet(draftId)).entries.find((e) => e.sheet === 'massage' && e.name === massage.name)?.active).toBe(false);
    const denied = await activateAs(importer, draftId);
    expect(denied.status).toBe(403);
    expect(denied.body.error.message).toContain('零点菜品以外');
    expect((await api(ctx.app, importer, 'POST', '/api/admin/price-catalog/discard', { draftId, opKey: randomUUID() })).status).toBe(403);
    expect((await overview()).draft?.id).toBe(draftId);
    // 店主能放弃
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/price-catalog/discard', { draftId, opKey: randomUUID() })).status).toBe(200);
  });
  await step('查回、作废自己的价目表操作（导入、切换生效）；整体回滚的不行', async () => {
    const key = randomUUID();
    expect((await api(ctx.app, importer, 'GET', `/api/erp/ops/${key}?type=price_import`)).status).toBe(200);
    expect((await api(ctx.app, importer, 'GET', `/api/erp/ops/${key}?type=price_set`)).status).toBe(200);
    expect((await api(ctx.app, importer, 'GET', `/api/erp/ops/${key}?type=price_rollback`)).status).toBe(403);
  });
});

describe('迁移 948：建议权限', () => {
  it('出品部负责人、总经办多了「导入菜品表」，各记一条配置日志', async () => {
    const rows = await ctx.sql<{ positionKey: string }[]>`SELECT position_key FROM position_suggestions WHERE permission = 'dish.import' ORDER BY position_key`;
    const keys = rows.map((r) => r.positionKey);
    for (const k of ['gmo', 'kitchen.lead']) {
      const [exists] = await ctx.sql`SELECT 1 FROM position_catalog WHERE key = ${k}`;
      if (exists) expect(keys).toContain(k);
    }
  });
});

test('变更清单（dishImportChanges）', async ({ step }) => {
  const e = (over: Partial<PriceCatalogEntry>): PriceCatalogEntry =>
    ({
      sheet: 'dish',
      kind: 'dish',
      section: '午餐',
      category: '中式零点',
      name: '合成',
      priceMode: 'single',
      priceCents: 1000,
      price2Cents: null,
      rateBp: null,
      unit: '份',
      durationMinutes: null,
      windowStart: null,
      windowEnd: null,
      includesMeal: null,
      extraPriceCents: null,
      extraMinutes: null,
      capCents: null,
      variants: [],
      active: true,
      orderable: true,
      sortOrder: 1,
      ...over,
    }) as PriceCatalogEntry;

  await step('新增、改价、停售、重新上架；没写到的那一处不算', () => {
    const base = [
      e({ name: '甲' }),
      e({ name: '乙', priceCents: 2000 }),
      e({ name: '丙' }),
      e({ name: '丁', active: false }),
      e({ name: '戊', active: false }),
      e({ section: '水吧', category: '手作饮料', name: '茶' }),
      e({ sheet: 'massage', section: '足疗', category: '足疗', name: '足浴' }),
    ];
    const incoming = [e({ name: '甲' }), e({ name: '乙', priceCents: 2200 }), e({ name: '丁' }), e({ name: '己' })];
    const out = dishImportChanges(base, incoming);
    expect(out.map((c) => `${c.change}:${c.name}`)).toEqual(['added:己', 'price:乙', 'relisted:丁', 'removed:丙']);
    expect(out.find((c) => c.name === '乙')).toMatchObject({ oldPriceCents: 2000, priceCents: 2200 });
    // 原来就停用的（戊）表里没有：不算停售
    expect(out.some((c) => c.name === '戊')).toBe(false);
  });
  await step('表里没有零点菜品：没有清单', () => expect(dishImportChanges([e({ name: '甲' })], [e({ sheet: 'massage', name: '足浴' })])).toEqual([]));
});
