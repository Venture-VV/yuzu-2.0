// 空间台账「导入」一个入口认两张表（店主 2026-12-13，TZ3–TZ13，docs/SPACES.md 第 14 节）：
//   · 两张模版照门店的表（第一行填写须知、第二行表头），按表头认出是哪一张（八列房型台账也认）；
//   · 《房间列表》：每个房型放进房态页哪个页签（大类，TZ15）——已有的照现在的，新房型认这些房间现在在的、名字对得上的，认不出来的单独一个，
//     可以选已有的、新建；「楼层与区域」不再问（表里写的、名字一样的照写，推测的不算，已有房间不动；原来的页面带区域选择的照旧认）；
//     房间名称、英文名、描述写进空间；客房那几间建客房房间（房价用「房间 → 客房」里已有的，没有的写明）；
//   · 《桌台列表》：店主 2026-12-13（第三次，TZ16）起不在这里导，认出来的拒绝、写明去「餐饮 → 桌台」（七列新表的导法在 dining-tables-import.test.ts）；
//   · 《娱乐设备》：店主 2026-12-15（FJ25，第 4 批 4a）起不收——预览、新的导入写明改导《台位与价格》；结果待确认的旧请求原样重提照旧回原来的结果；
//   · 台位走《台位与价格》（收费那一半在 table-price-sheet.test.ts）：一个台位号一台，新业态设成台位（要「系统设置」权限），区域同上，字母 O 提醒。
// 文件内容是合成样例。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { test } from './steps';
import type { DeviceImportResult, SpaceImportPreview, SpaceImportResult } from '../src/shared/space-import';
import { hashRequest } from '../src/server/lib/idempotency';
import { TABLE_IMPORT_COLUMNS } from '../src/shared/tables-import';
import type { UsageRules } from '../src/shared/usages';
import { readSheet } from '../src/server/lib/sheet-read';
import { createStaff } from '../src/server/modules/staff';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => ctx?.close());

const NOTES = '填写须知：1、请勿修改表格结构 2、红色字段为必填项';
const csvOf = (head: string, rows: string[][]) => [NOTES, head, ...rows.map((r) => r.join(','))].join('\r\n');
const ROOM_HEAD = '房号,房间类型,消费分区,可容纳人数,房间名称,英文名,房间描述';
const TABLE_HEAD = '桌台号,桌台类型,消费分区,标准用餐人数,桌台名称,英文名,桌台描述';
const DEVICE_HEAD = '设备号,设备名称,mac地址,英文名,设备类型,设备分组,位置号,消费分区,设备描述,设备品牌,型号';
const TABLE_PRICE_HEAD = '台位类型,消费分区,台位号,收费方式,收费标准,收费项目,开台费';

