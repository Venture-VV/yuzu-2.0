// 空间台账「导入」一个入口认两张表（店主 2026-12-13，TZ3–TZ13，docs/SPACES.md 第 14 节；读法在 @shared/space-import）：
//   · 预览 POST /api/admin/spaces/import/preview：按表头认出是《房间列表》《娱乐设备》还是八列的房型台账，各回各的预览（只读）；
//   · 《房间列表》与八列房型台账写入同一条路（POST /api/admin/spaces/room-types/imports，room-types.ts 的 applyRoomTypeImport：
//     操作编号 → 台账咨询锁 → 房型咨询锁 → 要改的空间 id 升序 FOR UPDATE）。《房间列表》一行一间，按「房间类型」合成房型行
//     （几人间照可容纳人数），房型上的收费参考等五样不改（keepFields）；每个房型放进房态页哪个页签（大类）照认出来的或导入的人选的
//     （space-import-tabs.ts，TZ15）；楼层照消费分区，「楼层与区域」不再问（表里写的、这个房型在那一层已有房间的、名字一样的，都没有的
//     已有房间不动、新房间不分区，space-import-zones.ts）；房间名称、英文名、房间描述写进空间（空着的已有房间不改）。客房那几间提交以后
//     另起一个事务建客房房间（room-hotel-sync.ts，TZ5）；
//   · 《娱乐设备》写入走 space-device-import.ts；
//   · 《桌台列表》店主 2026-12-13（第三次，TZ16）起不在这里导：「餐饮 → 桌台」的「批量导入」本来就有（tables-import.ts，
//     模板、预览、两种写入方式都在那里），认出来的拒绝（IMPORT_KIND_TABLES），告诉导入的人去那里导；
//   · 模版下载 GET /api/admin/spaces/import/template?kind=rooms|devices（照店主给的表原样），原来的
//     GET /api/admin/spaces/room-types/template 也给《房间列表》（「下载模版」就是这张）。

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DEFAULT_ROOM_TYPE_MODULE, labelOfCapacity, normalizeRoomTypeHeader, type RoomTypeRow } from '@shared/room-types';
import {
  DEVICE_COLUMNS,
  DEVICE_NOTES,
  ROOM_LIST_COLUMNS,
  ROOM_LIST_NOTES,
  SPACE_TEMPLATE_FILES,
  isTableListHeader,
  parseRoomList,
  spaceImportKindOf,
  type HotelImportResult,
  type SpaceImportKind,
  type SpaceImportPreview,
  type SpaceImportResult,
  type RoomTabOption,
  type SpaceTabGroup,
} from '@shared/space-import';
import { isLobbyBusinessType, looksNotLobby } from '@shared/room-center';
import { MAX_BUSINESS_TYPE, ROOM_BUSINESS_TYPE, SPACE_BUSINESS_TYPES, TECHNICIAN_BUSINESS_TYPES } from '@shared/spaces';
import type { Db } from '../db';
import { guardAny } from '../auth/guard';
import type { Actor, Deps } from '../lib/context';
import { attachment } from '../lib/csv';
import { AppError, unprocessable } from '../lib/errors';
import { listTemplate } from '../lib/list-template';
import { readSheet, type Sheet } from '../lib/sheet-read';
import { currentStoreId } from '../lib/store-context';
import { parse } from '../lib/validate';
import { applyRoomTypeImport, plan as planLedger, planRows, previewOfPlan, type Plan, type State } from './room-types';
import { syncHotelRoomsFromImport } from './room-hotel-sync';
import { loadRoomRules } from './rooms';
import { loadRoomCenterRules } from './room-center-fees';
import { applyTabChoices, tabGroupsOf, tabOptionsOf, type TabChoices } from './space-import-tabs';
import { createChosenZones, loadFloorsZones, newZoneKey, nextZoneOf, resolveArea, zoneGroupsOf, zoneTargetsOf, type FloorRow, type ZoneChoices } from './space-import-zones';
import { previewDevices, registerDeviceImportRoutes } from './space-device-import';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const FileInput = z
  .object({
    fileName: z.string('请选择文件').trim().min(1, '请选择文件').max(200, '文件名太长'),
    csv: z.string().max(2_000_000, '文件太大，请分批导入').optional(),
    xlsxBase64: z.string().max(2_800_000, '文件太大，请分批导入').optional(),
  })
  .refine((f) => !!f.csv !== !!f.xlsxBase64, { message: '请选择一个 Excel 或 CSV 文件', path: ['xlsxBase64'] });
