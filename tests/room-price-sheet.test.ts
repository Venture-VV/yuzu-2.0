// 店主 2026-12-15 第 2 批 2f（FJ25，docs/ROOM_BILLING_1215.md 第 7 节、第 10 节）：《房间与房价》一行一个房型，接上数据库走一遍：
//   · 新房型照表建：种类、大类、板块、几人间、收费方案、备注；预览写出种类与房费；
//   · 房间的业态在门店里按哪一类开要对得上种类（开单即占用的业态才是开房计时房），对不上的是那一行的问题；
//   · 已有的房型改大类、板块、种类、备注、房间换房型与几人间；种类改不过去的写明；
//   · 导出每个在用的房型一行（含客房、休息大厅），再导回来一样都不改；
//   · 客房这一类的行导好以后照 2e 对上客房房型、给还没有客房房间的空间建房间；没选客房房型的写明。
// 全部是合成数据。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RoomCategoriesAdmin } from '../src/shared/room-center';
import type { RoomsAdmin } from '../src/shared/rooms';
import type { SpaceImportPreview, SpaceImportResult } from '../src/shared/space-import';
import { readSheet } from '../src/server/lib/sheet-read';
import { api, setup, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => ctx?.close());

const HEADER = '房型,大类,板块,种类,房间号,几人间,收费方式,收费标准,套餐,能挂开瓶费,备注';
const csvOf = (rows: string[]) => [HEADER, ...rows].join('\r\n');
type PricesPreview = Extract<SpaceImportPreview, { kind: 'prices' }>;
const preview = async (f: { csv?: string; xlsxBase64?: string }) => {
  const r = await api<SpaceImportPreview>(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/import/preview', { fileName: '房间与房价.csv', ...f });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  expect(r.body.kind).toBe('prices');
  return r.body as PricesPreview;
};
const write = (csv: string, confirmNew: string[] = [], skipInvalid = false) =>
  api<SpaceImportResult>(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/room-types/imports', {
    fileName: '房间与房价.csv',
    csv,
    mode: 'overlay',
    confirmNew,
    skipInvalid,
    clientKey: randomUUID(),
  });
