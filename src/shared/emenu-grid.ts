// 平板电子菜单的自定义版式（店主 2026-12-16「在版式模块允许自定义创建版式，版式支持自定义添加菜品数量，一个菜品允许添加 1–2 张图片，
// 默认配上对应文字和点菜按钮」，docs/EMENU_STUDIO_1216.md 第 6 节，PENDING_DECISIONS.md WP7–WP12）。
//
// 设计稿的 11 种版式以外，设计师在工作台里新建的一种：几道菜（1–8）、每道几张图（1 或 2）、怎么排（一排 / 两排 / 左图右字）。
// 它的编号把这三样写在里面：grid_几道_几张_排法_后缀（如 grid_four_two_row_kqm：4 道、每道 2 张图、一排，kqm 区分同样排法的几种）。
// 后台排页、数据库（迁移 706 的约束）、平板都只认这个编号：照编号就能排出各块默认在哪（studio/emenu-templates.ts 的 gridTemplate），
// 工作台里挪过、改过的样子照常存在版面的 templates[编号] 里，名字存在版面的 grids[编号]。前后端共用。

export const EMENU_GRID_ARRANGES = ['row', 'rows', 'side'] as const;
export type EmenuGridArrange = (typeof EMENU_GRID_ARRANGES)[number];
export const EMENU_GRID_ARRANGE_LABELS: Record<EmenuGridArrange, string> = { row: '一排', rows: '两排', side: '左图右字' };
export const EMENU_GRID_ARRANGE_HINTS: Record<EmenuGridArrange, string> = {
  row: '一排排开，图在上、文字在下',
  rows: '分上下两排，图在上、文字在下',
  side: '每道菜图在左、文字在右，四道起分两列',
};

/** 一页最多几道菜（店主 2026-12-16 定 1–8，WP8） */
export const EMENU_GRID_MAX_DISHES = 8;

export interface EmenuGridSpec {
  /** 几道菜：1–8 */
  dishes: number;
  /** 每道几张图：第 2 张用菜品的详情大图（没有时用餐品图，WP9） */
  photos: 1 | 2;
  arrange: EmenuGridArrange;
}

/** 自定义版式的编号 */
export type EmenuGridLayout = `grid_${string}`;

const WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'] as const;
/** 编号的写法（与迁移 706 的约束一字不差，用例核对） */
export const EMENU_GRID_KEY_PATTERN = '^grid_(one|two|three|four|five|six|seven|eight)_(one|two)_(row|rows|side)_[a-z]{1,4}$';
const KEY_RE = new RegExp(EMENU_GRID_KEY_PATTERN);

/** 编号里写的几道、几张、怎么排；不是自定义版式的编号给 null */
export function parseGridLayout(layout: string): EmenuGridSpec | null {
  if (!KEY_RE.test(layout)) return null;
  const [, d, p, a] = layout.split('_');
  return { dishes: WORDS.indexOf(d as (typeof WORDS)[number]) + 1, photos: p === 'two' ? 2 : 1, arrange: a as EmenuGridArrange };
}

export const isGridLayout = (layout: string): layout is EmenuGridLayout => KEY_RE.test(layout);

/** 几道、几张、怎么排合法（几道是 1–8 的整数） */
export const validGridSpec = (s: EmenuGridSpec): boolean =>
  Number.isInteger(s.dishes) && s.dishes >= 1 && s.dishes <= EMENU_GRID_MAX_DISHES && (s.photos === 1 || s.photos === 2) && EMENU_GRID_ARRANGES.includes(s.arrange);

/** 拼出编号（后缀 1–4 个小写字母） */
export function gridLayoutKey(spec: EmenuGridSpec, suffix: string): EmenuGridLayout {
  if (!validGridSpec(spec) || !/^[a-z]{1,4}$/.test(suffix)) throw new Error('自定义版式的道数、图数、排法或后缀不对');
  return `grid_${WORDS[spec.dishes - 1]}_${WORDS[spec.photos - 1]}_${spec.arrange}_${suffix}`;
}

/**
 * 新的编号：这样排法的编号里没被用过的（taken：版面里、菜单里已有的版式编号）。后缀三个字母随机取（同样排法 17576 个），
 * 撞了再取；都撞了（不会）退到四个字母
 */
export function newGridLayoutKey(spec: EmenuGridSpec, taken: Iterable<string>, random: () => number = Math.random): EmenuGridLayout {
  const used = new Set(taken);
  const letter = () => String.fromCharCode(97 + Math.floor(random() * 26));
  for (let len = 3; len <= 4; len += 1) {
    for (let tries = 0; tries < 200; tries += 1) {
      const key = gridLayoutKey(spec, Array.from({ length: len }, letter).join(''));
      if (!used.has(key)) return key;
    }
  }
  throw new Error('自定义版式的编号用完了');
}

/** 「4 道 · 每道 2 张图 · 一排」 */
export const gridSpecLabel = (s: EmenuGridSpec): string => `${s.dishes} 道 · 每道 ${s.photos} 张图 · ${EMENU_GRID_ARRANGE_LABELS[s.arrange]}`;