type FileInput = z.infer<typeof FileInput>;

/** 八列房型台账的表头（别名照 @shared/room-types）：有「房型」这一列就按它读，缺了哪几列由房型台账自己报 */
const isLedgerHeader = (cells: readonly string[]) => cells.map(normalizeRoomTypeHeader).includes('房型');

/** 读文件，按表头认出是哪一张（前 10 行里找表头：两张表第一行是填写须知）；两张表的表头先认，再认房型台账。
 * 《桌台列表》也找得到表头，但不在这里导（TZ16）：拒绝，告诉导入的人去「餐饮 → 桌台」的「批量导入」 */
export function readSpaceSheet(f: { csv?: string; xlsxBase64?: string }): { sheet: Sheet; kind: SpaceImportKind } {
  const sheet = readSheet(f, { findHeader: (cells) => spaceImportKindOf(cells) !== null || isTableListHeader(cells) || isLedgerHeader(cells), headerScan: 10, anySheet: true });
  if (spaceImportKindOf(sheet.header) === null && isTableListHeader(sheet.header))
    throw unprocessable('IMPORT_KIND_TABLES', '这是《桌台列表》：桌台在「餐饮 → 桌台」点「批量导入」导（下载模板、预览、两种写入方式都在那里），空间台账只导房间与娱乐设备');
  const kind = spaceImportKindOf(sheet.header) ?? (isLedgerHeader(sheet.header) ? 'ledger' : null);
  if (!kind) throw unprocessable('IMPORT_KIND', '认不出是哪一张表：请用「下载模版」的《房间列表》，或《娱乐设备》（第一行填写须知、第二行表头），也认八列的房型台账');
  return { sheet, kind };
}

// ───────────────────────── 房间列表 → 房型与房间 ─────────────────────────

/** 新房间的业态（TZ7）：这个房型已有房间的照它们，名字里含常用业态的用它（取最长的），否则名字去掉「房」 */
function businessTypeOfList(row: RoomTypeRow, state: State): string {
  const cat = state.all.find((c) => c.name.toLowerCase() === row.name.toLowerCase());
  // 店主 2026-12-15 需求 3：房型名带电竞、虫洞、娱乐这类字眼的不照着休息大厅（以前导错成休息大厅的房间不再往下传）
  const fits = (t: string) => !(looksNotLobby(row.name) && isLobbyBusinessType(t));
  if (cat) {
    const mine = state.rooms
      .filter((r) => r.active && state.typeOf(r)?.id === cat.id)
      .map((r) => r.businessType)
      .filter(fits);
    if (mine.length) return mine.sort((a, b) => mine.filter((x) => x === b).length - mine.filter((x) => x === a).length)[0]!;
    if (cat.businessTypes[0] && fits(cat.businessTypes[0])) return cat.businessTypes[0];
  }
  const upper = row.name.toUpperCase();
  const known = [...new Set<string>([...SPACE_BUSINESS_TYPES, ...TECHNICIAN_BUSINESS_TYPES])];
  const hit = known.filter((t) => upper.includes(t.toUpperCase())).sort((a, b) => b.length - a.length)[0];
  return hit ?? [...(row.name.replace(/(包房|房间|房|间)$/, '') || row.name)].slice(0, MAX_BUSINESS_TYPE).join('');
}

type RoomListPlan = Plan & { tabGroups: SpaceTabGroup[]; tabOptions: RoomTabOption[]; notices: string[] };

