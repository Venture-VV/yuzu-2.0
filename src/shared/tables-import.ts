// 桌台批量导入（店主 2026-12-11：后台「餐饮 → 桌台」新建桌台旁边加批量导入，「下载模板」就是门店给的《桌台列表导入表格》）。
// 下载模板 → 选 Excel（.xlsx）或 CSV → 预览逐行核对 → 导入；有一行不对整份不写，报第几行哪里不对。
// 店主 2026-12-13（第三次，TZ16）：桌台只在这里导——空间台账「导入」不再认《桌台列表》（认出来的告诉导入的人到这里导），两种写入方式都在这里。
// 模板照门店的表（店主 2026-12-13 起是七列的《桌台列表导入模板》，第一行填写须知；桌台名称、英文名、桌台描述选填，桌台没有地方放、不存，TZ10）。落到桌台的：
//   · 桌台号 → 桌号（必填，最多 12 字，表里别的行不能重名，不分大小写）；
//   · 桌台类型 → 包房房型：写房型名（「桌台」页上面「包房房型」里的）就是挂这个房型的包房；空着、写「散台」「大厅」，或别的不带
//     「包」「厢」「雅」字样的（「自助餐台」）就不是包房，预览里提一句；带这几个字又对不上房型的报错（不猜：认错了包房，低消就不对）；
//   · 消费分区 → 分区（「餐饮设置 → 分区」）：空着为不分区；列表里没有的导入时加进列表（与「新建桌台」一样），停用的分区不行；
//   · 标准用餐人数 → 座位（1–99，开台时人数默认按它）：空着按 4。
// 已经有、而且三样（分区、座位、包房房型）都一样的桌算「已有，不变」：没收到结果的那一次，原样再导一次就行。
// 店主 2026-12-13（TZ14）：「能不能直接按我导入的桌台为准，其他覆盖（旧桌台删除）」——已有但不一样的照表改（原来报错、要在列表里改），
// 停用的、删掉过的同号桌照表启用；写入方式两种，与房间一样：
//   · 覆盖桌台（表里没有的不动）；
//   · 以新表为准（表里没有的删掉）：表里没写到的桌台删掉（停用并记删除，「餐饮 → 桌台」不再列，历史单据照旧，迁移 680），
//     有客人在用的（开着台、没转挂账）整份拒绝、写明哪几张；要带页面二次确认时的「现有 N 张、删 M 张」，与此刻对不上拒绝。

import type { TablesAdmin } from './dining';
import type { ImportColumn } from './space-import';

/** 《桌台列表导入模板》照原样（店主 2026-12-13 给的表：第一行填写须知，第二行七列表头；后三列选填、导入不存，TZ10） */
export const TABLE_LIST_COLUMNS: readonly ImportColumn[] = [
  { name: '桌台号', required: true, width: 16 },
  { name: '桌台类型', required: true, width: 14 },
  { name: '消费分区', required: true, width: 14 },
  { name: '标准用餐人数', required: true, width: 14 },
  { name: '桌台名称', required: false, width: 14 },
  { name: '英文名', required: false, width: 14 },
  { name: '桌台描述', required: false, width: 20 },
];
export const TABLE_LIST_NOTES =
  '填写须知：\n1、请勿修改表格结构\n2、红色字段为必填项，黑色字段为选填项\n3、桌台号：最多10位数字、字母，在本企业内不可重复\n4、桌台类型：请填写“桌台类型”添加的类型\n5、消费分区：请填写“消费分区”添加的区域\n6、标准用餐人数：请填写正整数\n7、桌台名称：最多10字，如梅园、兰园\n8、英文名：最多50字\n9、桌台描述：最多100字';

/** 模板的四列（门店给的表，照原样） */
export const TABLE_IMPORT_COLUMNS = ['桌台号', '桌台类型', '消费分区', '标准用餐人数'] as const;
export type TableImportColumn = (typeof TABLE_IMPORT_COLUMNS)[number];

/** 表头的别的写法（门店自己改过表头的也认） */
export const TABLE_IMPORT_ALIASES: Record<TableImportColumn, readonly string[]> = {
  桌台号: ['桌台号', '桌号', '桌台', '桌台名称', '桌名'],
  桌台类型: ['桌台类型', '类型', '包房房型', '房型'],
  消费分区: ['消费分区', '分区', '区域', '桌台区域'],
  标准用餐人数: ['标准用餐人数', '用餐人数', '座位', '座位数', '人数'],
};

/** 桌台类型对不上房型、又带这几个字的，像包房，报错（TZ10） */
export const TABLE_IMPORT_ROOM_WORDS = /[包厢雅]/;

/** 桌台类型写这些（或空着）就是不是包房 */
export const TABLE_IMPORT_PLAIN_TYPES = ['散台', '散桌', '大厅', '普通', '不是包房', '无'] as const;

/** 标准用餐人数空着按几位 */
export const TABLE_IMPORT_DEFAULT_SEATS = 4;

/** 一份最多几行 */
export const MAX_TABLE_IMPORT_ROWS = 500;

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
  overlay: '表里的桌：没有的新建，已有的照表改分区、座位、包房房型（停用的启用）；表里没写的桌台不动',
  replace: '表里的桌照「覆盖」写；表里没写的桌台删掉（「餐饮 → 桌台」不再列，历史单据照旧；以后再导入或新建同一个桌号时恢复）。有客人在用的桌不能删',
};

export interface TableImportRow {
  /** 文件里的第几行（表头是它上面那一行） */
  row: number;
  name: string;
  /** 分区名（空为不分区） */
  area: string;
  seats: number;
  roomTypeId: number | null;
  /** 挂的房型名（不是包房为空） */
  roomTypeName: string | null;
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
  /** 不挡导入的提醒（桌台类型建成普通桌台的） */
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
