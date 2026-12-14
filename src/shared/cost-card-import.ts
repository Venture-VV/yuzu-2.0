// 成本卡导入的预览与结果（店主 2026-12-12，docs/COST_CARDS.md 第 12 节）：命令行 import-cost-cards 打印的预览与
// ERP「成本卡」页的「导入成本卡表」（第 12.2 节）用同一份摘要（服务端 cost-card-import/core.ts 的 costImportSummary），两边说的一样。

import type { CostBoard } from './cost-cards';

/** 每张卡导成快捷成本卡：新建、同名的换成新卡（覆盖）、原料与用量没变跳过 */
export type CostImportQuickStatus = 'new' | 'replace' | 'same';

export const COST_IMPORT_QUICK_LABELS: Record<CostImportQuickStatus, string> = { new: '新建', replace: '换成新卡', same: '没变跳过' };

/** 与表格的总成本差多少才列出来（分） */
export const COST_IMPORT_DIFF_CENTS = 5;

/** 上传的表格（浏览器里去掉图片本体以后）最多多大：base64 的字数 */
export const COST_IMPORT_MAX_BASE64 = 8_000_000;

/** 老版 Excel（.xls）不收：请另存为 .xlsx（页面与服务端同一句话） */
export const COST_IMPORT_XLS_HINT = '这是老版的 Excel（.xls）文件，请在 WPS 或 Excel 里打开，「另存为」Excel 工作簿（.xlsx）后再导入';

export interface CostImportSummary {
  board: CostBoard;
  /** 导成哪个部门的快捷成本卡（空 = 不限部门，只有命令行能这样导） */
  dept: string | null;
  deptName: string;
  /** 认出的卡：按工作表分 */
  sheets: { name: string; cards: number }[];
  cards: number;
  items: { total: number; created: number; reused: number };
  /** 半成品：采购价是本表那张卡的总成本 */
  semi: { name: string; fromCard: string }[];
  /** 表里只写了成本、按成本反推采购价的 */
  derived: string[];
  /** 表里没写价钱、按 0 建的（外联部在「填单换价」补） */
  unpriced: string[];
  /** 改了名字的（同名不同价、与 ERP 里的单位不同、太长） */
  renamed: { name: string; sourceName: string; reason: string }[];
  /** 沿用的原料里 ERP 现价与表里不同的（按 ERP 现价算） */
  repriced: string[];
  quicks: { created: number; replaced: number; same: number };
  /** 换成新卡的品名（覆盖原来那张快捷成本卡） */
  replacedNames: string[];
  /** 多一行「损耗及调味料」的几张与比例（「7%」） */
  surcharge: { cards: number; rates: string } | null;
  /** 同一样原料写了两行、合成一行 */
  merged: { card: string; items: string[] }[];
  /** 菜名重复、加了编号 */
  renumbered: { sheet: string; row: number; name: string }[];
  /** 合计与表格的总成本差 COST_IMPORT_DIFF_CENTS 以上的卡与原因 */
  diffs: { sheet: string; row: number; name: string; sheetCents: number; importCents: number; reason: string }[];
  /** 有这些问题整份不导 */
  errors: string[];
  /** 每一张卡（表里的先后） */
  list: { sheet: string; row: number; name: string; lines: number; totalCents: number; status: CostImportQuickStatus }[];
}

export interface CostCardImportPreview extends CostImportSummary {
  /** 认出来的是哪种表：标准模板（下载模板下的）还是厨房自己的成本卡表 */
  format: 'template' | 'kitchen';
  fileName: string;
  fileSha256: string;
  bytes: number;
  /** 生效时原样带回：预览以后原料、快捷成本卡变了（或文件换过）就对不上，请重新预览 */
  planHash: string;
}

export interface CostCardImportResult {
  id: number;
  fileName: string;
  board: CostBoard;
  dept: string | null;
  deptName: string;
  cards: number;
  itemsCreated: number;
  itemsReused: number;
  quicksCreated: number;
  quicksReplaced: number;
  quicksSame: number;
  createdAt: string;
  /** 同一个操作编号原样重提：返回第一次的结果，没有再写 */
  replayed: boolean;
}

// ───────────────────────── 标准成本卡模板（店主 2026-12-14「成本卡第四次优化」第三条，docs/COST_CARDS.md 第 13 节） ─────────────────────────
// 「导入成本卡表」里「下载模板」下的那一份：一行一样原料，列固定；各部门按它填好再导入。服务端生成模板与认表用同一份列定义。

/** 模板的文件名 */
export const COST_TEMPLATE_FILE = '成本卡导入模板.xlsx';
/** 模板里放成本卡的工作表 */
export const COST_TEMPLATE_SHEET = '成本卡';
/** 菜品名称以它开头的行是示例，不导入 */
export const COST_TEMPLATE_SAMPLE = '示例';

export type CostTemplateKey = 'dish' | 'item' | 'size' | 'unit' | 'price' | 'qty' | 'qtyUnit' | 'note';

/** 模板的列（先后就是表里的先后）：required 是表头标成必填的橙色 */
export const COST_TEMPLATE_COLUMNS: readonly { key: CostTemplateKey; header: string; required: boolean; width: number; tip: string }[] = [
  { key: 'dish', header: '菜品名称', required: true, width: 20, tip: '同一道菜的几行写一样的菜品名称；只写第一行、下面几行空着也行（跟着上一行）。最多 30 个字' },
  { key: 'item', header: '原料名称', required: true, width: 16, tip: '最多 20 个字；名称、规格、单价都一样的算同一样原料' },
  { key: 'size', header: '规格', required: true, width: 9, tip: '买进来的一份有多少，只填数字，如 500' },
  { key: 'unit', header: '单位', required: true, width: 9, tip: '规格的单位：克、斤、公斤、毫升、升，或按件的个、只、条、份……按瓶、包买而按毫升、克用的，填瓶、包' },
  { key: 'price', header: '单价（元）', required: true, width: 11, tip: '这一份规格的价钱，如 500 克 30 元就填 30；不知道的空着，导入后由外联部在「填单换价」补' },
  { key: 'qty', header: '用量', required: true, width: 9, tip: '做这道菜用多少，只填数字' },
  { key: 'qtyUnit', header: '用量单位', required: false, width: 10, tip: '空着就跟「单位」一样；克、斤、两、公斤之间，毫升、升之间会自动换算' },
  { key: 'note', header: '备注', required: false, width: 24, tip: '自己看的说明，不导入' },
];

/** 单位的下拉（模板里「单位」「用量单位」两列） */
export const COST_TEMPLATE_UNITS = [
  '克',
  '斤',
  '两',
  '公斤',
  '毫升',
  '升',
  '个',
  '只',
  '条',
  '片',
  '块',
  '根',
  '颗',
  '粒',
  '份',
  '包',
  '袋',
  '瓶',
  '盒',
  '罐',
  '桶',
  '支',
  '张',
  '双',
  '套',
  '件',
] as const;