/**
 * 《房间列表》→ 导入计划（预览、导入共用；导入时在锁里算）。choices 为 undefined 是预览。
 * 页签（大类）、板块要改的记进房型的 changes；楼层与区域、名称、英文名、描述要改的记进每间的 changes（导入时一起锁住），写在 finish 里。
 * choices.zones 只有 TZ15 以前的页面带（结果待确认的旧请求原样重提）：带了照旧按选的写、没选完拒绝；不带的「楼层与区域」不问，推测的不算
 */
export async function planRoomList(db: Db, sheet: Sheet, choices: { zones?: ZoneChoices; tabs?: TabChoices } | undefined): Promise<RoomListPlan> {
  const parsed = parseRoomList(sheet.header, sheet.rows);
  const { floors, zones } = await loadFloorsZones(db);
  const issues = [...parsed.issues];
  const dropped = new Set(parsed.issues.map((i) => i.row));
  type Line = (typeof parsed.rows)[number] & { floor: FloorRow; zoneId: number | null };
  const lines: Line[] = [];
  for (const r of parsed.rows) {
    const at = resolveArea(r.area, floors, zones);
    if ('error' in at) {
      issues.push({ row: r.row, message: at.error });
      dropped.add(r.row);
      continue;
    }
    lines.push({ ...r, floor: at.floor, zoneId: at.zone?.id ?? null });
  }
  // 按房间类型合成房型行（名字不分大小写，用第一次写的），一组几人间照可容纳人数
  const types = new Map<string, { name: string; lines: Line[] }>();
  for (const l of lines) {
    const k = l.type.toLowerCase();
    if (!types.has(k)) types.set(k, { name: l.type, lines: [] });
    types.get(k)!.lines.push(l);
  }
  const typeRows: RoomTypeRow[] = [...types.values()].map((t) => {
    const byCap = new Map<number, string[]>();
    for (const l of t.lines) byCap.set(l.capacity, [...(byCap.get(l.capacity) ?? []), l.code]);
    return {
      row: t.lines[0]!.row,
      name: t.name,
      total: t.lines.length,
      feeRef: '',
      feeNote: '',
      area: '',
      module: DEFAULT_ROOM_TYPE_MODULE,
      groups: [...byCap].map(([capacity, rooms]) => ({ label: labelOfCapacity(capacity), capacity, rooms, skipped: [] })),
      otherNote: '',
    };
  });
  const lineOf = new Map(lines.map((l) => [l.code, l]));
  const p = await planRows(db, { rows: typeRows, issues: [] }, sheet.sha256, {
    keepFields: true,
    floorOf: (_row, code) => lineOf.get(code)?.floor.code ?? null,
    businessTypeOf: businessTypeOfList,
  });
  const state = p.state;

  // 已有的空间现在的楼层、区域、名称（roomOf 也认床位号）
  const ids = [...new Set(lines.map((l) => state.roomOf(l.code)).flatMap((r) => (r ? [Number(r.id)] : [])))];
  const current = new Map(
    (ids.length
      ? await db<{ id: number; floorId: number; zoneId: number | null; displayName: string; nameEn: string; note: string }[]>`
          SELECT id, floor_id, zone_id, display_name, name_en, note FROM spaces WHERE id IN ${db(ids)}`
      : []
    ).map((x) => [Number(x.id), { ...x, floorId: Number(x.floorId), zoneId: x.zoneId === null ? null : Number(x.zoneId) }]),
  );
  // 每个空间现在的区域（认「这个房型已有的房间在哪个区」）
  const zoneOfSpace = new Map(
    (await db<{ id: number; zoneId: number }[]>`SELECT id, zone_id FROM spaces WHERE store_id = ${currentStoreId()} AND active AND zone_id IS NOT NULL`).map((x) => [Number(x.id), Number(x.zoneId)]),
  );

  // 消费分区写楼层的：按「房型@楼层」分组认区域（写了区域的不用认）
  const groupsIn: Parameters<typeof zoneGroupsOf>[0][number][] = [];
  for (const row of p.rows) {
    const cat = row.category;
    const byFloor = new Map<number, Line[]>();
    for (const x of row.rooms) {
      const l = lineOf.get(x.code)!;
      if (l.zoneId === null) byFloor.set(l.floor.id, [...(byFloor.get(l.floor.id) ?? []), l]);
    }
    for (const [, ls] of byFloor) {
      const floor = ls[0]!.floor;
      const existingZones = cat ? state.rooms.filter((r) => r.active && r.floorCode === floor.code && state.typeOf(r)?.id === cat.id).flatMap((r) => zoneOfSpace.get(Number(r.id)) ?? []) : [];
      groupsIn.push({ type: row.name, floor, codes: ls.map((l) => l.code), existingZones });
    }
  }
  const zoneGroups = zoneGroupsOf(groupsIn, zones);
  const floorIdOf = (code: string) => floors.find((f) => f.code === code)!.id;
  // 页面不再问区域（TZ15）：推测的（足浴娱乐房 ⊃ 足浴区）没人核对，不算，那几组照「先不分」——已有房间区域不动，新房间不分区
  const asked = choices?.zones;
  const targets = zoneTargetsOf(asked === undefined ? zoneGroups.map((g) => (g.how === 'guess' ? { ...g, zoneId: null, zoneName: null, how: null } : g)) : zoneGroups, asked, zones, floorIdOf);
  const groupOf = new Map(zoneGroups.flatMap((g) => g.rooms.map((c) => [c, g.key] as const)));
  const targetOf = (l: Line) => (l.zoneId !== null ? ({ kind: 'zone', zoneId: l.zoneId } as const) : targets.get(groupOf.get(l.code)!)!);

  // 每间还要改的：楼层、区域、名称、英文名、描述（新房间建的时候就写，不算「改」）
  for (const row of p.rows) {
    for (const x of row.rooms) {
      const l = lineOf.get(x.code)!;
      x.floor = l.floor.code;
      const had = state.roomOf(x.code);
      const cur = had ? current.get(Number(had.id)) : undefined;
      if (!cur) continue;
      const extra: string[] = [];
      if (cur.floorId !== l.floor.id) extra.push('楼层');
      const next = nextZoneOf(targetOf(l), cur, l.floor.id);
      if (next === 'new' || next !== cur.zoneId) extra.push('区域');
      if (l.name !== null && l.name !== cur.displayName) extra.push('名称');
      if (l.nameEn !== null && l.nameEn !== cur.nameEn) extra.push('英文名');
      if (l.note !== null && l.note !== cur.note) extra.push('描述');
      if (!extra.length) continue;
      x.changes.push(...extra);
      if (row.change === 'unchanged') row.change = 'updated';
    }
  }

  // 客房那几间（业态「客房」）：「客房 → 房型」里没有同名房型、又还没有客房房间的，导入时只建空间（TZ5）
  const notices: string[] = [];
  const hotelLines = p.rows.flatMap((row) => row.rooms.filter((x) => (state.roomOf(x.code)?.businessType ?? row.businessType) === ROOM_BUSINESS_TYPE).map((x) => ({ code: x.code, type: row.name })));
  if (hotelLines.length) {
    if (!(await loadRoomRules(db)).enabled) notices.push(`客房功能没开：${hotelLines.map((h) => h.code).join('、')} 只建空间，不建客房房间（没有「客房」页签）`);
    else {
      const hotelTypes = await db<{ name: string }[]>`SELECT name FROM room_types WHERE store_id = ${currentStoreId()} AND active`;
      const hotelRooms = new Set((await db<{ roomNo: string }[]>`SELECT room_no FROM rooms WHERE store_id = ${currentStoreId()}`).map((r) => r.roomNo.toUpperCase()));
      const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
      const lacking = hotelLines.filter((h) => !hotelTypes.some((t) => norm(t.name) === norm(h.type)) && !hotelRooms.has(h.code));
      for (const type of new Set(lacking.map((h) => h.type)))
        notices.push(
          `「客房 → 房型」里还没有「${type}」：${lacking
            .filter((h) => h.type === type)
            .map((h) => h.code)
            .join('、')} 导入时只建空间，不建客房房间（房态「客房」页签上没有）。先在「客房 → 房型」里建好「${type}」、定好每晚房价，再导一次`,
        );
    }
  }

  const finish: Plan['finish'] = async (tx, actor: Actor, rows, ip) => {
    const written = rows.flatMap((row) => row.rooms.map((x) => lineOf.get(x.code)!));
    if (!written.length) return;
    const fresh = new Map<string, number>();
    const wantNew = written.flatMap((l) => {
      const t = targetOf(l);
      return t.kind === 'new' ? [{ floorId: l.floor.id, name: t.name }] : [];
    });
    if (wantNew.length) for (const [k, id] of await createChosenZones(tx, wantNew, actor, ip)) fresh.set(k, id);
    const codes = written.map((l) => l.code);
    const spaces = await tx<{ id: number; code: string; bedNo: string | null; floorId: number; zoneId: number | null; displayName: string; nameEn: string; note: string }[]>`
      SELECT id, code, bed_no, floor_id, zone_id, display_name, name_en, note FROM spaces
      WHERE store_id = ${currentStoreId()} AND (code IN ${tx(codes)} OR bed_no IN ${tx(codes)})`;
    for (const l of written) {
      const sp = spaces.find((s) => s.code === l.code) ?? spaces.find((s) => s.bedNo === l.code);
      if (!sp) continue;
      const t = targetOf(l);
      const cur = { floorId: Number(sp.floorId), zoneId: sp.zoneId === null ? null : Number(sp.zoneId) };
      const z0 = nextZoneOf(t, cur, l.floor.id);
      const zoneId = z0 === 'new' ? fresh.get(newZoneKey(l.floor.id, (t as { name: string }).name))! : z0;
      const name = l.name ?? sp.displayName;
      const nameEn = l.nameEn ?? sp.nameEn;
      const note = l.note ?? sp.note;
      if (cur.floorId === l.floor.id && cur.zoneId === zoneId && name === sp.displayName && nameEn === sp.nameEn && note === sp.note) continue;
      await tx`
        UPDATE spaces SET floor_id = ${l.floor.id}, zone_id = ${zoneId}, display_name = ${name}, name_en = ${nameEn}, note = ${note},
               version = version + 1, updated_at = now()
        WHERE id = ${sp.id}`;
    }
  };
  const hotelOf: Plan['hotelOf'] = (rows) =>
    new Map(rows.flatMap((row) => row.rooms.filter((x) => (state.roomOf(x.code)?.businessType ?? row.businessType) === ROOM_BUSINESS_TYPE).map((x) => [x.code, row.name] as const)));

  // 每个房型放进房态页哪个页签（大类）、板块跟着哪一页（TZ15）
  const rules = await loadRoomCenterRules(db);
  const tabOptions = tabOptionsOf(state, rules);
  const tabGroups = tabGroupsOf(p, tabOptions);
  const tabWrite = applyTabChoices(p, tabGroups, tabOptions, choices?.tabs, rules);

  return { ...p, issues: [...issues, ...p.issues], droppedLines: dropped, keepFields: true, finish, hotelOf, ...tabWrite, tabGroups, tabOptions, notices };
}

