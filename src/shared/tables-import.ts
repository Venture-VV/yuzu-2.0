// 桌台批量导入（店主 2026-12-11：后台「餐饮 → 桌台」新建桌台旁边加批量导入）。
// 下载模板 → 选 Excel（.xlsx）或 CSV → 预览逐行核对 → 导入；有一行不对整份不写，报第几行哪里不对。
// 店主 2026-12-13（第三次，TZ16）：桌台只在这里导——空间台账「导入」不再认《桌台列表》（认出来的告诉导入的人到这里导），两种写入方式都在这里。
// 店主 2026-12-14（TZ17）：「模版填写信息跟新建桌台要填写的信息不匹配导致导入失败」——模板改成与「新建桌台」一样的七列
// （名字、先后、必填、上限、空着的意思都一样，只有桌号必填）：
//   · 桌号（必填，最多 12 字，表里别的行不能重名，不分大小写）；
//   · 分区（「餐饮设置 → 分区」）：空着为不分区；列表里没有的导入时加进列表（与「新建桌台」一样），停用的分区不行；
//   · 座位（1–99，开台时人数默认按它）：空着按 4；
//   · 排序（0–9999，小的排前面）：空着按 0；
//   · 包房房型：写房型名（「桌台」页上面「包房房型」里的）就是挂这个房型的包房；空着、写「散台」「不是包房」，或别的不带
//     「包」「厢」「雅」字样的（「自助餐台」）就不是包房，预览里提一句；带这几个字又对不上房型的报错（不猜：认错了包房，低消就不对，TZ10）；
//   · 低消（元）：空着为不设；服务费（%）：写 10 就是 10%，最多 30，空着为跟门店默认，填 0 为这张桌不收。
// 门店 2026-12-13 的七列《桌台列表》（桌台号、桌台类型、消费分区、标准用餐人数 + 桌台名称、英文名、桌台描述）照样认：表头按别名对上，
// 后三列不存；排序、低消、服务费三列表里没有的，新建按 0 / 不设 / 跟门店默认，已有的不改。
// 已经有、而且表里有的几样都一样的桌算「已有，不变」：没收到结果的那一次，原样再导一次就行。
// 店主 2026-12-13（TZ14）：「能不能直接按我导入的桌台为准，其他覆盖（旧桌台删除）」——已有但不一样的照表改（空着的格子按上面空着的意思写），
// 停用的、删掉过的同号桌照表启用；写入方式两种，与房间一样：
//   · 覆盖桌台（表里没有的不动）；
//   · 以新表为准（表里没有的删掉）：表里没写到的桌台删掉（停用并记删除，「餐饮 → 桌台」不再列，历史单据照旧，迁移 680），
//     有客人在用的（开着台、没转挂账）整份拒绝、写明哪几张；要带页面二次确认时的「现有 N 张、删 M 张」，与此刻对不上拒绝。

import { MAX_TABLE_MIN_SPEND, type TablesAdmin } from './dining';
import { parseYuan } from './money';
import type { ImportColumn } from './space-import';
import { MAX_SERVICE_FEE_BP } from './table-charges';

/** 模板的七列：名字、先后与「新建桌台」弹窗一样（店主 2026-12-14，TZ17；tests/tables-import-template.test.ts 核对弹窗的标签） */
export const TABLE_IMPORT_COLUMNS = ['桌号', '分区', '座位', '排序', '包房房型', '低消（元）', '服务费（%）'] as const;
export type TableImportColumn = (typeof TABLE_IMPORT_COLUMNS)[number];

/** 表头里一定要有的四列（2026-12-13 的《桌台列表》也有，叫桌台号、消费分区、标准用餐人数、桌台类型）；另三列表里没有的，新建按默认、已有的不改 */
export const TABLE_IMPORT_REQUIRED_COLUMNS: readonly TableImportColumn[] = ['桌号', '分区', '座位', '包房房型'];

/** 表头的别的写法（门店 2026-12-13 的《桌台列表》、门店自己改过表头的也认；按先后找，前面的优先） */
export const TABLE_IMPORT_ALIASES: Record<TableImportColumn, readonly string[]> = {
  桌号: ['桌号', '桌台号', '桌台', '桌名', '桌台名称'],
  分区: ['分区', '消费分区', '区域', '桌台区域'],
  座位: ['座位', '座位数', '标准用餐人数', '用餐人数', '人数'],
  排序: ['排序', '排序号'],
  包房房型: ['包房房型', '桌台类型', '房型', '类型'],
  '低消（元）': ['低消（元）', '低消', '最低消费（元）', '最低消费'],
  '服务费（%）': ['服务费（%）', '服务费', '服务费比例（%）', '服务费比例'],
};

