// 版式文件（店主 2026-12-15《工作台优化需求》第 4 条「新增版面功能」，docs/EMENU_STUDIO_1215.md 第 5 节）：
// 工作台「版式」里每一种都能导出成一个 .json 文件（各块的位置、大小、元素的样子），在别的工作台（演示库、别的门店）
// 「添加版式 → 上传版式文件」就多出一种版式。文件里只有版面数据，没有图片、没有菜：菜照后台排的，图片照菜品的。
//
// 读文件按版面的同一套格式与规矩核对（SlotOverrideSchema、slotOverrideIssues），核对不过整个不收，说清哪里不对。
// 自定义版式（2026-12-16）也能导出：base 是它的编号（几道、几张、怎么排在里面）；上传时照同样的排法新建一种（换一个新编号）。

import { z } from 'zod';
import { emenuLayoutInfo, isEmenuLayout, parseVariantLayout, stdBaseLayout, type EmenuLayout } from '../emenu';
import { slotOverrideIssues } from './check';
import { emenuTemplate } from './emenu-templates';
import { effectiveOverride } from './emenu-edit';
import { layoutName } from './emenu-grids';
import { CustomLayoutSchema, type StudioCustomLayout, type StudioDoc, type StudioSlotOverride } from './format';

/** 文件里写的是什么（别的 JSON 文件拿来传，一眼认得出不是） */
export const LAYOUT_FILE_KIND = 'yuzu-emenu-layout';
export const LAYOUT_FILE_VERSION = 1;
/** 文件最大多少（一种版式最多十几块，几 KB；放宽到 256 KB） */
export const LAYOUT_FILE_MAX_BYTES = 256 * 1024;

export interface LayoutFile {
  kind: typeof LAYOUT_FILE_KIND;
  version: typeof LAYOUT_FILE_VERSION;
  name: string;
  /** 在 11 种里的哪一种上改的（几道菜、有哪几块跟着它）；自定义版式是它的编号 */
  base: EmenuLayout;
  baseLabel: string;
  slots: Record<string, StudioSlotOverride>;
  exportedAt: string;
}

/** 导出一种版式：11 种里的一种（variant 为空：整种版式现在的样子）、衍生版式（支持新编号 var_… 或传 variant）或自定义网格版式 */
export function layoutFileOf(doc: StudioDoc, layout: EmenuLayout, variant: string | null, now = new Date()): LayoutFile | null {
  const parsed = !variant ? parseVariantLayout(layout) : null;
  const effectiveBase = parsed ? parsed.base : layout;
  const effectiveVariant = variant ?? parsed?.id ?? null;
  const custom = effectiveVariant ? doc.layouts?.[effectiveVariant] : undefined;
  if (effectiveVariant && (!custom || custom.base !== effectiveBase)) return null;
  const slots: Record<string, StudioSlotOverride> = {};
  for (const def of emenuTemplate(effectiveBase)?.slots ?? []) {
    const o = effectiveOverride(doc, { layout: effectiveBase, variant: effectiveVariant }, def.key);
    if (o && Object.keys(o).length) slots[def.key] = structuredClone(o);
  }
  return {
    kind: LAYOUT_FILE_KIND,
    version: LAYOUT_FILE_VERSION,
    name: custom?.name ?? layoutName(doc, layout),
    base: effectiveBase,
    baseLabel: emenuLayoutInfo(effectiveBase).label,
    slots,
    exportedAt: now.toISOString(),
  };
}

/** 文件名：版式-两菜 · 错落.json（文件名里不能有的字换成 -） */
export const layoutFileName = (name: string): string => `版式-${name.replace(/[\\/:*?"<>|]+/g, '-').trim() || '未命名'}.json`;

const FileSchema = z.object({
  kind: z.literal(LAYOUT_FILE_KIND),
  version: z.literal(LAYOUT_FILE_VERSION),
  name: z.string(),
  base: z.string(),
  slots: z.record(z.string(), z.unknown()),
});

/**
 * 读上传的版式文件：给回能直接加进版面的一种（名字截到 16 个字），或者一句说清哪里不对的话。
 * 基础版式要是 11 种里的一种或写法对的自定义版式编号；块要在那一种里；每一块的改动按版面的规矩核对（与存草稿时一样）
 */
export function parseLayoutFile(text: string): { layout: StudioCustomLayout } | { error: string } {
  if (text.length > LAYOUT_FILE_MAX_BYTES) return { error: '文件太大，不像是版式文件' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: '这不是工作台导出的版式文件（不是 JSON 文件）' };
  }
  const head = FileSchema.safeParse(raw);
  if (!head.success) {
    const kind = (raw as { kind?: unknown } | null)?.kind;
    if (kind === LAYOUT_FILE_KIND) return { error: '版式文件的格式对不上（是不是更新的工作台导出的？）' };
    return { error: '这不是工作台导出的版式文件（工作台「版式」里点「导出版式文件」得到的才行）' };
  }
  const f = head.data;
  if (!isEmenuLayout(f.base)) return { error: `文件里的基础版式「${f.base}」不认识` };
  const base = stdBaseLayout(f.base) ?? f.base;
  const name = f.name.trim().slice(0, 16) || emenuLayoutInfo(base).label;
  const parsed = CustomLayoutSchema.safeParse({ name, base, slots: f.slots });
  if (!parsed.success) return { error: `版式文件里的数不对：${parsed.error.issues[0]?.message ?? '格式不对'}` };
  const problems: string[] = [];
  for (const [key, o] of Object.entries(parsed.data.slots)) {
    const def = emenuTemplate(base)?.slots.find((x) => x.key === key);
    if (!def) problems.push(`「${emenuLayoutInfo(base).label}」里没有「${key}」这一块`);
    else slotOverrideIssues(def, o, (m) => problems.push(m));
  }
  if (problems.length) return { error: `版式文件里有 ${problems.length} 处不对：${problems.slice(0, 3).join('；')}${problems.length > 3 ? '……' : ''}` };
  return { layout: parsed.data };
}

/** 新增版式、自定义版式的名字不撞已有的（撞了在后面加 2、3……，最长 16 个字） */
export function uniqueLayoutName(doc: Pick<StudioDoc, 'layouts' | 'grids'>, name: string): string {
  const used = new Set([...Object.values(doc.layouts ?? {}).map((l) => l.name), ...Object.values(doc.grids ?? {}).map((g) => g.name)]);
  const base = name.trim().slice(0, 16) || '新版式';
  if (!used.has(base)) return base;
  for (let i = 2; i < 100; i++) {
    const tail = ` ${i}`;
    const n = `${base.slice(0, 16 - tail.length)}${tail}`;
    if (!used.has(n)) return n;
  }
  return base;
}