/** 写入时的计划：八列房型台账照原来的算，《房间列表》照上面；设备不走这条路（桌台在 readSpaceSheet 就拒绝了） */
async function planAny(db: Db, f: { csv?: string; xlsxBase64?: string }, choices: { zones?: ZoneChoices; tabs?: TabChoices } | undefined): Promise<Plan> {
  const { sheet, kind } = readSpaceSheet(f);
  if (kind === 'ledger') return planLedger(db, f);
  if (kind === 'rooms') return planRoomList(db, sheet, choices);
  throw unprocessable('IMPORT_KIND', '这是《娱乐设备》，不是房间：请重新选择文件、预览以后再导入');
}

export async function previewSpaceImport(deps: Deps, raw: unknown, actor: Actor): Promise<SpaceImportPreview> {
  const f = parse(FileInput, raw);
  const { sheet, kind } = readSpaceSheet(f);
  if (kind === 'ledger') return { kind, rooms: await previewOfPlan(deps, await planLedger(deps.sql, f), f.fileName) };
  if (kind === 'devices') return { kind, devices: await previewDevices(deps.sql, sheet, f.fileName, actor) };
  const p = await planRoomList(deps.sql, sheet, undefined);
  return { kind, rooms: await previewOfPlan(deps, p, f.fileName), tabs: p.tabGroups, tabOptions: p.tabOptions, notices: p.notices };
}

