// 每份菜单的氛围大图（店主 2026-12-16「氛围大图可以跟不同菜单在工作台里修改」，docs/EMENU_STUDIO_1216.md 第 3 节）。
// 前后端、平板、工作台共用的算术：这份菜单用哪张图、裁哪里；在版面里设、清掉。
//
// 起始页（欢迎页）只有一块「氛围大图」。版面的 menuCovers 按菜单编号记这份菜单自己的图与裁切；
// 没记的菜单照旧用后台「电子菜单 → 设置」里传的那张（默认），裁切照那一块上的。

import type { StudioBlockNode, StudioDoc, StudioMenuCover } from './format';

/** 这份菜单自己的氛围大图（没设、或不知道是哪份菜单时为 null） */
export function menuCoverOf(doc: Pick<StudioDoc, 'menuCovers'>, menuId: number | null | undefined): StudioMenuCover | null {
  if (!menuId || menuId <= 0) return null;
  return doc.menuCovers?.[String(menuId)] ?? null;
}

/**
 * 起始页的氛围大图这一块该怎么画：这份菜单设了自己的图就用它（与它的裁切），否则用默认那张（defaultUrl，可能没有）与这一块上的裁切。
 * own：用的是这份菜单自己的
 */
export function resolveStartCover(
  doc: Pick<StudioDoc, 'menuCovers'>,
  menuId: number | null | undefined,
  defaultUrl: string | null,
  assetUrl: (id: string) => string,
): { url: string | null; own: StudioMenuCover | null } {
  const own = menuCoverOf(doc, menuId);
  return { url: own ? assetUrl(own.asset) : defaultUrl, own };
}

/** 画这一块时用的节点：这份菜单自己的图换上它自己的裁切（位置、大小、压暗、慢慢放大照这一块的） */
export function coverNodeFor(node: StudioBlockNode, own: StudioMenuCover | null): StudioBlockNode {
  if (!own) return node;
  const { focus: _f, zoom: _z, ...rest } = node;
  return { ...rest, ...(own.focus ? { focus: own.focus } : {}), ...(own.zoom !== undefined ? { zoom: own.zoom } : {}) };
}

/** 设这份菜单的氛围大图（null 清掉：用回默认那张）；返回新的版面，原来的不动。没变的原样返回 */
export function setMenuCover(doc: StudioDoc, menuId: number, cover: StudioMenuCover | null): StudioDoc {
  const key = String(menuId);
  const covers = { ...doc.menuCovers };
  if (cover) covers[key] = cover;
  else if (key in covers) delete covers[key];
  else return doc;
  const { menuCovers: _old, ...rest } = doc;
  return Object.keys(covers).length ? { ...rest, menuCovers: covers } : (rest as StudioDoc);
}
