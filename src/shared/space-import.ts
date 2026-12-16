// 空间台账「导入」认两张表（店主 2026-12-13，TZ3–TZ13，docs/SPACES.md 第 14 节）：选哪张都行，按表头认——
//   · 《房间列表》（房号、房间类型、消费分区、可容纳人数，选填：房间名称、英文名、房间描述）→ 房态的房间与房型（含客房）；「下载模版」就是这张；
//   · 《娱乐设备》（设备类型、位置号、消费分区，选填：设备号、设备名称、mac地址、英文名、设备分组、设备描述、设备品牌、型号）→ 休闲娱乐的台位；
//   · 原来八列的房型台账（房型、房间备注……，@shared/room-types）照样认。
// 店主 2026-12-13（第三次，TZ16）：《桌台列表》不在这里导——「餐饮 → 桌台」的「批量导入」本来就有，交给餐饮模块（@shared/tables-import）；
// 这里认出是《桌台列表》的只告诉导入的人去那里导（isTableListHeader）。
// 两张表照店主给的原样：第一行「填写须知」，第二行表头（深红底必填、深灰底选填，白字），下面一行一间。灰底的列选填，没填也能导（TZ4）。
// 消费分区（TZ6）：「三楼」「3楼」「三层」「3F」「L3」是楼层；不像楼层的要是「楼层与区域」里已有的区域。
// 房间、设备放哪个区域（TZ13）：先认表里写的区域，再认这个房型（设备类型）在那一层已有的房间所在的区域，再按名字对（SPA房 ↔ SPA区）；
// 认不出来的由导入的人选：已有的区域、新建一个区域（导入时建在那一层）、或先不分（导入以后在「楼层与区域」里再分）。
// 店主 2026-12-13（第二次，TZ15）：《房间列表》要导入的人选的「区域」是房态页上的页签（大类：SPA区、按摩区、足浴区、休息大厅、客房……），
// 不是「楼层与区域」：每个房型放进哪个页签——已有的房型照它现在的页签，新房型先认这些房间现在在哪个页签、再按名字对（按摩房 ↔ 按摩区），
// 认不出来的先单独一个页签，都可以改，也可以新建一个页签（大类）。「楼层与区域」不再问：表里写了区域的照写的，已有的房间区域不动，
// 新房间按这个房型在那一层已有房间的区域、名字一样的区域，都没有的不分区。《娱乐设备》的台位照旧选「楼层与区域」。
// 这里只看文件本身（页面与服务端共用）；与系统里已有的比对在服务端（space-import.ts、space-device-import.ts）。

import type { RoomTypeImportRecord, RoomTypePreview } from './room-types';
import { isRoomPriceHeader } from './room-price-sheet';
import { isTablePriceHeader, type TableFeePreview } from './table-price-sheet';
import { MAX_DISPLAY_NAME, MAX_NAME_EN, MAX_SPACE_NOTE, MAX_ZONE_NAME, SPACE_CODE_RE } from './spaces';

/** 《房间与房价》（prices，第 2 批 2f）：一行一个房型，带大类、板块、种类与收费（@shared/room-price-sheet） */
export type SpaceImportKind = 'ledger' | 'rooms' | 'devices' | 'prices' | 'tablePrices';

/** 表头比对：NFKC、去掉空格与星号（有的表在必填列上标 *），英文转大写 */
export const importHeadKey = (h: string): string =>
  h
    .normalize('NFKC')
    .replace(/[\s*＊]/g, '')
    .toUpperCase();

/** 一张模板的一列：名字、必填（深红底）还是选填（深灰底）、列宽 */
export interface ImportColumn {
  name: string;
  required: boolean;
  width: number;
}

/** 《房间列表导入模板》照原样（店主 2026-12-13 给的表） */
export const ROOM_LIST_COLUMNS: readonly ImportColumn[] = [
  { name: '房号', required: true, width: 20 },
  { name: '房间类型', required: true, width: 14 },
  { name: '消费分区', required: true, width: 14 },
  { name: '可容纳人数', required: true, width: 14 },
  { name: '房间名称', required: false, width: 14 },
  { name: '英文名', required: false, width: 14 },
  { name: '房间描述', required: false, width: 20 },
];
export const ROOM_LIST_NOTES =
  '填写须知：\n1、请勿修改表格结构\n2、红色字段为必填项，黑色字段为选填项\n3、房号：最多10位数字、字母，在本企业内不可重复\n4、房间类型：请填写“房间类型”添加的类型\n5、消费分区：请填写“消费分区”添加的区域\n6、可容纳人数：请填写正整数\n7、房间名称：最多10字，如梅园、兰园\n8、英文名：最多50字\n9、房间描述：最多100字';