/** 房型台账、《房间列表》导入；《房间列表》里有客房的，提交以后建客房房间（没建成不影响已经写好的房间，写明原因） */
export async function applySpaceImport(deps: Deps, raw: unknown, actor: Actor, ip?: string): Promise<SpaceImportResult> {
  const r = await applyRoomTypeImport(deps, raw, actor, ip, planAny);
  let hotel: HotelImportResult | null = null;
  if (!r.replayed && r.hotel?.size) {
    try {
      hotel = await syncHotelRoomsFromImport(deps, { actor, ip }, { wanted: r.hotel, replace: r.mode === 'replace', fileName: r.fileName });
    } catch (e) {
      const why = e instanceof AppError ? e.message : '服务器出错';
      hotel = { created: [], updated: [], removed: [], blocked: [`客房房间没建（${why}）：房间已经导好了，原样再导一次，或到「客房 → 房间」里加`] };
    }
  }
  return { import: r.import, replayed: r.replayed, hotel };
}

type TemplateKind = 'rooms' | 'devices';
/** 两张模版（照门店的表；《桌台列表》的在「餐饮 → 桌台」）；按名字逐个写明，不按请求里的字拿对象上的方法 */
function templateOf(kind: TemplateKind): Buffer {
  switch (kind) {
    case 'devices':
      return listTemplate(DEVICE_COLUMNS, DEVICE_NOTES, 249);
    default:
      return listTemplate(ROOM_LIST_COLUMNS, ROOM_LIST_NOTES, 174);
  }
}
const TemplateQuery = z.object({ kind: z.enum(['rooms', 'devices'], '模版只有《房间列表》《娱乐设备》两张（《桌台列表》在「餐饮 → 桌台」的「批量导入」里下载）').default('rooms') });

