// 文本框宽高跟着字（店主 2026-12-15《工作台优化需求》第 2 条「文本框自适应」，docs/EMENU_STUDIO_1215.md 第 3 节）：
// 画布每画一遍，量出「跟着字」的文本框里的字实际占多大（按中文），与存着的框不一样就改掉框——字多了框撑开、字少了框收小。
// 存回去的还是普通的 x / y / 宽 / 高：平板、旧版本、小程序照存着的框画，与编辑器里看到的一样。
//   · 宽高跟着字：宽、高都按字；左对齐左边不动，居中两边一起长，右对齐右边不动；
//   · 宽固定、高跟着字：照框宽折行，高按字；
//   · 竖直「中」「下」时上下按中线、下沿不动。
// 自动排列里的文本框照排列的「宽、高」（跟随内容 / 固定 / 撑满），这里不管。

import { isFlow, type StudioNode } from '@shared/studio';
import { round1 } from './model';

type TextNode = Extract<StudioNode, { type: 'text' }>;

/** 差多少以内不改（量出来的有零点几的误差，不来回改） */
const SLACK = 0.5;

/** 一个跟着字的文本框量到的字的大小（设计稿像素）该怎么改框；不用改给 null */
export function textFitPatch(n: TextNode, measured: { w: number; h: number }): Partial<TextNode> | null {
  if (!n.autoSize) return null;
  // 没字时留一个字宽、一行高（还点得到、看得见框）
  const w = n.autoSize === 'wh' ? round1(Math.max(n.size, measured.w)) : n.w;
  const h = round1(Math.max(n.size * n.lineHeight, measured.h));
  if (Math.abs(w - n.w) <= SLACK && Math.abs(h - n.h) <= SLACK) return null;
  const patch: Partial<TextNode> = { w, h };
  if (n.autoSize === 'wh' && n.align !== 'left') patch.x = round1(n.x + (n.align === 'center' ? (n.w - w) / 2 : n.w - w));
  if (n.valign !== 'top') patch.y = round1(n.y + (n.valign === 'middle' ? (n.h - h) / 2 : n.h - h));
  return patch;
}

/** 一屏里自由摆放的、跟着字的文本框（框里的也算；自动排列里的不算） */
export function autoTextNodes(nodes: readonly StudioNode[], inFlow = false, out: TextNode[] = []): TextNode[] {
  for (const n of nodes) {
    if (n.type === 'text' && n.autoSize && !inFlow) out.push(n);
    if (n.type === 'frame') autoTextNodes(n.children, !!n.layout && isFlow(n.layout), out);
  }
  return out;
}

/** 画布上拉文本框的一条边以后：拉左右两边变成「宽固定、高跟着字」，拉上下、四角（或按住 Shift 等比）变成固定大小 */
export function autoSizeAfterResize(n: StudioNode, handle: string, keepRatio: boolean): Partial<TextNode> {
  if (n.type !== 'text' || !n.autoSize) return {};
  return { autoSize: (handle === 'e' || handle === 'w') && !keepRatio ? 'h' : undefined };
}
