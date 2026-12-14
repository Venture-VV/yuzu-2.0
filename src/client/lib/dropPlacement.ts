// 贴着输入框、按钮弹出的下拉往哪边开（店主 2026-12-14：ERP 供应链的浮层要整洁、不压别的图层）。
// 以前单据页的「添加物料」下拉只会往下开：在页面底部时被底部操作条盖住、被滚动区裁掉，只露出一行。
// 现在按「看得见的范围」算——屏幕，再减去会裁剪它的祖先（滚动区、overflow 不是 visible 的卡片）露出来的那一块：
// 下面放得下就往下，放不下、上面更宽敞就往上翻；高度不超过那一边放得下的空间（docs/UI_CRAFT.md 第 1 节）。
// 打开着的时候滚动、改窗口大小跟着重算。浮层自己照旧在原位绝对定位：
//   up ? 'bottom-[calc(100%+6px)]' : 'top-[calc(100%+6px)]'，style={{ maxHeight }}，动画原点跟着换边。
import { useLayoutEffect, useState, type RefObject } from 'react';

export interface DropPlacement {
  /** 往上翻 */
  up: boolean;
  /** 浮层最高多少像素（不超过调用方给的上限） */
  maxHeight: number;
}

/** 浮层和按钮之间的空隙（同 top-[calc(100%+6px)]） */
export const DROP_GAP = 6;
/** 离看得见的范围的边至少留这么多 */
const EDGE = 8;
/** 两边都很挤时至少给这么高：一两项也要看得见 */
const FLOOR = 96;

/** el 在竖直方向上看得见的范围：屏幕，再减去会裁剪它的祖先 */
export function visibleBand(el: HTMLElement): { top: number; bottom: number } {
  let top = 0;
  let bottom = window.innerHeight;
  for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
    // overflow-x 为 hidden / auto 时 overflow-y 也算成 auto；只有 overflow-x-clip 时竖直方向不裁
    if (getComputedStyle(a).overflowY === 'visible') continue;
    const r = a.getBoundingClientRect();
    top = Math.max(top, r.top);
    bottom = Math.min(bottom, r.bottom);
  }
  return { top, bottom };
}

/**
 * 算往哪边开（纯函数，tests/drop-placement.test.ts）：anchor 是按钮的上下边，band 是看得见的范围；
 * 下面够 need（默认取 max 与 240 的小者）就往下；不够且上面更宽敞就往上。
 */
export function placeDrop(anchor: { top: number; bottom: number }, band: { top: number; bottom: number }, max: number, need = Math.min(max, 240)): DropPlacement {
  const below = band.bottom - anchor.bottom - DROP_GAP - EDGE;
  const above = anchor.top - band.top - DROP_GAP - EDGE;
  const up = below < need && above > below;
  const room = up ? above : below;
  return { up, maxHeight: Math.round(Math.min(max, Math.max(room, Math.min(max, FLOOR)))) };
}

/** 打开着时量 anchor 的位置，决定往哪边开、最高多少；关着时返回往下、上限 */
export function useDropPlacement(open: boolean, anchor: RefObject<HTMLElement | null>, max: number, need?: number): DropPlacement {
  const [place, setPlace] = useState<DropPlacement>({ up: false, maxHeight: max });
  useLayoutEffect(() => {
    if (!open) return;
    const measure = () => {
      const el = anchor.current;
      if (!el) return;
      const next = placeDrop(el.getBoundingClientRect(), visibleBand(el), max, need);
      setPlace((p) => (p.up === next.up && p.maxHeight === next.maxHeight ? p : next));
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, anchor, max, need]);
  return open ? place : { up: false, maxHeight: max };
}