/** 《娱乐设备导入模板》照原样（mac地址模板里标红，门店的表没填，导入不要求，TZ11） */
export const DEVICE_COLUMNS: readonly ImportColumn[] = [
  { name: '设备号', required: false, width: 20 },
  { name: '设备名称', required: false, width: 20 },
  { name: 'mac地址', required: true, width: 16 },
  { name: '英文名', required: false, width: 14 },
  { name: '设备类型', required: true, width: 20 },
  { name: '设备分组', required: false, width: 20 },
  { name: '位置号', required: true, width: 20 },
  { name: '消费分区', required: true, width: 14 },
  { name: '设备描述', required: false, width: 20 },
  { name: '设备品牌', required: false, width: 14 },
  { name: '型号', required: false, width: 14 },
];
export const DEVICE_NOTES =
  '填写须知：\n1、请勿修改表格结构\n2、红色字段为必填项，黑色字段为选填项\n3、设备号：最多10位数字、字母，在本企业内不可重复\n4、设备名称：最多10字，如电视01、结算机01\n5、mac地址：请填写设备的mac地址，不可重复\n6、英文名：最多50字\n7、设备类型：请填写“娱乐设备类型”的类型名称\n8、设备分组：请填写“娱乐设备分组”的分组名称，不填则默认为“默认分组”\n9、位置号：最多10位数字、字母，在本企业内不可和房号、桌号重复。\n10、消费分区：请填写“消费分区”添加的区域\n11、设备描述：最多100字\n12、设备品牌：最多50字\n13、型号：最多50字';

/** 下载的文件名（《桌台列表》的在「餐饮 → 桌台」，@shared/tables-import） */
export const SPACE_TEMPLATE_FILES: Record<'rooms' | 'devices', string> = {
  rooms: '房间列表导入模板.xlsx',
  devices: '娱乐设备导入模板.xlsx',
};

/** 一份最多几行 */
export const MAX_SPACE_IMPORT_ROWS = 1000;

/** 表头是哪一种（认不出为 null）：房间列表看「房号 + 房间类型」，设备看「设备类型 + 位置号 / 设备号」，八列房型台账看「房型 + 房间备注」，《房间与房价》看「房型 + 房间号」，《台位与价格》看「台位类型 + 台位号」 */
export function spaceImportKindOf(header: readonly string[]): SpaceImportKind | null {
  const h = new Set(header.map(importHeadKey));
  if (h.has('房号') && h.has('房间类型')) return 'rooms';
  if (h.has('设备类型') && (h.has('位置号') || h.has('设备号'))) return 'devices';
  if (h.has('房型') && h.has('房间备注')) return 'ledger';
  if (isRoomPriceHeader(header)) return 'prices';
  if (isTablePriceHeader(header)) return 'tablePrices';
  return null;
}

/** 是《桌台列表》（「桌台号 + 桌台类型」，2026-12-14 起的新模板「桌号 + 包房房型」）：空间台账不导，告诉导入的人去「餐饮 → 桌台」的「批量导入」（TZ16、TZ17） */
export function isTableListHeader(header: readonly string[]): boolean {
  const h = new Set(header.map(importHeadKey));
  return (h.has('桌台号') && h.has('桌台类型')) || (h.has('桌号') && h.has('包房房型'));
}

// ───────────────────────── 消费分区：楼层 ─────────────────────────

const CN_NUM: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 「三楼」「3楼」「三层」「3F」「F3」「L3」「3」→ 3；「十楼」「十二层」也认；不像楼层的为 null（B1 这类负楼层不认） */
export function floorNumberOf(text: string): number | null {
  const t = text.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
  const m = /^(?:L|F)?(\d{1,2}|[一二两三四五六七八九十]{1,3})(?:楼|层|F|楼层)?$/.exec(t);
  if (!m) return null;
  // 只写了数字（「3」）也算，写了字母前缀或楼 / 层后缀的更不用说
  const raw = m[1]!;
  if (/^\d+$/.test(raw)) return Number(raw) >= 1 ? Number(raw) : null;
  if (raw === '十') return 10;
  const ten = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(raw);
  if (ten) return (ten[1] ? CN_NUM[ten[1]]! : 1) * 10 + (ten[2] ? CN_NUM[ten[2]]! : 0);
  return raw.length === 1 ? (CN_NUM[raw] ?? null) : null;
}