/** 下载的模板：第一行填写须知，第二行七列表头（只有桌号必填，红底；别的灰底，可以空着） */
export const TABLE_LIST_COLUMNS: readonly ImportColumn[] = TABLE_IMPORT_COLUMNS.map((name) => ({
  name,
  required: name === '桌号',
  width: name === '座位' || name === '排序' ? 10 : name === '低消（元）' || name === '服务费（%）' ? 18 : 15,
}));
export const TABLE_LIST_NOTES =
  '填写须知：\n1、各列与「餐饮 → 桌台 → 新建桌台」一样；红色列必填，灰色列可以空着；请勿改表头\n2、桌号：最多 12 个字，如 A1、包间 1；表里不能重复\n3、分区：写「餐饮设置 → 分区」里的名字；空着为不分区，没有的导入时自动加\n4、座位：1–99 的整数，开台时人数默认按它；空着按 4\n5、排序：0–9999 的整数，小的排前面；空着按 0\n6、包房房型：写「包房房型」里的房型名就是包房；不是包房的空着\n7、低消（元）：如 800，桌台自己设的优先于房型；空着为不设\n8、服务费（%）：写 10 就是 10%，最多 30；空着跟门店默认，填 0 为不收\n9、已有的桌号照表改，空着的格子按「空着」写（如低消空着就是不设）';

/** 桌台类型对不上房型、又带这几个字的，像包房，报错（TZ10） */
export const TABLE_IMPORT_ROOM_WORDS = /[包厢雅]/;

/** 包房房型写这些（或空着）就是不是包房 */
export const TABLE_IMPORT_PLAIN_TYPES = ['散台', '散桌', '大厅', '普通', '不是包房', '无'] as const;

/** 座位空着按几位（与「新建桌台」一样） */
export const TABLE_IMPORT_DEFAULT_SEATS = 4;

/** 一份最多几行 */
export const MAX_TABLE_IMPORT_ROWS = 500;

// ───────────────────────── 一格一格怎么读（与「新建桌台」的输入框一样的范围；读不出为 null） ─────────────────────────

const cellText = (raw: string) => raw.normalize('NFKC').replace(/\s+/g, '');

