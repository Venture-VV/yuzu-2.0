// 店主 2026-12-15 第 2 批 2b（docs/ROOM_BILLING_1215.md 第 7 节）：房型导入多四列——收费方式、收费标准、套餐、能挂开瓶费，接上数据库走一遍
// （第 4 批 FJ25 起八列的房型台账不再收，这四列在《房间与房价》里，这里照它）：
//   · 预览写出每个房型合好的房费（照价格总览的写法），写得不对的、与房间种类对不上的列成那一行的问题；
//   · 写入时在同一个事务里设收费方案并留痕（导入的文件名写在操作记录里）；四列都空的房型收费不动；
//   · 已有方案的只换四列管的几样（开房时怎么问、宽限、为做按摩开的房不计费照旧），一样的不改；
//   · 导出带这四列，再导回来一样都不改。
// 文件内容是合成样例。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RoomCategoriesAdmin } from '../src/shared/room-center';
import type { RoomFeePlan } from '../src/shared/room-fees';
import type { RoomTypeImportRecord, RoomTypePreview } from '../src/shared/room-types';
import type { SpaceImportPreview } from '../src/shared/space-import';
import { readSheet } from '../src/server/lib/sheet-read';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => ctx?.close());

const HEADER = '房型,房间号,收费方式,收费标准,套餐,能挂开瓶费';
const csvOf = (rows: string[]) => [HEADER, ...rows].join('\r\n');
const preview = async (file: { csv?: string; xlsxBase64?: string }) => {
  const r = await api<SpaceImportPreview>(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/import/preview', { fileName: 'rt.csv', ...file });
  return { status: r.status, body: (r.body as Extract<SpaceImportPreview, { kind: 'prices' }>).rooms as RoomTypePreview };
};
const write = (csv: string, confirmNew: string[] = []) =>
  api<{ import: RoomTypeImportRecord; replayed: boolean }>(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/room-types/imports', {
    fileName: '房间与房价.csv',
    csv,
    mode: 'overlay',
    confirmNew,
    clientKey: randomUUID(),
  });