export function registerSpaceImportRoutes(app: FastifyInstance, deps: Deps) {
  const admin = guardAny('settings.manage', 'catalog.manage');
  const bodyLimit = 4 * 1024 * 1024;
  const template = (kind: TemplateKind) => async (_req: unknown, reply: Parameters<typeof attachment>[0]) => {
    attachment(reply, SPACE_TEMPLATE_FILES[kind], XLSX_TYPE);
    return reply.send(templateOf(kind));
  };
  app.get('/api/admin/spaces/import/template', { preHandler: admin }, async (req, reply) => template(parse(TemplateQuery, req.query ?? {}).kind)(req, reply));
  // 原来的「下载模版」：店主 2026-12-13 起是《房间列表》（TZ3）
  app.get('/api/admin/spaces/room-types/template', { preHandler: admin }, template('rooms'));
  app.post('/api/admin/spaces/import/preview', { preHandler: admin, bodyLimit }, async (req) => previewSpaceImport(deps, req.body, req.actor));
  app.post('/api/admin/spaces/room-types/imports', { preHandler: admin, bodyLimit }, async (req, reply) => {
    const r = await applySpaceImport(deps, req.body, req.actor, req.ip);
    reply.code(r.replayed ? 200 : 201);
    return r;
  });
  registerDeviceImportRoutes(app, deps);
}