/** 座位：空着按 4；「6」「6人」「6 位」「6.0」都认；1–99 */
export function tableSeatsOf(raw: string): number | null {
  const t = cellText(raw).replace(/(人|位|座)$/, '');
  if (t === '') return TABLE_IMPORT_DEFAULT_SEATS;
  if (!/^\d+(\.0+)?$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= 99 ? n : null;
}

/** 排序：空着按 0；0–9999 的整数 */
export function tableSortOf(raw: string): number | null {
  const t = cellText(raw);
  if (t === '') return 0;
  if (!/^\d+(\.0+)?$/.test(t)) return null;
  const n = Number(t);
  return n <= 9999 ? n : null;
}

/** 低消（元）→ 分：空着、「不设」「无」为不设（0）；「800」「800.50」「¥1,280」「800元」都认；最多 ¥1,000,000 */
export function tableMinSpendOf(raw: string): number | null {
  const t = cellText(raw).replace(/元$/, '');
  if (t === '' || t === '不设' || t === '无') return 0;
  const cents = parseYuan(t);
  return cents !== null && cents <= MAX_TABLE_MIN_SPEND ? cents : null;
}

/**
 * 服务费（%）→ 万分之几：空着为跟门店默认（null）；「不收」与 0 为这张桌不收；「10」「10%」「12.5」都认，最多 30。
 * 没写「%」、又在 0 和 1 之间的（Excel 单元格设成了百分比格式，10% 存的是 0.1）看不准是 0.1% 还是 10%，不猜，报错（'unclear'）
 */
export function tableServiceFeeOf(raw: string): { bp: number | null } | 'bad' | 'unclear' {
  const t = cellText(raw);
  if (t === '') return { bp: null };
  if (t === '不收') return { bp: 0 };
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?(%?)$/.exec(t);
  if (!m) return 'bad';
  const bp = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  if (bp > MAX_SERVICE_FEE_BP) return 'bad';
  if (!m[3] && bp > 0 && bp < 100) return 'unclear';
  return { bp };
}

/** 下载的模板文件名 */
export const TABLE_IMPORT_TEMPLATE_FILE = '桌台列表导入模板.xlsx';

export interface TableImportFile {
  fileName: string;
  csv?: string;
  xlsxBase64?: string;
}

/** 写入方式（TZ14，与房间导入同名）：覆盖桌台（表里没有的不动）、以新表为准（表里没有的删掉） */
export const TABLE_IMPORT_MODES = ['overlay', 'replace'] as const;
export type TableImportMode = (typeof TABLE_IMPORT_MODES)[number];
export const TABLE_IMPORT_MODE_LABELS: Record<TableImportMode, string> = {
  overlay: '覆盖桌台（表里没有的不动）',
  replace: '以新表为准（表里没有的删掉）',
};
export const TABLE_IMPORT_MODE_HINTS: Record<TableImportMode, string> = {
  overlay: '表里的桌：没有的新建，已有的照表改（停用的启用）；表里没写的桌台不动',
  replace: '表里的桌照「覆盖」写；表里没写的桌台删掉（「餐饮 → 桌台」不再列，历史单据照旧；以后再导入或新建同一个桌号时恢复）。有客人在用的桌不能删',
};

export interface TableImportRow {
  /** 文件里的第几行（表头是它上面那一行） */
  row: number;
  name: string;
  /** 分区名（空为不分区） */
  area: string;
  seats: number;
  /** 排序（表里没有「排序」这一列为 0：新建按 0，已有的不改） */
  sortOrder: number;
  roomTypeId: number | null;
  /** 挂的房型名（不是包房为空） */
  roomTypeName: string | null;
  /** 低消（分，0 为不设；表里没有这一列为 0：新建不设，已有的不改） */
  minSpend: number;
  /** 服务费（万分之几；null 为跟门店默认，0 为这张桌不收；表里没有这一列为 null：新建跟门店默认，已有的不改） */
  serviceFeeBp: number | null;
  /** 新建；已有、照表改（含停用的启用、删掉过的恢复）；已有、一样（不变） */
  action: 'create' | 'update' | 'unchanged';
  /** 照表改的几样（「分区 3楼餐饮区 → 三楼」「座位 4 → 6」「启用」……）；新建、不变的为空 */
  changes: string[];
  /** 这一行的分区不在分区列表里，导入时加进去 */
  newZone: boolean;
}

/** 「以新表为准」会删掉的桌台：表里没写到的、没删过的桌（停用的也算） */
export interface TableImportRemove {
  name: string;
  area: string;
  active: boolean;
  /** 有客人在用（开着台、没转挂账）：那一张的开台单号，不能删；空闲的为 null */
  busy: string | null;
}

export interface TableImportIssue {
  row: number;
  message: string;
}

export interface TableImportPreview {
  fileName: string;
  /** 表里有没有这三列（2026-12-13 的《桌台列表》没有）：没有的那一样，已有的桌不改 */
  columns: { sortOrder: boolean; minSpend: boolean; serviceFee: boolean };
  rowCount: number;
  createCount: number;
  updateCount: number;
  unchangedCount: number;
  /** 系统里现在有几张桌（没删的，停用的也算）：「以新表为准」二次确认时带回 */
  current: number;
  /** 「以新表为准」会删掉的（覆盖时不删，照样列出来给页面看） */
  removes: TableImportRemove[];
  /** 导入时要加进分区列表的分区 */
  newZones: string[];
  rows: TableImportRow[];
  issues: TableImportIssue[];
  /** 不挡导入的提醒（包房房型不认识、建成普通桌台的；开着台的桌改了包房房型、低消、服务费的） */
  notices: string[];
}

export interface TableImportResult {
  /** 这一次导入的记录（审计那一条）：操作编号指向它，页面上方「查回」认它（REF_OBJECT space_import → import） */
  import: { id: number };
  /** 同一个操作编号之前已经写过（原样重提）：下面是第一次写的结果，这一次什么都没写 */
  replayed: boolean;
  mode: TableImportMode;
  created: number;
  updated: number;
  unchanged: number;
  /** 删掉的桌号（「以新表为准」） */
  removed: string[];
  newZones: string[];
  admin: TablesAdmin;
}
