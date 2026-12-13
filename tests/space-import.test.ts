// 空间台账「导入」一个入口认三张表（店主 2026-12-13，TZ3–TZ13，docs/SPACES.md 第 14 节）：
//   · 三张模版照门店的表（第一行填写须知、第二行表头），按表头认出是哪一张（八列房型台账也认）；
//   · 《房间列表》：区域认得出的照认（名字对得上 / 推测 / 这个房型已有的房间在的区），认不出来的要导入的人选——已有的、新建、先不分；
//     房间名称、英文名、描述写进空间；客房那几间建客房房间（房价用「客房 → 房型」里已有的，没有的写明）；
//   · 《桌台列表》：七列新表，不像包房的桌台类型建成普通桌台、提醒一句；
//   · 《娱乐设备》：一行一台建台位，新业态设成台位（要「系统设置」权限），区域同上，字母 O 与价目表对不上的提醒。
// 文件内容是合成样例。

import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DeviceImportResult, SpaceImportPreview, SpaceImportResult } from '../src/shared/space-import';
import type { TableImportResult } from '../src/shared/tables-import';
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

const preview = (csv: string, cookie = ctx.owner) => api<SpaceImportPreview>(ctx.app, cookie, 'POST', '/api/admin/spaces/import/preview', { fileName: '导入.csv', csv });
const writeRooms = (csv: string, body: Record<string, unknown> = {}, clientKey = randomUUID()) =>
  api<SpaceImportResult>(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/room-types/imports', { fileName: '房间列表.csv', csv, mode: 'overlay', confirmNew: [], clientKey, ...body });
const writeDevices = (csv: string, body: Record<string, unknown> = {}, clientKey = randomUUID(), cookie = ctx.owner) =>
  api<DeviceImportResult>(ctx.app, cookie, 'POST', '/api/admin/spaces/devices/imports', { fileName: '娱乐设备.csv', csv, clientKey, ...body });
const space = async (code: string) =>
  (
    await ctx.sql<{ floor: string; zone: string | null; displayName: string; nameEn: string; note: string; businessType: string }[]>`
      SELECT f.code AS floor, z.name AS zone, s.display_name, s.name_en, s.note, s.business_type
      FROM spaces s JOIN floors f ON f.id = s.floor_id LEFT JOIN zones z ON z.id = s.zone_id WHERE s.code = ${code}`
  )[0];
const zoneIdOf = async (floor: string, name: string) =>
  Number((await ctx.sql<{ id: number }[]>`SELECT z.id FROM zones z JOIN floors f ON f.id = z.floor_id WHERE f.code = ${floor} AND z.name = ${name}`)[0]!.id);

describe('模版与认表', () => {
  it('三张模版照门店的表：第一行填写须知、第二行表头；「下载模版」就是《房间列表》；没有权限的拒绝', async () => {
    const heads = {
      rooms: ['房号', '房间类型', '消费分区', '可容纳人数', '房间名称', '英文名', '房间描述'],
      tables: ['桌台号', '桌台类型', '消费分区', '标准用餐人数', '桌台名称', '英文名', '桌台描述'],
      devices: ['设备号', '设备名称', 'mac地址', '英文名', '设备类型', '设备分组', '位置号', '消费分区', '设备描述', '设备品牌', '型号'],
    };
    for (const [kind, head] of Object.entries(heads)) {
      const res = await ctx.app.inject({ method: 'GET', url: `/api/admin/spaces/import/template?kind=${kind}`, headers: { cookie: ctx.owner } });
      expect(res.statusCode).toBe(200);
      const sheet = readSheet({ xlsxBase64: res.rawPayload.toString('base64') }, { findHeader: (c) => c.includes(head[0]!) });
      expect(sheet.header).toEqual(head);
      expect(sheet.headerRow).toBe(2);
      expect(readSheet({ xlsxBase64: res.rawPayload.toString('base64') }).header[0]).toContain('填写须知');
    }
    const main = await ctx.app.inject({ method: 'GET', url: '/api/admin/spaces/room-types/template', headers: { cookie: ctx.owner } });
    expect(readSheet({ xlsxBase64: main.rawPayload.toString('base64') }, { findHeader: (c) => c.includes('房号') }).header).toEqual(heads.rooms);
    expect((await ctx.app.inject({ method: 'GET', url: '/api/admin/spaces/import/template?kind=devices', headers: { cookie: ctx.clerk } })).statusCode).toBe(403);
  });

  it('按表头认出是哪一张；认不出来的拒绝', async () => {
    expect((await preview(csvOf(ROOM_HEAD, [['Z690', '合成认表房', '三层', '2']]))).body.kind).toBe('rooms');
    expect((await preview(csvOf(TABLE_HEAD, [['T690', '散台', '三楼', '4']]))).body.kind).toBe('tables');
    expect((await preview(csvOf(DEVICE_HEAD, [['', '', '', '', '合成认表', '', 'R690', '三楼', '', '', '']]))).body.kind).toBe('devices');
    expect((await preview(['房型,总数,收费参考,费用备注,区域,CRM模块,房间备注,其他备注', '合成台账房,1间,,,SPA,,"S690（1间）",'].join('\r\n'))).body.kind).toBe('ledger');
    const bad = await preview('名字,数量\r\n甲,1');
    expect(bad.status).toBe(422);
    expect((bad.body as unknown as { error: { code: string } }).error.code).toBe('IMPORT_KIND');
  });
});

describe('房间列表：区域', () => {
  const rows = [
    ['Z601', '合成SPA房', '三楼', '1', '梅园', 'Plum', '安静'],
    ['Z602', '合成足浴娱乐房', '3F', '2', '', '', ''],
    ['Z603', '合成茶室', '三层', '4', '', '', ''],
    ['Z604', '合成棋牌房', '二楼', '4', '', '', ''],
    ['Z605', '合成SPA房', '合成足浴区', '1', '', '', ''],
  ];
  const types = ['合成SPA房', '合成足浴娱乐房', '合成茶室', '合成棋牌房'];

  it('认得出的照认（名字对得上、推测、表里写了区域），认不出来的要选；选已有的、新建、先不分都行；名称、英文名、描述写进空间；同一编号重提不再写', async () => {
    await ctx.sql`INSERT INTO zones (floor_id, name) SELECT id, n FROM floors, unnest(ARRAY['合成SPA区', '合成足浴区']) AS n WHERE code = 'L3'`;
    const csv = csvOf(ROOM_HEAD, rows);
    const p = await preview(csv);
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    if (p.body.kind !== 'rooms') throw new Error(p.body.kind);
    expect(p.body.rooms.issues).toEqual([]);
    const g = Object.fromEntries(p.body.zones.map((x) => [x.key, x]));
    expect(Object.keys(g).sort()).toEqual(['合成SPA房@L3', '合成棋牌房@L2', '合成茶室@L3', '合成足浴娱乐房@L3'].sort());
    expect(g['合成SPA房@L3']).toMatchObject({ zoneName: '合成SPA区', how: 'name', rooms: ['Z601'] });
    expect(g['合成足浴娱乐房@L3']).toMatchObject({ zoneName: '合成足浴区', how: 'guess' });
    expect(g['合成茶室@L3']).toMatchObject({ zoneId: null, how: null, suggestName: '合成茶室区' });
    expect(g['合成茶室@L3']!.options.map((o) => o.name).sort()).toEqual(['合成SPA区', '合成足浴区']);
    expect(g['合成棋牌房@L2']).toMatchObject({ zoneId: null, options: [], floorName: '二层' });

    // 带了选择、还有认不出来的没选：拒绝，什么都不写
    const missing = await writeRooms(csv, { confirmNew: types, zones: [] });
    expect(missing.status).toBe(422);
    expect(JSON.stringify(missing.body)).toContain('ZONE_CHOICE_REQUIRED');
    expect(await space('Z601')).toBeUndefined();
    // 选的区域不在这一层：拒绝
    const wrong = await writeRooms(csv, {
      confirmNew: types,
      zones: [
        { key: '合成棋牌房@L2', zoneId: await zoneIdOf('L3', '合成SPA区') },
        { key: '合成茶室@L3', later: true },
      ],
    });
    expect(wrong.status).toBe(409);

    const key = randomUUID();
    const zones = [
      { key: '合成茶室@L3', newZone: '合成茶室区' },
      { key: '合成棋牌房@L2', later: true },
    ];
    const r = await writeRooms(csv, { confirmNew: types, zones }, key);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.import).toMatchObject({ createdTypes: 4, createdRooms: 5 });
    expect(await space('Z601')).toMatchObject({ floor: 'L3', zone: '合成SPA区', displayName: '梅园', nameEn: 'Plum', note: '安静', businessType: 'SPA' });
    expect(await space('Z602')).toMatchObject({ floor: 'L3', zone: '合成足浴区' });
    expect(await space('Z603')).toMatchObject({ floor: 'L3', zone: '合成茶室区' });
    expect(await space('Z604')).toMatchObject({ floor: 'L2', zone: null });
    expect(await space('Z605')).toMatchObject({ floor: 'L3', zone: '合成足浴区' });
    expect((await ctx.sql`SELECT 1 FROM audit_logs WHERE action = 'space_zone_saved' AND detail->>'summary' LIKE '%合成茶室区%'`).length).toBe(1);
    // 同一编号原样重提：不再写
    const again = await writeRooms(csv, { confirmNew: types, zones }, key);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);
  });

  it('再导一次：已有房间在的区就是认出来的；先不分的已有房间区域不动；改了名称的记「更新」；空着的选填不改', async () => {
    const csv = csvOf(ROOM_HEAD, [['Z601', '合成SPA房', '三楼', '1', '兰园', '', ''], ...rows.slice(1)]);
    const p = await preview(csv);
    if (p.body.kind !== 'rooms') throw new Error(p.body.kind);
    const g = Object.fromEntries(p.body.zones.map((x) => [x.key, x]));
    expect(g['合成茶室@L3']).toMatchObject({ zoneName: '合成茶室区', how: 'rooms' });
    expect(g['合成棋牌房@L2']).toMatchObject({ zoneId: null });
    const spa = p.body.rooms.rows.find((x) => x.name === '合成SPA房')!;
    expect(spa.change).toBe('updated');
    expect(spa.rooms.find((x) => x.code === 'Z601')!.changes).toContain('名称');
    const r = await writeRooms(csv, {
      zones: [
        { key: '合成棋牌房@L2', later: true },
        { key: '合成足浴娱乐房@L3', later: true },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await space('Z601')).toMatchObject({ displayName: '兰园', nameEn: 'Plum', note: '安静' });
    expect(await space('Z602')).toMatchObject({ zone: '合成足浴区' });
    expect(await space('Z604')).toMatchObject({ zone: null });
  });
});

describe('房间列表：客房', () => {
  it('客房那几间建客房房间，房价用「客房 → 房型」里同名的；没有这个房型的只建空间、写明', async () => {
    expect((await api(ctx.app, ctx.owner, 'PUT', '/api/admin/rooms/rules', { enabled: true, checkoutMinute: 720, lateFullMinute: 1080, hourlyGraceMinutes: 15, defaultDeposit: 0 })).status).toBe(200);
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/rooms/types', { name: '合成客房', kind: 'daily', price: 59900 })).status).toBe(200);
    const csv = csvOf(ROOM_HEAD, [
      ['G901', '合成客房', '三楼', '2', '', '', ''],
      ['G902', '合成客房', '三楼', '2', '', '', ''],
      ['G903', '合成客房B', '三楼', '2', '', '', ''],
    ]);
    const p = await preview(csv);
    if (p.body.kind !== 'rooms') throw new Error(p.body.kind);
    expect(p.body.notices.join('；')).toContain('「客房 → 房型」里还没有「合成客房B」');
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

describe('桌台列表', () => {
  it('七列新表：不像包房的类型建成普通桌台、提醒一句；带「包」字又对不上房型的报错；选填三列不存', async () => {
    const withBad = csvOf(TABLE_HEAD, [
      ['T801', '自助餐台', '三楼', '2', '', '', ''],
      ['T802', '散台', '三楼', '4', '梅园', 'Plum', '靠窗'],
      ['T803', '豪华包', '三楼', '8', '', '', ''],
    ]);
    const p = await preview(withBad);
    if (p.body.kind !== 'tables') throw new Error(p.body.kind);
    expect(p.body.tables.issues).toEqual([{ row: 5, message: expect.stringContaining('不认识') }]);
    expect(p.body.tables.notices.join('')).toContain('「自助餐台」');
    const csv = csvOf(TABLE_HEAD, [
      ['T801', '自助餐台', '三楼', '2', '', '', ''],
      ['T802', '散台', '三楼', '4', '梅园', 'Plum', '靠窗'],
    ]);
    const r = await api<TableImportResult>(ctx.app, ctx.owner, 'POST', '/api/admin/dining/tables/import', { fileName: '桌台列表.csv', csv });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ created: 2, newZones: ['三楼'] });
    const t = await ctx.sql<
      { name: string; area: string; seats: number; roomTypeId: number | null }[]
    >`SELECT name, area, seats, room_type_id FROM dining_tables WHERE name IN ('T801', 'T802') ORDER BY name`;
    expect(t.map((x) => [x.name, x.area, x.seats, x.roomTypeId])).toEqual([
      ['T801', '三楼', 2, null],
      ['T802', '三楼', 4, null],
    ]);
  });
});

describe('娱乐设备', () => {
  const rows = [
    ['', 'PS5 一号', '', 'PS5 One', '合成PS5', '', 'PSO1', '三楼', '电视旁', '', ''],
    ['X1', '', '', '', '合成PS5', '', 'PS02', '三楼', '', '', ''],
    ['', '', '', '', '合成PS5', '', '', '三楼', '', '', ''],
    ['', '', '', '', '合成PS5', '', 'Z601', '三楼', '', '', ''],
  ];

  it('一行一台：位置号就是编码；字母 O、价目表没有这一行提醒；位置号是房间的、没填的报错；没有「系统设置」权限设不了新台位', async () => {
    const p = await preview(csvOf(DEVICE_HEAD, rows));
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    if (p.body.kind !== 'devices') throw new Error(p.body.kind);
    const d = p.body.devices;
    expect(d.rows.map((x) => [x.code, x.state, x.name])).toEqual([
      ['PSO1', 'new', 'PS5 一号'],
      ['PS02', 'new', '合成PS5 PS02'],
    ]);
    expect(d.types).toEqual([{ name: '合成PS5', count: 2, isTable: false, priced: false }]);
    expect(d.issues.map((i) => i.row)).toEqual([5, 6]);
    expect(d.issues[1]!.message).toContain('已是「SPA」的房间');
    expect(d.notices.join('；')).toContain('字母 O：PSO1');
    expect(d.notices.join('；')).toContain('价目表「娱乐价格」里没有「合成PS5」');
    expect(d.zones).toEqual([expect.objectContaining({ key: '合成PS5@L3', zoneId: null })]);

    await createStaff(ctx.sql, { username: 'boss', displayName: '店总', role: 'store_manager', password: PASSWORD, mustChangePassword: false });
    const boss = await login(ctx.app, 'boss');
    const denied = await preview(csvOf(DEVICE_HEAD, rows.slice(0, 2)), boss);
    if (denied.body.kind !== 'devices') throw new Error(denied.body.kind);
    expect(denied.body.devices.issues.map((i) => i.message).join('')).toContain('系统设置');
    expect((await preview(csvOf(DEVICE_HEAD, rows), ctx.clerk)).status).toBe(403);
  });

  it('跳过有问题的行先导其余的；区域新建；新业态设成台位；同一编号重提不再写；再导一次改名称是「更新」', async () => {
    const csv = csvOf(DEVICE_HEAD, rows);
    const zones = [{ key: '合成PS5@L3', newZone: '合成电玩区' }];
    expect((await writeDevices(csv, { zones })).status).toBe(422);
    const key = randomUUID();
    const r = await writeDevices(csv, { zones, skipInvalid: true }, key);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ replayed: false, created: ['PSO1', 'PS02'], updated: [], newTypes: ['合成PS5'], pricing: { types: [], blocked: [] } });
    expect(await space('PSO1')).toMatchObject({ floor: 'L3', zone: '合成电玩区', displayName: 'PS5 一号', nameEn: 'PS5 One', note: '电视旁', businessType: '合成PS5' });
    expect(await space('PS02')).toMatchObject({ zone: '合成电玩区', displayName: '合成PS5 PS02' });
    const rules = (await api(ctx.app, ctx.owner, 'GET', '/api/admin/usage-rules')).body as UsageRules;
    expect(rules.leisureTypes).toContain('合成PS5');
    expect(rules.businessTypes).toContain('合成PS5');
    const imp = await ctx.sql<{ fileName: string; skippedTypes: string[] }[]>`SELECT file_name, skipped_types FROM room_type_imports ORDER BY id DESC LIMIT 1`;
    expect(imp[0]).toMatchObject({ fileName: '娱乐设备：娱乐设备.csv', skippedTypes: ['第 5 行（有问题，没写）', '第 6 行（有问题，没写）'] });

    const again = await writeDevices(csv, { zones, skipInvalid: true }, key);
    expect(again.status).toBe(200);
    expect(again.body.replayed).toBe(true);

    // 再导一次：已经是台位了，那一层已有的台位在「合成电玩区」，认得出；改了名称的记「更新」
    const next = csvOf(DEVICE_HEAD, [['', 'PS5 二号', '', '', '合成PS5', '', 'PS02', '三楼', '', '', '']]);
    const p = await preview(next);
    if (p.body.kind !== 'devices') throw new Error(p.body.kind);
    expect(p.body.devices.zones[0]).toMatchObject({ zoneName: '合成电玩区', how: 'rooms' });
    expect(p.body.devices.rows[0]).toMatchObject({ code: 'PS02', state: 'updated', changes: ['名称'] });
    const r2 = await writeDevices(next, { zones: [] });
    expect(r2.status, JSON.stringify(r2.body)).toBe(201);
    expect(r2.body).toMatchObject({ created: [], updated: ['PS02'], newTypes: [] });
    expect(await space('PS02')).toMatchObject({ displayName: 'PS5 二号', zone: '合成电玩区' });
  });
});