// ───────────────────────── 区域：按名字对 ─────────────────────────

/** 名字去掉末尾的「区域、区、包房、包间、房间、房、间、室」，不分大小写、不管空格：SPA房、SPA区、spa 区 都是「SPA」 */
export function zoneStem(name: string): string {
  return name
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .toUpperCase()
    .replace(/(区域|区|包房|包间|房间|房|间|室)$/, '');
}

/**
 * 按名字给一个房型（设备类型）找区域：名字一样的（SPA房 ↔ SPA区）是「对得上」；只有一个区域的名字包含它、或被它包含的
 * （足浴娱乐房 ⊃ 足浴区）是「推测」，要导入的人核对；都没有为 null
 */
export function matchZoneByName<Z extends { name: string }>(typeName: string, zones: readonly Z[]): { zone: Z; how: 'name' | 'guess' } | null {
  const stem = zoneStem(typeName);
  if (!stem) return null;
  const same = zones.filter((z) => zoneStem(z.name) === stem);
  if (same.length === 1) return { zone: same[0]!, how: 'name' };
  if (same.length > 1) return null;
  const near = zones.filter((z) => {
    const s = zoneStem(z.name);
    return s.length > 0 && (stem.includes(s) || s.includes(stem));
  });
  return near.length === 1 ? { zone: near[0]!, how: 'guess' } : null;
}

/** 新建区域时页面先填的名字：房型名去掉末尾的「房、房间、包房、包间」加「区」（头疗房 → 头疗区，茶室 → 茶室区） */
export const suggestedZoneName = (typeName: string): string => {
  const t = typeName.normalize('NFKC').replace(/\s+/g, '');
  return [...`${t.replace(/(包房|包间|房间|房)$/, '') || t}区`].slice(0, MAX_ZONE_NAME).join('');
};

// ───────────────────────── 房间列表：解析 ─────────────────────────

export interface RoomListRow {
  /** 文件行号 */
  row: number;
  code: string;
  type: string;
  /** 消费分区原文 */
  area: string;
  /** 楼层号（消费分区像楼层时）；写的是区域名的为 null，由服务端按区域认楼层 */
  floorNo: number | null;
  capacity: number;
  /** 选填三列：空着为 null（已有的房间不改） */
  name: string | null;
  nameEn: string | null;
  note: string | null;
}

export interface SpaceImportIssue {
  row: number;
  message: string;
}

/** 选填的文字列：空着为 null，太长报错 */
function optionalText(v: string, label: string, max: number, problems: string[]): string | null {
  const t = v.replace(/\s*\n\s*/g, ' ').trim();
  if (!t) return null;
  if ([...t].length > max) problems.push(`${label}超过 ${max} 个字`);
  return t;
}

/** 编码（房号、位置号）：去空格、转大写；要是字母开头、2–8 位字母数字（空间编码的规矩） */
export function spaceCodeOf(raw: string): string {
  return raw.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
}