const admin = async () => (await api<RoomCategoriesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/room-categories')).body;
const cat = async (name: string) => (await admin()).categories.find((c) => c.name === name);
const planOf = async (name: string) => {
  const d = await admin();
  const id = d.categories.find((c) => c.name === name)!.id;
  return d.feePlans.find((p) => p.categoryId === id) ?? null;
};
const space = async (code: string) => {
  const [s] = await ctx.sql<{ businessType: string; roomKind: string; capacity: number | null; roomCategoryId: number | null }[]>`
    SELECT business_type, room_kind, capacity, room_category_id FROM spaces WHERE code = ${code}`;
  return s ? { ...s, roomCategoryId: s.roomCategoryId === null ? null : Number(s.roomCategoryId) } : undefined;
};
const download = async () => {
  const res = await ctx.app.inject({ method: 'GET', url: '/api/admin/room-categories/price-sheet', headers: { cookie: ctx.owner } });
  expect(res.statusCode).toBe(200);
  return res.rawPayload.toString('base64');
};

const ROWS = [
  '合成双人足浴,合成足浴区,康美养生,技师服务房,"F391—F393",双人间,按小时,88/1H/2H起开,699/12H,,合成备注',
  '合成派对房,,休闲娱乐,开房计时房,P391,6,只卖套餐,,"999/6H、1599/12H",是,',
  '合成棋牌,,,开房计时房,Q391,,,,,,',
];

describe('《房间与房价》', () => {
  it('新房型照表建；房间的业态对不上种类的是那一行的问题', async () => {
    const p = await preview({ csv: csvOf(ROWS) });
    expect(p.rooms.rows.map((r) => [r.name, r.isNew, r.price?.source, r.price?.group, r.price?.department, r.feeText ?? null])).toEqual([
      ['合成双人足浴', true, 'service', '合成足浴区', 'kangmei', '按小时 ¥88，起开 2 小时；12 小时 ¥699 满额转'],
      ['合成派对房', true, 'party', '', 'leisure', '只卖套餐：6 小时 ¥999 / 12 小时 ¥1,599'],
      ['合成棋牌', true, 'party', '', null, null],
    ]);
    expect(p.rooms.rows[0]!.groups).toEqual([{ label: '双人间', capacity: 2, rooms: ['F391', 'F392', 'F393'], skipped: [] }]);
    expect(p.rooms.rows[1]!.groups).toEqual([{ label: '六人间', capacity: 6, rooms: ['P391'], skipped: [] }]);
    // 「合成棋牌」新房间的业态推成「合成棋牌」，不在开单即占用里：门店里按休息大厅开
    expect(p.rooms.issues).toEqual([{ row: 4, message: 'Q391：「合成棋牌」在门店里按休息大厅开，归不到开房计时房：要按开房计时开，先在「房间 → 规则」的「派对房等」里把「合成棋牌」加进开单即占用' }]);
    expect((await write(csvOf(ROWS), ['合成双人足浴', '合成派对房', '合成棋牌'])).status).toBe(422);

    const r = await write(csvOf(ROWS), ['合成双人足浴', '合成派对房'], true);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.import).toMatchObject({ createdTypes: 2, createdRooms: 4, skippedTypes: ['第 4 行「合成棋牌」（有问题，没写）'] });
    expect(await cat('合成棋牌')).toBeUndefined();
    expect(await cat('合成双人足浴')).toMatchObject({ source: 'service', groupName: '合成足浴区', department: 'kangmei', businessTypes: [] });
    expect(await cat('合成派对房')).toMatchObject({ source: 'party', groupName: '', department: 'leisure' });
    const [note] = await ctx.sql<{ otherNote: string }[]>`SELECT other_note FROM room_categories WHERE name = '合成双人足浴'`;
    expect(note!.otherNote).toBe('合成备注');
    const foot = (await cat('合成双人足浴'))!.id;
    expect(await space('F391')).toEqual({ businessType: '足浴', roomKind: '双人间', capacity: 2, roomCategoryId: foot });
    expect(await space('P391')).toMatchObject({ businessType: '派对房', roomKind: '六人间', capacity: 6 });
    expect(await planOf('合成双人足浴')).toMatchObject({ mode: 'hourly', hourPrice: 8800, minHours: 2, autoPackage: true, packages: [{ hours: 12, price: 69900 }] });
    expect(await planOf('合成派对房')).toMatchObject({ mode: 'package', corkage: true });
    const [audit] = await ctx.sql<{ detail: { summary: string } }[]>`SELECT detail FROM audit_logs WHERE action = 'room_fee_plan' ORDER BY id DESC LIMIT 1`;
    expect(audit!.detail.summary).toContain('《房间与房价》导入「房间与房价.csv」');
  });

  it('导出每个在用的房型一行，再导回来一样都不改；只有能管房型的岗位能导出，导出记操作记录', async () => {
    const denied = await ctx.app.inject({ method: 'GET', url: '/api/admin/room-categories/price-sheet', headers: { cookie: ctx.clerk } });
    expect(denied.statusCode).toBe(403);
    const before = (await ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'export' AND target_type = 'room_price_sheet'`)[0]!.n;
    const xlsxBase64 = await download();
    const after = (await ctx.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'export' AND target_type = 'room_price_sheet'`)[0]!.n;
    expect(after).toBe(before + 1);
    const sheet = readSheet({ xlsxBase64 });
    expect(sheet.header).toEqual(['房型', '大类', '板块', '种类', '房间号', '几人间', '收费方式', '收费标准', '套餐', '能挂开瓶费', '备注']);
    const row = (name: string) => sheet.rows.find((x) => x.cells[0] === name)?.cells;
    expect(row('合成双人足浴')).toEqual(['合成双人足浴', '合成足浴区', '康美养生', '技师服务房', 'F391—F393', '双人间', '按小时', '88/1H/2H起开', '699/12H', '', '合成备注']);
    expect(row('合成派对房')).toEqual(['合成派对房', '', '休闲娱乐', '开房计时房', 'P391', '六人间', '只卖套餐', '', '999/6H、1599/12H', '是', '']);
    // 默认的房型都在（客房、休息大厅也是一行），没设收费的四列空着
    const names = (await admin()).categories.filter((c) => c.active).map((c) => c.name);
    expect(sheet.rows.map((x) => x.cells[0]).sort()).toEqual([...names].sort());
    expect(row('客房')!.slice(2, 4)).toEqual(['康美养生', '客房']);

    const again = await preview({ xlsxBase64 });
    expect(again.rooms.issues).toEqual([]);
    expect(again.rooms.rows.filter((r) => r.change !== 'unchanged').map((r) => [r.name, r.changes, r.rooms.filter((x) => x.changes.length)])).toEqual([]);
  });

  it('已有的房型改大类、板块、备注、几人间，房间换房型；种类改不过去的写明', async () => {
    const changed = csvOf([
      '合成双人足浴,合成康美区,休闲娱乐,技师服务房,"F391、F392",双人间,按小时,88/1H/2H起开,699/12H,,',
      '合成三人足浴,合成康美区,,技师服务房,F393,三人间,,,,,',
      // 派对房的业态在开单即占用里，改成技师服务房对不上
      '合成派对房,,休闲娱乐,技师服务房,P391,6,,,,,',
    ]);
    const p = await preview({ csv: changed });
    expect(p.rooms.rows.map((r) => [r.name, r.change, r.changes])).toEqual([
      ['合成双人足浴', 'updated', ['大类', '板块', '其他备注']],
      ['合成三人足浴', 'new', []],
      ['合成派对房', 'updated', ['种类']],
    ]);
    expect(p.rooms.rows[1]!.rooms).toEqual([expect.objectContaining({ code: 'F393', state: 'moved', currentType: '合成双人足浴', changes: ['归房型', '几人房', '容量'] })]);
    expect(p.rooms.issues).toEqual([{ row: 4, message: 'P391：「派对房」在门店里按开房计时房开，归不到技师服务房' }]);
    const w = await write(changed, ['合成三人足浴'], true);
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    expect(await cat('合成双人足浴')).toMatchObject({ groupName: '合成康美区', department: 'leisure' });
    expect(await cat('合成派对房')).toMatchObject({ source: 'party' });
    const three = (await cat('合成三人足浴'))!;
    expect(three).toMatchObject({ source: 'service', groupName: '合成康美区' });
    expect(await space('F393')).toEqual({ businessType: '足浴', roomKind: '三人间', capacity: 3, roomCategoryId: three.id });
    const [note] = await ctx.sql<{ otherNote: string }[]>`SELECT other_note FROM room_categories WHERE name = '合成双人足浴'`;
    expect(note!.otherNote).toBe('');
    // 四列都空的房型收费不动
    expect(await planOf('合成三人足浴')).toBeNull();
  });

  it('客房这一类：导好以后对上客房房型、建客房房间；没选客房房型的写明', async () => {
    const rules = await api(ctx.app, ctx.owner, 'PUT', '/api/admin/rooms/rules', { enabled: true, checkoutMinute: 720, lateFullMinute: 1080, hourlyGraceMinutes: 15, defaultDeposit: 0 });
    expect(rules.status, JSON.stringify(rules.body)).toBe(200);
    const typeIds: Record<string, number> = {};
    for (const [name, price] of [
      ['合成小房', 59900],
      ['合成大房', 69900],
    ] as const) {
      const t = await api<RoomsAdmin>(ctx.app, ctx.owner, 'POST', '/api/admin/rooms/types', { name, kind: 'daily', price });
      expect(t.status, JSON.stringify(t.body)).toBe(200);
      typeIds[name] = t.body.types.find((x) => x.name === name)!.id;
    }
    const hotel = (await cat('客房'))!;
    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/admin/room-categories/${hotel.id}/hotel-room-type`, { roomTypeId: typeIds['合成小房'], version: hotel.version })).status).toBe(200);

    const rows = ['客房,,,客房,"H391、H392",双人间,,,,,', '合成大床,,,客房,H393,,,,,,'];
    const p = await preview({ csv: csvOf(rows) });
    expect(p.rooms.issues).toEqual([]);
    expect(p.notices).toEqual([`「合成大床」还没选客房房型：H393 导入后只归到这个房型，客房房间没对上。导好以后在房型详情里「选客房房型」，再点「全部对上」「建客房房间」`]);
    const w = await write(csvOf(rows), ['合成大床']);
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    expect(w.body.hotel).toEqual({
      created: ['H391', 'H392'],
      updated: [],
      removed: [],
      blocked: ['「合成大床」还没选客房房型：H393 的客房房间没对上，在房型详情里「选客房房型」以后点「全部对上」「建客房房间」'],
    });
    const rooms = await ctx.sql<{ roomNo: string; roomTypeId: number }[]>`SELECT room_no, room_type_id FROM rooms WHERE room_no LIKE 'H39%' ORDER BY room_no`;
    expect(rooms.map((r) => [r.roomNo, Number(r.roomTypeId)])).toEqual([
      ['H391', typeIds['合成小房']],
      ['H392', typeIds['合成小房']],
    ]);
    expect(await space('H393')).toMatchObject({ businessType: '客房', roomCategoryId: (await cat('合成大床'))!.id });

    // 选好客房房型以后，把 H392 移到「合成大床」再导一次：客房房型跟着改，H393 建房间
    const big = (await cat('合成大床'))!;
    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/admin/room-categories/${big.id}/hotel-room-type`, { roomTypeId: typeIds['合成大房'], version: big.version })).status).toBe(200);
    const moved = ['客房,,,客房,H391,双人间,,,,,', '合成大床,,,客房,"H392、H393",双人间,,,,,'];
    const w2 = await write(csvOf(moved));
    expect(w2.status, JSON.stringify(w2.body)).toBe(201);
    expect(w2.body.hotel).toEqual({ created: ['H393'], updated: ['H392'], removed: [], blocked: [] });
    const after = await ctx.sql<{ roomNo: string; roomTypeId: number }[]>`SELECT room_no, room_type_id FROM rooms WHERE room_no LIKE 'H39%' ORDER BY room_no`;
    expect(after.map((r) => [r.roomNo, Number(r.roomTypeId)])).toEqual([
      ['H391', typeIds['合成小房']],
      ['H392', typeIds['合成大房']],
      ['H393', typeIds['合成大房']],
    ]);
    // 房型详情里按同一条归：不再有对不上、还没建房间的
    const d = await admin();
    expect(d.hotel.rooms.filter((r) => r.roomNo.startsWith('H39')).map((r) => [r.roomNo, r.categoryId, r.mismatch])).toEqual([
      ['H391', hotel.id, false],
      ['H392', big.id, false],
      ['H393', big.id, false],
    ]);
    expect(d.hotel.bare.filter((b) => b.code.startsWith('H39'))).toEqual([]);
    // 导出：客房按 2e 归房型
    const sheet = readSheet({ xlsxBase64: await download() });
    expect(sheet.rows.find((x) => x.cells[0] === '合成大床')!.cells.slice(3, 6)).toEqual(['客房', 'H392、H393', '双人间']);
  });
});