const admin = async () => (await api<RoomCategoriesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/room-categories')).body;
const planOf = async (name: string) => {
  const d = await admin();
  const id = d.categories.find((c) => c.name === name)!.id;
  return d.feePlans.find((p) => p.categoryId === id) ?? null;
};

const ROWS = ['合成足浴房,"双人间：F391—F392（2间）",按小时,88/1H/2H起开,699/12H,', '合成派对房,P391,只卖套餐,,"1599/12H、999/6H",是', '合成按摩房,M391,,,,'];

describe('《房间与房价》的收费四列', () => {
  it('预览写出房费；写入时设收费方案并留痕；四列都空的不设', async () => {
    const p = await preview({ csv: csvOf(ROWS) });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.issues).toEqual([]);
    expect(p.body.rows.map((r) => [r.name, r.feeText ?? null])).toEqual([
      ['合成足浴房', '按小时 ¥88，起开 2 小时；12 小时 ¥699 满额转'],
      ['合成派对房', '只卖套餐：6 小时 ¥999 / 12 小时 ¥1,599'],
      ['合成按摩房', null],
    ]);
    const r = await write(csvOf(ROWS), ['合成足浴房', '合成派对房', '合成按摩房']);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await planOf('合成足浴房')).toMatchObject({ mode: 'hourly', hourPrice: 8800, minHours: 2, autoPackage: true, graceMinutes: 10, openAsk: 'ask', version: 1 });
    expect(await planOf('合成派对房')).toMatchObject({
      mode: 'package',
      corkage: true,
      packages: [
        { hours: 6, price: 99900 },
        { hours: 12, price: 159900 },
      ],
    });
    expect(await planOf('合成按摩房')).toBeNull();
    const audit = await ctx.sql<{ detail: { summary: string; before: RoomFeePlan | null } }[]>`
      SELECT detail FROM audit_logs WHERE action = 'room_fee_plan' ORDER BY id`;
    expect(audit.map((a) => a.detail.summary)).toEqual([
      '房型「合成足浴房」收费：按小时 ¥88，起开 2 小时；12 小时 ¥699 满额转（《房间与房价》导入「房间与房价.csv」）',
      '房型「合成派对房」收费：只卖套餐：6 小时 ¥999 / 12 小时 ¥1,599（《房间与房价》导入「房间与房价.csv」）',
    ]);
  });

  it('已有方案的只换四列管的；一样的不改；写错的、与房间种类对不上的是那一行的问题', async () => {
    const foot = (await admin()).categories.find((c) => c.name === '合成足浴房')!.id;
    // 后台先把开房时怎么问、为做按摩开的房不计费改了
    const cur = (await planOf('合成足浴房'))!;
    const { categoryId: _c, version, updatedAt: _u, updatedByName: _n, ...plan } = cur;
    const saved = await api(ctx.app, ctx.owner, 'PUT', `/api/admin/room-categories/${foot}/fee-plan`, { ...plan, openAsk: 'defer', freeForService: false, version });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);

    const raised = csvOf([ROWS[0]!.replace('88/1H/2H起开,699/12H', '98/1H/2H起开,799/12H'), ROWS[1]!, ROWS[2]!]);
    const p = await preview({ csv: raised });
    expect(p.body.rows.map((r) => [r.name, r.change, r.changes])).toEqual([
      ['合成足浴房', 'updated', ['收费']],
      ['合成派对房', 'unchanged', []],
      ['合成按摩房', 'unchanged', []],
    ]);
    const w = await write(raised);
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    expect(w.body.import).toMatchObject({ updatedTypes: 1, unchangedTypes: 2 });
    expect(await planOf('合成足浴房')).toMatchObject({ hourPrice: 9800, packages: [{ hours: 12, price: 79900 }], openAsk: 'defer', freeForService: false, version: 3 });
    expect(await planOf('合成派对房')).toMatchObject({ version: 1 });

    // 技师服务房不能只卖套餐；套餐越长越便宜；收费标准看不懂——都列成那一行的问题，整份不写
    const bad = csvOf([ROWS[0]!.replace('按小时,88/1H/2H起开,699/12H', '只卖套餐,,999/6H'), ROWS[1]!.replace('"1599/12H、999/6H"', '"899/12H、999/6H"'), ROWS[2]!.replace(',,,,', ',按小时,八十八,,')]);
    const pb = await preview({ csv: bad });
    expect(pb.body.issues).toEqual([
      { row: 4, message: '收费标准「八十八」看不懂，按小时写成 88/1H/2H起开（每小时 88、起开 2 小时）或 88/1H' },
      { row: 2, message: '收费：这类房间的收费只能选「不收房费」「按小时」' },
      { row: 3, message: '收费：12 小时的套餐要比 6 小时的贵' },
    ]);
    expect((await write(bad)).status).toBe(422);
    expect(await planOf('合成足浴房')).toMatchObject({ mode: 'hourly', version: 3 });
  });

  it('导出带这四列，再导回来一样都不改；没设收费的房型那四列空着', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/admin/room-categories/price-sheet', headers: { cookie: ctx.owner } });
    expect(res.statusCode).toBe(200);
    const xlsxBase64 = res.rawPayload.toString('base64');
    const sheet = readSheet({ xlsxBase64 });
    const at = sheet.header.indexOf('收费方式');
    expect(sheet.header.slice(at, at + 4)).toEqual(['收费方式', '收费标准', '套餐', '能挂开瓶费']);
    const cells = (name: string) => [...sheet.rows.find((x) => x.cells[0] === name)!.cells, '', '', '', ''].slice(at, at + 4);
    expect(cells('合成足浴房')).toEqual(['按小时', '98/1H/2H起开', '799/12H', '']);
    expect(cells('合成派对房')).toEqual(['只卖套餐', '', '999/6H、1599/12H', '是']);
    expect(cells('合成按摩房')).toEqual(['', '', '', '']);
    const again = await preview({ xlsxBase64 });
    expect(again.body.issues).toEqual([]);
    const mine = again.body.rows.filter((r) => r.name.startsWith('合成'));
    expect(mine.map((r) => [r.name, r.change, r.changes])).toEqual([
      ['合成足浴房', 'unchanged', []],
      ['合成派对房', 'unchanged', []],
      ['合成按摩房', 'unchanged', []],
    ]);
  });
});