/** 人数：正整数 1–999；「2人」「2 位」「2.0」都认 */
export function capacityOf(raw: string): number | null {
  const t = raw
    .normalize('NFKC')
    .replace(/\s*(人|位|座)$/, '')
    .trim();
  if (!/^\d+(\.0+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isInteger(n) && n >= 1 && n <= 999 ? n : null;
}

/** 在表头里找一列（认几种写法），没有为 -1 */
export function columnOf(header: readonly string[], ...names: string[]): number {
  const keys = header.map(importHeadKey);
  for (const n of names) {
    const i = keys.indexOf(importHeadKey(n));
    if (i >= 0) return i;
  }
  return -1;
}

/**
 * 读《房间列表》：一行一间。有问题的行不算进来（issues 里写明第几行）——同一个房号写了两次的，第二次那行算有问题。
 * 房间类型最多 12 个字（房态的房型名），消费分区只看写没写（是楼层还是区域由服务端对）
 */
export function parseRoomList(header: readonly string[], rows: readonly { row: number; cells: readonly string[] }[]): { rows: RoomListRow[]; issues: SpaceImportIssue[] } {
  const col = {
    code: columnOf(header, '房号'),
    type: columnOf(header, '房间类型'),
    area: columnOf(header, '消费分区'),
    capacity: columnOf(header, '可容纳人数'),
    name: columnOf(header, '房间名称'),
    nameEn: columnOf(header, '英文名'),
    note: columnOf(header, '房间描述'),
  };
  const missing = ROOM_LIST_COLUMNS.filter((c) => c.required && col[ROOM_COL_KEY[c.name]!] < 0).map((c) => c.name);
  if (missing.length) return { rows: [], issues: [{ row: 1, message: `表头少了「${missing.join('」「')}」：请用「下载模版」的《房间列表》，第二行是表头` }] };
  const body = rows.filter((r) => r.cells.some((c) => c.trim()));
  if (body.length === 0) return { rows: [], issues: [{ row: 1, message: '表里只有表头，没有要导入的房间' }] };
  if (body.length > MAX_SPACE_IMPORT_ROWS) return { rows: [], issues: [{ row: 1, message: `一次最多导入 ${MAX_SPACE_IMPORT_ROWS} 间，这份有 ${body.length} 行，请分成几份` }] };
  const at = (cells: readonly string[], i: number) => (i >= 0 ? (cells[i] ?? '') : '').trim();
  const out: RoomListRow[] = [];
  const issues: SpaceImportIssue[] = [];
  const seen = new Map<string, number>();
  for (const r of body) {
    const problems: string[] = [];
    const code = spaceCodeOf(at(r.cells, col.code));
    const type = at(r.cells, col.type).replace(/\s*\n\s*/g, ' ');
    const area = at(r.cells, col.area).replace(/\s+/g, '');
    const capText = at(r.cells, col.capacity);
    if (!code) problems.push('房号没填');
    else if (!SPACE_CODE_RE.test(code)) problems.push(`房号「${code}」不对：要字母开头、2–8 位字母或数字（如 S301）`);
    const first = code ? seen.get(code) : undefined;
    if (first !== undefined) problems.push(`房号 ${code} 和第 ${first} 行重了`);
    if (!type) problems.push('房间类型没填');
    else if ([...type].length > 12) problems.push(`房间类型「${type}」超过 12 个字`);
    if (!area) problems.push('消费分区没填（写楼层，如「三楼」，或「楼层与区域」里已有的区域）');
    const capacity = capacityOf(capText);
    if (capacity === null) problems.push(capText ? `可容纳人数「${capText}」不对：写正整数` : '可容纳人数没填');
    const name = optionalText(at(r.cells, col.name), '房间名称', MAX_DISPLAY_NAME, problems);
    const nameEn = optionalText(at(r.cells, col.nameEn), '英文名', MAX_NAME_EN, problems);
    const note = optionalText(at(r.cells, col.note), '房间描述', MAX_SPACE_NOTE, problems);
    if (problems.length) {
      issues.push(...problems.map((message) => ({ row: r.row, message })));
      continue;
    }
    seen.set(code, r.row);
    out.push({ row: r.row, code, type, area, floorNo: floorNumberOf(area), capacity: capacity!, name, nameEn, note });
  }
  return { rows: out, issues };
}
const ROOM_COL_KEY: Record<string, 'code' | 'type' | 'area' | 'capacity'> = { 房号: 'code', 房间类型: 'type', 消费分区: 'area', 可容纳人数: 'capacity' };

// ───────────────────────── 娱乐设备：解析 ─────────────────────────

export interface DeviceRow {
  row: number;
  /** 台位编码：位置号，空着用设备号 */
  code: string;
  type: string;
  area: string;
  floorNo: number | null;
  name: string | null;
  nameEn: string | null;
  note: string | null;
}

/**
 * 读《娱乐设备》：一行一台。编码用位置号（空着用设备号）；mac地址、设备分组、品牌、型号不存、不必填（TZ11）。
 * 有问题的行不算进来（issues 写明第几行）
 */
export function parseDeviceList(header: readonly string[], rows: readonly { row: number; cells: readonly string[] }[]): { rows: DeviceRow[]; issues: SpaceImportIssue[] } {
  const col = {
    device: columnOf(header, '设备号'),
    name: columnOf(header, '设备名称'),
    nameEn: columnOf(header, '英文名'),
    type: columnOf(header, '设备类型'),
    place: columnOf(header, '位置号'),
    area: columnOf(header, '消费分区'),
    note: columnOf(header, '设备描述'),
  };
  const missing = [col.type < 0 ? '设备类型' : '', col.place < 0 && col.device < 0 ? '位置号' : '', col.area < 0 ? '消费分区' : ''].filter(Boolean);
  if (missing.length) return { rows: [], issues: [{ row: 1, message: `表头少了「${missing.join('」「')}」：请用《娱乐设备导入模板》，第二行是表头` }] };
  const body = rows.filter((r) => r.cells.some((c) => c.trim()));
  if (body.length === 0) return { rows: [], issues: [{ row: 1, message: '表里只有表头，没有要导入的设备' }] };
  if (body.length > MAX_SPACE_IMPORT_ROWS) return { rows: [], issues: [{ row: 1, message: `一次最多导入 ${MAX_SPACE_IMPORT_ROWS} 台，这份有 ${body.length} 行，请分成几份` }] };
  const at = (cells: readonly string[], i: number) => (i >= 0 ? (cells[i] ?? '') : '').trim();
  const out: DeviceRow[] = [];
  const issues: SpaceImportIssue[] = [];
  const seen = new Map<string, number>();
  for (const r of body) {
    const problems: string[] = [];
    const code = spaceCodeOf(at(r.cells, col.place) || at(r.cells, col.device));
    const type = at(r.cells, col.type).replace(/\s+/g, '');
    const area = at(r.cells, col.area).replace(/\s+/g, '');
    if (!code) problems.push('位置号没填（设备号也空着）');
    else if (!SPACE_CODE_RE.test(code)) problems.push(`位置号「${code}」不对：要字母开头、2–8 位字母或数字（如 PS01）`);
    const first = code ? seen.get(code) : undefined;
    if (first !== undefined) problems.push(`位置号 ${code} 和第 ${first} 行重了`);
    if (!type) problems.push('设备类型没填');
    else if ([...type].length > 8) problems.push(`设备类型「${type}」超过 8 个字（台位的业态最多 8 个字）`);
    if (!area) problems.push('消费分区没填（写楼层，如「三楼」，或「楼层与区域」里已有的区域）');
    const name = optionalText(at(r.cells, col.name), '设备名称', MAX_DISPLAY_NAME, problems);
    const nameEn = optionalText(at(r.cells, col.nameEn), '英文名', MAX_NAME_EN, problems);
    const note = optionalText(at(r.cells, col.note), '设备描述', MAX_SPACE_NOTE, problems);
    if (problems.length) {
      issues.push(...problems.map((message) => ({ row: r.row, message })));
      continue;
    }
    seen.set(code, r.row);
    out.push({ row: r.row, code, type, area, floorNo: floorNumberOf(area), name, nameEn, note });
  }
  return { rows: out, issues };
}

/** 编码里有字母 O 的（PSO1）：多半是想写数字 0，照原样建，预览里提醒一句（TZ11） */
export const hasLetterO = (code: string): boolean => /\dO|O\d/.test(code.replace(/^[A-Z]/, ''));

// ───────────────────────── 区域：预览与选择 ─────────────────────────

/** 一组房间（同一个房型、同一层）放进哪个区域：表里写的、已有房间在的、名字对得上的、推测的、没认出来的 */
export type ZoneHow = 'sheet' | 'rooms' | 'name' | 'guess' | null;
export const ZONE_HOW_LABELS: Record<Exclude<ZoneHow, null>, string> = {
  sheet: '表里写的',
  rooms: '这个房型已有的房间在这个区',
  name: '名字对得上',
  guess: '推测的，请核对',
};

export interface SpaceZoneGroup {
  /** 「房型@楼层」：提交选择时带回 */
  key: string;
  /** 房型名（设备类型） */
  type: string;
  floor: string;
  floorName: string;
  rooms: string[];
  /** 认出来的区域；没认出来为 null（要导入的人选） */
  zoneId: number | null;
  zoneName: string | null;
  how: ZoneHow;
  /** 这一层在用的区域（下拉的选项） */
  options: { id: number; name: string }[];
  /** 新建时先填的名字 */
  suggestName: string;
}

/** 导入的人给一组房间选的区域：已有的（zoneId）、新建（newZone）、先不分（later） */
export interface SpaceZoneChoice {
  key: string;
  zoneId?: number;
  newZone?: string;
  later?: boolean;
}

/** 房间列表的客房那一步（TZ5）：新建、改了、以新表为准停用的客房房间，没做成的原因 */
export interface HotelImportResult {
  created: string[];
  updated: string[];
  removed: string[];
  blocked: string[];
}

// ───────────────────────── 房间列表：放进房态页哪个页签（大类，TZ15） ─────────────────────────

/** 房态页上已有的一个页签（大类；只有一个房型的大类就是那个房型）：导入时给房型选的去处 */
export interface RoomTabOption {
  /** 页签名（大类名；没设大类的房型就是房型名）：选它就是把房型的大类写成这个 */
  name: string;
  /** 在哪个板块那一页 */
  department: 'kangmei' | 'leisure';
  /** 现在里面的房型 */
  types: string[];
}

/** 一个房型放进哪个页签是怎么认出来的：现在就在、这些房间现在在、名字对得上、推测的；没认出来为 null */
export type TabHow = 'current' | 'rooms' | 'name' | 'guess' | null;
export const TAB_HOW_LABELS: Record<Exclude<TabHow, null>, string> = {
  current: '现在就在这个页签',
  rooms: '这些房间现在在这个页签',
  name: '名字对得上',
  guess: '推测的，请核对',
};

export interface SpaceTabGroup {
  /** 房型名（小写）：提交选择时带回 */
  key: string;
  /** 房型名 */
  type: string;
  isNew: boolean;
  rooms: string[];
  /** 认出来的页签名；没认出来为 null（不选就单独一个页签） */
  tab: string | null;
  how: TabHow;
}

/** 导入的人给一个房型选的页签：已有页签的名字、新页签的名字；空字符串为单独一个页签（页签名就是房型名） */
export interface SpaceTabChoice {
  key: string;
  tab: string;
}

// ───────────────────────── 娱乐设备：预览与结果 ─────────────────────────

export interface DevicePreviewRow {
  row: number;
  code: string;
  type: string;
  floor: string;
  name: string;
  state: 'new' | 'same' | 'updated';
  changes: string[];
}

export interface DevicePreview {
  fileName: string;
  fileSha256: string;
  rows: DevicePreviewRow[];
  /** 文件里的设备类型：已经是台位的、导入时设成台位的、价目表「娱乐价格」有同名那一行的（计费跟着它） */
  types: { name: string; count: number; isTable: boolean; priced: boolean }[];
  zones: SpaceZoneGroup[];
  issues: SpaceImportIssue[];
  /** 不挡导入的提醒（编码里有字母 O、设备类型在价目表里对不上……） */
  notices: string[];
  summary: { total: number; created: number; updated: number; unchanged: number };
}

export interface DeviceImportResult {
  importId: number;
  replayed: boolean;
  created: string[];
  updated: string[];
  /** 新设成台位的业态 */
  newTypes: string[];
  /** 导入以后对一遍价目表的计费：设好的、没设成的 */
  pricing: { types: string[]; blocked: { name: string; reason: string }[] } | null;
  /** 《台位与价格》照表改了收费的台位类型（2g） */
  fees?: string[];
}

// ───────────────────────── 一个入口的预览与导入结果 ─────────────────────────

/** 预览（POST /api/admin/spaces/import/preview）：按表头认出是哪一张，各回各的样子（《桌台列表》拒绝，IMPORT_KIND_TABLES） */
export type SpaceImportPreview =
  | { kind: 'ledger'; rooms: RoomTypePreview }
  | { kind: 'rooms'; rooms: RoomTypePreview; tabs: SpaceTabGroup[]; tabOptions: RoomTabOption[]; notices: string[] }
  | { kind: 'devices'; devices: DevicePreview }
  | { kind: 'prices'; rooms: RoomTypePreview; notices: string[] }
  | { kind: 'tablePrices'; devices: DevicePreview; fees: TableFeePreview[] };

/** 房型台账、《房间列表》导入的结果（POST /api/admin/spaces/room-types/imports）：导入记录，加上客房那一步（《房间列表》里有客房的） */
export interface SpaceImportResult {
  import: RoomTypeImportRecord;
  replayed: boolean;
  hotel: HotelImportResult | null;
}