const preview = (csv: string, cookie = ctx.owner) => api<SpaceImportPreview>(ctx.app, cookie, 'POST', '/api/admin/spaces/import/preview', { fileName: '导入.csv', csv });
const writeRooms = (csv: string, body: Record<string, unknown> = {}, clientKey = randomUUID()) =>
  api<SpaceImportResult>(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/room-types/imports', { fileName: '房间列表.csv', csv, mode: 'overlay', confirmNew: [], clientKey, ...body });
const writeDevices = (csv: string, body: Record<string, unknown> = {}, clientKey = randomUUID(), cookie = ctx.owner, fileName = '台位与价格.csv') =>
  api<DeviceImportResult>(ctx.app, cookie, 'POST', '/api/admin/spaces/devices/imports', { fileName, csv, clientKey, ...body });
const errorOf = (body: unknown) => (body as { error: { code: string; message: string } }).error;
const space = async (code: string) =>
  (
    await ctx.sql<{ floor: string; zone: string | null; displayName: string; nameEn: string; note: string; businessType: string }[]>`
      SELECT f.code AS floor, z.name AS zone, s.display_name, s.name_en, s.note, s.business_type
      FROM spaces s JOIN floors f ON f.id = s.floor_id LEFT JOIN zones z ON z.id = s.zone_id WHERE s.code = ${code}`
  )[0];

test('模版与认表', async ({ step }) => {
  await step('模版照门店的表：第一行填写须知、第二行表头；「下载模版」就是《房间列表》；《娱乐设备》《桌台列表》不在这里下；没有权限的拒绝', async () => {
    const head = ['房号', '房间类型', '消费分区', '可容纳人数', '房间名称', '英文名', '房间描述'];
    for (const url of ['/api/admin/spaces/import/template?kind=rooms', '/api/admin/spaces/room-types/template']) {
      const res = await ctx.app.inject({ method: 'GET', url, headers: { cookie: ctx.owner } });
      expect(res.statusCode).toBe(200);
      const sheet = readSheet({ xlsxBase64: res.rawPayload.toString('base64') }, { findHeader: (c) => c.includes(head[0]!) });
      expect(sheet.header).toEqual(head);
      expect(sheet.headerRow).toBe(2);
      expect(readSheet({ xlsxBase64: res.rawPayload.toString('base64') }).header[0]).toContain('填写须知');
    }
    expect((await ctx.app.inject({ method: 'GET', url: '/api/admin/spaces/import/template?kind=rooms', headers: { cookie: ctx.clerk } })).statusCode).toBe(403);
    // 拦的缺陷：第 4 批（FJ25）去掉《娱乐设备》以后还下得到它的模版，门店照旧填一份导不进去的表
    // 《桌台列表》的模板在「餐饮 → 桌台」（TZ16）
    for (const kind of ['devices', 'tables']) {
      expect((await ctx.app.inject({ method: 'GET', url: `/api/admin/spaces/import/template?kind=${kind}`, headers: { cookie: ctx.owner } })).statusCode).toBe(400);
    }
  });
  await step('按表头认出是哪一张；《桌台列表》拒绝、写明去「餐饮 → 桌台」；认不出来的拒绝', async () => {
    expect((await preview(csvOf(ROOM_HEAD, [['Z690', '合成认表房', '三层', '2']]))).body.kind).toBe('rooms');
    // 店主 2026-12-13（第三次，TZ16）：桌台交给餐饮模块，这里预览、写入都不收
    const tables = await preview(csvOf(TABLE_HEAD, [['T690', '散台', '三楼', '4']]));
    expect(tables.status).toBe(422);
    expect((tables.body as unknown as { error: { code: string; message: string } }).error).toMatchObject({ code: 'IMPORT_KIND_TABLES', message: expect.stringContaining('餐饮 → 桌台') });
    const write = await writeRooms(csvOf(TABLE_HEAD, [['T690', '散台', '三楼', '4']]));
    expect((write.body as unknown as { error: { code: string } }).error.code).toBe('IMPORT_KIND_TABLES');
    expect((await ctx.sql`SELECT 1 FROM dining_tables WHERE name = 'T690'`).length).toBe(0);
    // 2026-12-14 起的新模板（与「新建桌台」一样的七列，TZ17）放到这里也认得出、写明去哪导
    const newTables = await preview(csvOf(TABLE_IMPORT_COLUMNS.join(','), [['T691', '三楼', '4', '', '', '', '']]));
    expect((newTables.body as unknown as { error: { code: string } }).error.code).toBe('IMPORT_KIND_TABLES');
    expect((await preview([TABLE_PRICE_HEAD, '合成认表,三楼,R690,,,,'].join('\r\n'))).body.kind).toBe('tablePrices');
    expect((await preview(['房型,总数,收费参考,费用备注,区域,CRM模块,房间备注,其他备注', '合成台账房,1间,,,SPA,,"S690（1间）",'].join('\r\n'))).body.kind).toBe('ledger');
    const bad = await preview('名字,数量\r\n甲,1');
    expect(bad.status).toBe(422);
    expect((bad.body as unknown as { error: { code: string } }).error.code).toBe('IMPORT_KIND');
  });
});

test('房间列表：房态页的页签（大类）与区域', async ({ step }) => {
  const cats = async () =>
    Object.fromEntries(
      (await ctx.sql<{ name: string; groupName: string; crmModule: string }[]>`SELECT name, group_name, crm_module FROM room_categories WHERE name LIKE '合成%' AND deleted_at IS NULL`).map((c) => [
        c.name,
        c,
      ]),
    );
  const rows = [
    ['Z601', '合成SPA房', '三楼', '1', '梅园', 'Plum', '安静'],
    ['Z602', '合成足浴娱乐房', '3F', '2', '', '', ''],
    ['Z603', '合成茶室', '三层', '4', '', '', ''],
    ['Z604', '合成棋牌房', '二楼', '4', '', '', ''],
    ['Z605', '合成SPA房', '合成足浴区', '1', '', '', ''],
    ['Z607', '合成泰式房', '三楼', '2', '', '', ''],
    ['Z608', '合成按摩房', '三楼', '2', '', '', ''],
  ];
  const types = ['合成SPA房', '合成足浴娱乐房', '合成茶室', '合成棋牌房', '合成泰式房', '合成按摩房'];

  await step('新房型认页签（这些房间现在在的、名字对得上），认不出来的单独一个，可以选已有的、新建；「楼层与区域」不再问：表里写的、名字一样的照写，推测的不算', async () => {
    await ctx.sql`INSERT INTO zones (floor_id, name) SELECT id, n FROM floors, unnest(ARRAY['合成SPA区', '合成足浴区']) AS n WHERE code = 'L3'`;
    // 先建一个页签「合成按摩区」：两个房型新建同一个页签名
    const first = csvOf(ROOM_HEAD, [
      ['Z606', '合成按摩中式', '三楼', '1', '', '', ''],
      ['Z607', '合成按摩泰式', '三楼', '1', '', '', ''],
    ]);
    const made = await writeRooms(first, {
      confirmNew: ['合成按摩中式', '合成按摩泰式'],
      tabs: [
        { key: '合成按摩中式', tab: '合成按摩区' },
        { key: '合成按摩泰式', tab: '合成按摩区' },
      ],
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await cats())['合成按摩中式']).toMatchObject({ groupName: '合成按摩区', crmModule: '房态中心' });

    const csv = csvOf(ROOM_HEAD, rows);
    const p = await preview(csv);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    if (p.body.kind !== 'rooms') throw new Error(p.body.kind);
    expect(p.body.rooms.issues).toEqual([]);
    expect(p.body.tabOptions.find((o) => o.name === '合成按摩区')).toEqual({ name: '合成按摩区', department: 'kangmei', types: ['合成按摩中式', '合成按摩泰式'] });
    const g = Object.fromEntries(p.body.tabs.map((x) => [x.type, x]));
    expect(Object.keys(g).sort()).toEqual([...types].sort());
    expect(g['合成按摩房']).toMatchObject({ tab: '合成按摩区', how: 'name', isNew: true });
    expect(g['合成泰式房']).toMatchObject({ tab: '合成按摩区', how: 'rooms', rooms: ['Z607'] });
    expect(g['合成茶室']).toMatchObject({ tab: null, how: null });

    // 原来的页面带「楼层与区域」的选择（结果待确认的旧请求）：照旧认，没选完拒绝
    const old = await writeRooms(csv, { confirmNew: types, zones: [] });
    expect(old.status).toBe(422);
    expect(JSON.stringify(old.body)).toContain('ZONE_CHOICE_REQUIRED');
    expect(await space('Z601')).toBeUndefined();

    const key = randomUUID();
    const tabs = [
      { key: '合成茶室', tab: '合成休闲区' },
      { key: '合成棋牌房', tab: '合成休闲区' },
      { key: '合成spa房', tab: '' },
    ];
    const r = await writeRooms(csv, { confirmNew: types, tabs }, key);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.import).toMatchObject({ createdTypes: 6, createdRooms: 6 });
    const c = await cats();
    expect(c['合成SPA房']!.groupName).toBe('');
    expect(c['合成茶室']!.groupName).toBe('合成休闲区');
    expect(c['合成棋牌房']!.groupName).toBe('合成休闲区');
    // 放进已有的页签：板块跟着那一页
    expect(c['合成按摩房']).toMatchObject({ groupName: '合成按摩区', crmModule: '康美养生' });
    expect(c['合成泰式房']).toMatchObject({ groupName: '合成按摩区', crmModule: '康美养生' });
    // 「楼层与区域」：名字一样的（合成SPA房 ↔ 合成SPA区）、表里写的照写；推测的（合成足浴娱乐房 ⊃ 合成足浴区）不算；已有的房间不动
    expect(await space('Z601')).toMatchObject({ floor: 'L3', zone: '合成SPA区', displayName: '梅园', nameEn: 'Plum', note: '安静', businessType: 'SPA' });
    expect(await space('Z602')).toMatchObject({ floor: 'L3', zone: null });
    expect(await space('Z603')).toMatchObject({ floor: 'L3', zone: null });
    expect(await space('Z604')).toMatchObject({ floor: 'L2', zone: null });
    expect(await space('Z605')).toMatchObject({ floor: 'L3', zone: '合成足浴区' });
    expect(await space('Z607')).toMatchObject({ zone: null });
    // 房态页：同一个大类合成一个页签
    const board = await api<{ categories: { name: string; group: string }[] }>(ctx.app, ctx.owner, 'GET', '/api/room-center');
    expect(board.status).toBe(200);
    expect(
      board.body.categories
        .filter((x) => x.group === '合成按摩区')
        .map((x) => x.name)
        .sort(),
    ).toEqual(['合成按摩中式', '合成按摩房', '合成按摩泰式', '合成泰式房'].sort());
    // 同一编号原样重提：不再写
    const again = await writeRooms(csv, { confirmNew: types, tabs }, key);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
  });
  await step('再导一次：已有的房型照现在的页签；改页签记「大类」更新；改了名称的记「更新」；空着的选填不改；已有房间的区域不动', async () => {
    const csv = csvOf(ROOM_HEAD, [['Z601', '合成SPA房', '三楼', '1', '兰园', '', ''], ...rows.slice(1)]);
    const p = await preview(csv);
    if (p.body.kind !== 'rooms') throw new Error(p.body.kind);
    const g = Object.fromEntries(p.body.tabs.map((x) => [x.type, x]));
    expect(g['合成棋牌房']).toMatchObject({ tab: '合成休闲区', how: 'current', isNew: false });
    expect(g['合成SPA房']).toMatchObject({ tab: '合成SPA房', how: 'current' });
    const spa = p.body.rooms.rows.find((x) => x.name === '合成SPA房')!;
    expect(spa.change).toBe('updated');
    expect(spa.rooms.find((x) => x.code === 'Z601')!.changes).toContain('名称');
    expect(p.body.rooms.rows.find((x) => x.name === '合成棋牌房')!.change).toBe('unchanged');
    const r = await writeRooms(csv, { tabs: [{ key: '合成棋牌房', tab: '合成按摩区' }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await cats())['合成棋牌房']!.groupName).toBe('合成按摩区');
    expect((await cats())['合成茶室']!.groupName).toBe('合成休闲区');
    expect(await space('Z601')).toMatchObject({ displayName: '兰园', nameEn: 'Plum', note: '安静', zone: '合成SPA区' });
    expect(await space('Z602')).toMatchObject({ zone: null });
    expect(await space('Z604')).toMatchObject({ zone: null });
  });
});

describe('房间列表：客房', () => {
  it('客房那几间建客房房间，房价用「房间 → 客房」里同名的；没有这个房型的只建空间、写明', async () => {
    expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/rooms/rules', { enabled: true, checkoutMinute: 720, lateFullMinute: 1080, hourlyGraceMinutes: 15, defaultDeposit: 0 })).status).toBe(200);
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/rooms/types', { name: '合成客房', kind: 'daily', price: 59900 })).status).toBe(200);
    const csv = csvOf(ROOM_HEAD, [
      ['G901', '合成客房', '三楼', '2', '', '', ''],
      ['G902', '合成客房', '三楼', '2', '', '', ''],
      ['G903', '合成客房B', '三楼', '2', '', '', ''],
    ]);
    const p = await preview(csv);
    if (p.body.kind !== 'rooms') throw new Error(p.body.kind);
    expect(p.body.notices.join('；')).toContain('「房间 → 客房」里还没有「合成客房B」');
    const r = await writeRooms(csv, {
      confirmNew: ['合成客房', '合成客房B'],
      zones: [
        { key: '合成客房@L3', newZone: '合成客房区' },
        { key: '合成客房B@L3', newZone: '合成客房区' },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.hotel).toMatchObject({ created: ['G901', 'G902'], removed: [] });
    expect(r.body.hotel!.blocked.join('；')).toContain('合成客房B');
    const hotel = await ctx.sql<{ roomNo: string; type: string; price: number; space: string }[]>`
      SELECT r.room_no, t.name AS type, t.price, s.code AS space FROM rooms r JOIN room_types t ON t.id = r.room_type_id JOIN spaces s ON s.id = r.space_id ORDER BY r.room_no`;
    expect(hotel.map((h) => [h.roomNo, h.type, Number(h.price), h.space])).toEqual([
      ['G901', '合成客房', 59900, 'G901'],
      ['G902', '合成客房', 59900, 'G902'],
    ]);
    expect(await space('G903')).toMatchObject({ businessType: '客房', zone: '合成客房区' });
    // 两组新建同一个区域：只建一个
    expect((await ctx.sql`SELECT 1 FROM zones WHERE name = '合成客房区'`).length).toBe(1);
  });
});

test('娱乐设备不再收（FJ25）', async ({ step }) => {
  const old = csvOf(DEVICE_HEAD, [['', 'PS5 一号', '', '', '合成旧设备', '', 'PS81', '三楼', '', '', '']]);
  await step('预览、新的导入都拒绝，写明改导《台位与价格》；什么都不写', async () => {
    // 拦的缺陷：第 4 批去掉《娱乐设备》以后，旧表照样建出台位，或只报「认不出是哪张表」、门店不知道改导哪一张
    const p = await preview(old);
    expect(p.status).toBe(422);
    expect(errorOf(p.body)).toMatchObject({ code: 'IMPORT_KIND_RETIRED', message: expect.stringContaining('《台位与价格》') });
    const w = await writeDevices(old, {}, randomUUID(), ctx.owner, '娱乐设备.csv');
    expect(w.status).toBe(422);
    expect(errorOf(w.body).code).toBe('IMPORT_KIND_RETIRED');
    // 交到房间那一条也一样
    expect(errorOf((await writeRooms(old)).body).code).toBe('IMPORT_KIND_RETIRED');
    expect((await ctx.sql`SELECT 1 FROM spaces WHERE code = 'PS81'`).length).toBe(0);
    expect((await ctx.sql`SELECT 1 FROM room_type_imports WHERE file_name LIKE '娱乐设备：%'`).length).toBe(0);
  });
  await step('结果待确认的旧请求（改版以前发出、已经写成）原样重提：回原来的结果；同一编号换了内容的照旧拒绝', async () => {
    // 拦的缺陷：先按表头拒绝、不查操作编号——改版以前已经写成的那一次在页面上一直「结果待确认」，重提只得到「不再收」，查不回来
    const key = randomUUID();
    // 照改版以前的写法记一笔：导入记录、操作编号（摘要是解析后的请求去掉编号）
    const [imp] = await ctx.sql<{ id: string }[]>`
      INSERT INTO room_type_imports (mode, file_name, file_sha256, type_count, created_types, unchanged_types, created_rooms, updated_rooms, skipped_types, client_key, request_hash, created_by)
      VALUES ('overlay', '娱乐设备：娱乐设备.csv', ${'0'.repeat(64)}, 1, 1, 0, 1, 0, '{}', ${key}, '', ${ctx.ownerId}) RETURNING id`;
    const hash = hashRequest({ fileName: '娱乐设备.csv', csv: old, skipInvalid: false });
    await ctx.sql`INSERT INTO idempotency_keys (key, op_type, request_hash, ref_id, staff_id) VALUES (${key}, 'space_import', ${hash}, ${imp!.id}, ${ctx.ownerId})`;
    const again = await writeDevices(old, {}, key, ctx.owner, '娱乐设备.csv');
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body).toMatchObject({ importId: Number(imp!.id), replayed: true, created: [], updated: [] });
    const changed = await writeDevices(old, { skipInvalid: true }, key, ctx.owner, '娱乐设备.csv');
    expect(changed.status).toBe(409);
    expect(errorOf(changed.body).code).toBe('IDEMPOTENCY_CONFLICT');
    expect((await ctx.sql`SELECT 1 FROM spaces WHERE code = 'PS81'`).length).toBe(0);
  });
});

test('台位（《台位与价格》）：建台位、区域与提醒', async ({ step }) => {
  const tableCsv = (rows: string[][]) => [TABLE_PRICE_HEAD, ...rows.map((r) => r.join(','))].join('\r\n');
  const rows = [
    ['合成PS5', '三楼', 'PSO1、PS02', '', '', '', ''],
    ['合成VR', '三楼', 'Z601', '', '', '', ''],
  ];
  type TablePreview = Extract<SpaceImportPreview, { kind: 'tablePrices' }>;
  const tablePreview = async (csv: string, cookie = ctx.owner) => {
    const p = await preview(csv, cookie);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect(p.body.kind).toBe('tablePrices');
    return (p.body as TablePreview).devices;
  };

  await step('一个台位号一台，新台位名「类型 编码」；字母 O 提醒；台位号是房间的报错；没有「系统设置」权限设不了新台位', async () => {
    // 拦的缺陷：原来《娱乐设备》管的这几条（房间号当台位号、字母 O、设成台位要权限）换成《台位与价格》以后没人管
    const d = await tablePreview(tableCsv(rows));
    expect(d.rows.map((x) => [x.code, x.state, x.name])).toEqual([
      ['PSO1', 'new', '合成PS5 PSO1'],
      ['PS02', 'new', '合成PS5 PS02'],
    ]);
    expect(d.types).toEqual([{ name: '合成PS5', count: 2, isTable: false }]);
    expect(d.issues.map((i) => i.row)).toEqual([3]);
    expect(d.issues[0]!.message).toContain('台位号 Z601 在台账里已是「SPA」的房间');
    expect(d.notices.join('；')).toContain('字母 O：PSO1');
    expect(d.zones).toEqual([expect.objectContaining({ key: '合成PS5@L3', zoneId: null })]);

    await createStaff(ctx.sql, { username: 'boss', displayName: '店总', role: 'store_manager', password: PASSWORD, mustChangePassword: false });
    const boss = await login(ctx.app, 'boss');
    expect((await tablePreview(tableCsv(rows.slice(0, 1)), boss)).issues.map((i) => i.message).join('')).toContain('系统设置');
    expect((await preview(tableCsv(rows), ctx.clerk)).status).toBe(403);
  });
  await step('跳过有问题的行先导其余的；区域新建；新业态设成台位；同一编号重提不再写；已有台位的名称不改、停用的再导是「更新」', async () => {
    const csv = tableCsv(rows);
    const zones = [{ key: '合成PS5@L3', newZone: '合成电玩区' }];
    expect((await writeDevices(csv, { zones })).status).toBe(422);
    const key = randomUUID();
    const r = await writeDevices(csv, { zones, skipInvalid: true }, key);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ replayed: false, created: ['PSO1', 'PS02'], updated: [], newTypes: ['合成PS5'], pricing: { types: [], blocked: [] }, fees: [] });
    expect(await space('PSO1')).toMatchObject({ floor: 'L3', zone: '合成电玩区', displayName: '合成PS5 PSO1', businessType: '合成PS5' });
    expect(await space('PS02')).toMatchObject({ zone: '合成电玩区', displayName: '合成PS5 PS02' });
    const rules = (await api(ctx.app, ctx.owner, 'GET', '/api/admin/usage-rules')).body as UsageRules;
    expect(rules.leisureTypes).toContain('合成PS5');
    expect(rules.businessTypes).toContain('合成PS5');
    const imp = await ctx.sql<{ fileName: string; skippedTypes: string[] }[]>`SELECT file_name, skipped_types FROM room_type_imports ORDER BY id DESC LIMIT 1`;
    expect(imp[0]).toMatchObject({ fileName: '台位与价格：台位与价格.csv', skippedTypes: ['第 3 行（有问题，没写）'] });

    const again = await writeDevices(csv, { zones, skipInvalid: true }, key);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);

    // 再导一次：已经是台位了，那一层已有的台位在「合成电玩区」，认得出；停用了的记「更新」（启用），改过的名称照旧
    await ctx.sql`UPDATE spaces SET active = false, display_name = 'PS5 二号' WHERE code = 'PS02'`;
    const next = tableCsv([['合成PS5', '三楼', 'PS02', '', '', '', '']]);
    const p = await tablePreview(next);
    expect(p.zones[0]).toMatchObject({ zoneName: '合成电玩区', how: 'rooms' });
    expect(p.rows[0]).toMatchObject({ code: 'PS02', state: 'updated', changes: ['启用'], name: 'PS5 二号' });
    const r2 = await writeDevices(next, { zones: [] });
    expect(r2.status, JSON.stringify(r2.body)).toBe(201);
    expect(r2.body).toMatchObject({ created: [], updated: ['PS02'], newTypes: [] });
    expect(await space('PS02')).toMatchObject({ displayName: 'PS5 二号', zone: '合成电玩区' });
    expect((await ctx.sql<{ active: boolean }[]>`SELECT active FROM spaces WHERE code = 'PS02'`)[0]!.active).toBe(true);
  });
});
