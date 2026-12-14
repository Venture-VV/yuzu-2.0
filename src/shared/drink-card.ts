export const drinkMeasures = {
  energy: ['热量', '千卡'],
  protein: ['蛋白质', '克'],
  carbs: ['碳水化合物', '克'],
  fat: ['脂肪', '克'],
  sugar: ['糖', '克'],
  caffeine: ['咖啡因', '毫克'],
} as const;

export type DrinkMeasure = keyof typeof drinkMeasures;
export const measureKeys = Object.keys(drinkMeasures) as DrinkMeasure[];
export interface DrinkDetails {
  name: string;
  intro: string;
  tone: 'coconut' | 'tea' | 'coffee' | 'fruit';
  ingredients: { name: string; detail: string }[];
  portion: string;
  measures: Partial<Record<DrinkMeasure, number>>;
  allergens: string;
  report: string;
}
export interface DrinkCard {
  version: number;
  origin: string;
  link: string | null;
  details: DrinkDetails;
}
export const emptyDrinkDetails = (name: string): DrinkDetails => ({ name, intro: '', tone: 'coconut', ingredients: [], portion: '', measures: {}, allergens: '', report: '' });

/** 杯身配色的叫法（编辑页的下拉、导入模板的下拉与读表都用这一份） */
export const drinkTones: Record<DrinkDetails['tone'], string> = { coconut: '椰白', tea: '青茶', coffee: '咖啡', fruit: '果橙' };

// ── 饮品资料批量导入（店主 2026-12-14，docs/PRINT_DESIGN.md 第 2 节） ──
// 模板按「价目与套餐」导进来的在售水吧饮品一款一行预填好现在的资料；导回来按 SKU 编码（没写就按菜单名称）对上那一款。
// 表里没有的列不改那一项；有这一列、格子空着就是清空。
// 导入即发布（店主 2026-12-14「批量导入确认之后即就是发布版式了，不用再一个个发版」）：还没公开的按本店的顾客端域名发布、生成扫码链接；
// 已公开的只换资料，链接照旧（已印出的码照常能扫）。

export type DrinkImportField = 'sku' | 'menu' | 'name' | 'tone' | 'intro' | 'ingredients' | 'portion' | DrinkMeasure | 'allergens' | 'report';
export interface DrinkImportColumn {
  key: DrinkImportField;
  name: string;
  /** 认得出的其他写法（比表头时去掉空格、星号，不分大小写） */
  aliases?: readonly string[];
  required: boolean;
  width: number;
}
export const DRINK_IMPORT_COLUMNS: readonly DrinkImportColumn[] = [
  { key: 'sku', name: 'SKU编码', aliases: ['SKU', '编码', '项目编码', '商品编码'], required: false, width: 14 },
  { key: 'menu', name: '菜单名称', aliases: ['饮品名称', '菜名', '名称', '项目名称'], required: true, width: 18 },
  { key: 'name', name: '展示名', required: false, width: 18 },
  { key: 'tone', name: '杯身配色', aliases: ['配色'], required: false, width: 10 },
  { key: 'intro', name: '简介', aliases: ['饮品介绍', '介绍'], required: false, width: 36 },
  { key: 'ingredients', name: '原料与说明', aliases: ['原料'], required: false, width: 36 },
  { key: 'portion', name: '对应规格及数据依据', aliases: ['规格及数据依据', '对应规格'], required: false, width: 22 },
  ...measureKeys.map((k) => ({ key: k, name: `${drinkMeasures[k][0]}（${drinkMeasures[k][1]}）`, aliases: [drinkMeasures[k][0], drinkMeasures[k].join('/')], required: false, width: 12 })),
  { key: 'allergens', name: '过敏原提示', aliases: ['过敏原'], required: false, width: 22 },
  { key: 'report', name: '检测报告链接', aliases: ['检测报告'], required: false, width: 30 },
];
export const DRINK_IMPORT_TEMPLATE_FILE = '饮品扫码页资料导入模板.xlsx';
export const MAX_DRINK_IMPORT_ROWS = 300;
export const MAX_DRINK_INGREDIENTS = 16;

/** 原料写进一格：一行一种，「原料：说明」（模板导出与读表同一套） */
export const ingredientsCell = (list: DrinkDetails['ingredients']) => list.map((i) => (i.detail ? `${i.name}：${i.detail}` : i.name)).join('\n');

export interface DrinkImportRow {
  /** 文件里的行号（表头是第 1 行起算的那一行） */
  row: number;
  itemId: number;
  menuName: string;
  skuCode: string | null;
  /** 导入前已经公开（扫码看得到） */
  published: boolean;
  /** publish：还没公开，导入后发布；update：已公开，换成表里的资料；unchanged：已公开、资料一样 */
  action: 'publish' | 'update' | 'unchanged';
  /** 改了哪几项（「简介」「原料」「营养数据」……） */
  changes: string[];
}
export interface DrinkImportIssue {
  row: number;
  /** 这一行写的名称或编码，好找 */
  label: string;
  message: string;
}
export interface DrinkImportPreview {
  fileName: string;
  rowCount: number;
  /** 导入后新发布的几款 */
  publishCount: number;
  /** 已公开、换资料的几款 */
  updateCount: number;
  unchangedCount: number;
  /** 本店已经在用的顾客端域名（页面预填；没有为空，要填） */
  origin: string;
  rows: DrinkImportRow[];
  issues: DrinkImportIssue[];
  /** 在售的水吧饮品里表里没写到的（不改） */
  untouched: string[];
  /** 这次要做的事的摘要：写入时在锁里重算，对不上拒绝（IMPORT_CHANGED） */
  digest: string;
}
export interface DrinkImportSummary {
  fileName: string;
  /** 新发布的 */
  published: string[];
  /** 已公开、换了资料的 */
  updated: string[];
  unchanged: number;
  skipped: number;
  at: string;
  by: string;
}
/** 导入的操作记录（每家店一份）：版本 + 最近一次的操作编号，「结果待确认」时照饮品资料一样查回、重提、作废 */
export interface DrinkImportRecord {
  version: number;
  operation?: { key: string; hash: string; cancelled: boolean };
  last: DrinkImportSummary | null;
}
