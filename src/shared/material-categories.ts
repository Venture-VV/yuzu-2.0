// 物品分类与管法（店主 2026-12-25，docs/DEPT_ASSETS.md 第 2.1 节）：门店分类表的大类、小类，和每个小类「怎么管」。前后端共用。
// 管法决定要不要填耗用、坏了怎么走、成本什么时候算；物料先看自己单独改的，再看小类的，都没有按「消耗」。

export const MANAGE_MODES = ['consume', 'durable', 'goods', 'linen'] as const;
export type ManageMode = (typeof MANAGE_MODES)[number];

export const MANAGE_MODE_LABELS: Record<ManageMode, string> = {
  consume: '消耗',
  durable: '耐用',
  goods: '商品',
  linen: '布草',
};

/** 一句话说清这种管法平时怎么办（选管法时、分类表里显示） */
export const MANAGE_MODE_HINTS: Record<ManageMode, string> = {
  consume: '用掉了填耗用，坏了报损；设了用料的出品时自动扣',
  durable: '不用填耗用，坏了、丢了报损',
  goods: '卖出时自动扣，不用填耗用；坏了报损',
  linen: '送洗、收回、报废都在布草洗涤里办',
};

/** 还没归类、也没单独改的按消耗管：原来什么都能填耗用，不让谁突然填不了 */
export const DEFAULT_MANAGE_MODE: ManageMode = 'consume';

/** 这样东西实际怎么管：单独改的 → 小类的 → 消耗 */
export function effectiveManageMode(own: ManageMode | null | undefined, ofCategory: ManageMode | null | undefined): ManageMode {
  return own ?? ofCategory ?? DEFAULT_MANAGE_MODE;
}

/** 要不要填耗用（部门自己记「用掉了」）：只有消耗的要（DA2） */
export const takesConsumption = (mode: ManageMode): boolean => mode === 'consume';
/** 能不能在库存里报损：布草在布草洗涤里报废 */
export const takesDamage = (mode: ManageMode): boolean => mode !== 'linen';

/** 小类编码四位数字，前两位是大类 */
export const CATEGORY_CODE_RE = /^[0-9]{4}$/;
export const majorCodeOf = (code: string): string => code.slice(0, 2);
/** 归类以后写进物料文字分类的样子：树状下拉、导出和旧接口照旧按「大类/小类」认 */
export const categoryText = (c: { majorName: string; name: string }): string => `${c.majorName}/${c.name}`;

export interface MaterialCategory {
  id: number;
  code: string;
  majorName: string;
  name: string;
  /** 具体释义、包含内容：门店导入自己的分类表时带进来，选小类时显示 */
  definition: string;
  contents: string;
  manageMode: ManageMode;
  active: boolean;
  version: number;
}
