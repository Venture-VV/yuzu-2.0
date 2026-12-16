// 嵌在菜单页某一页里的图（8.4.x，品牌部《电子菜单工作台需求汇总》4 第 1 条，docs/STUDIO_IMAGES.md）。前后端、平板、工作台共用的算术。
// 店主 2026-12-16 起文字、矩形、圆形也能只在某一页（「插入文字只要在一个页面加，另外一个页面可加可不加」，docs/EMENU_STUDIO_1216.md 第 2 节）。
//
// 图片、文字、矩形、圆形写了 page（「分类编号-第几页」）就只画在那一页里、跟着那一页左右翻；没写的照旧是「菜单页」这一屏的装饰、每一页都有。
// 在这一屏的节点里排在「菜单页」那一块前面的垫在菜的下面（当底图），排在后面的盖在菜的上面；顶栏、翻页圆点、每页都有的装饰
// 总在它们上面（平板上它们画在那一页里面，工作台的画布照同样画）。

import type { StudioEllipseNode, StudioImageNode, StudioNode, StudioRectNode, StudioTextNode } from './format';

/** 「菜单页」那一块（11 种版式的菜单页都画在它里面） */
export const MENU_PAGES_BLOCK = 'menu.pages';

/** 能只在某一页的几种节点：图片（8.4.x）与文字、矩形、圆形（店主 2026-12-16）。框、按钮、组件、功能块不行 */
export const PAGE_NODE_TYPES = ['image', 'text', 'rect', 'ellipse'] as const;
export type PinnableNode = StudioImageNode | StudioTextNode | StudioRectNode | StudioEllipseNode;
export type PageNode = PinnableNode & { page: string };

/** 检查、右边面板里怎么叫它们 */
export const PAGE_NODE_LABELS: Record<(typeof PAGE_NODE_TYPES)[number], string> = { image: '图片', text: '文字', rect: '矩形', ellipse: '圆形' };

/** 这种节点能只在某一页 */
export const canPinToPage = (n: StudioNode): n is PinnableNode => (PAGE_NODE_TYPES as readonly string[]).includes(n.type);

/** 嵌在某一页里的（图、文字、矩形、圆形） */
export const isPageNode = (n: StudioNode): n is PageNode => canPinToPage(n) && !!n.page;

const isPagesBlock = (n: StudioNode) => n.type === 'block' && n.block === MENU_PAGES_BLOCK;

/** 这一页的图与字：under 垫在菜下面、over 盖在菜上面（各按图层的先后，后面的在上）；藏起来的不画 */
export function pageNodesOf(nodes: readonly StudioNode[], pageKey: string | null | undefined): { under: PageNode[]; over: PageNode[] } {
  const under: PageNode[] = [];
  const over: PageNode[] = [];
  if (!pageKey) return { under, over };
  let after = false;
  for (const n of nodes) {
    if (isPagesBlock(n)) after = true;
    else if (isPageNode(n) && n.page === pageKey && !n.hidden) (after ? over : under).push(n);
  }
  return { under, over };
}

/** 这张图垫在菜的下面（图层里排在「菜单页」前面）；没有「菜单页」那一块时算盖在上面 */
export function isUnderDishes(nodes: readonly StudioNode[], id: string): boolean {
  const at = nodes.findIndex((n) => n.id === id);
  const pages = nodes.findIndex(isPagesBlock);
  return at >= 0 && pages >= 0 && at < pages;
}

/**
 * 把一张图挪到「菜单页」那一块的前面（垫在菜下面）或后面（盖在菜上面），返回新的一列（原来的不动）。
 * 已经在那一边的原样返回；挪过去的紧挨着「菜单页」——垫在下面的在其余垫着的上面，盖在上面的在其余盖着的下面。
 */
export function placeAroundPages(nodes: readonly StudioNode[], id: string, under: boolean): readonly StudioNode[] {
  const node = nodes.find((n) => n.id === id);
  if (!node || nodes.findIndex(isPagesBlock) < 0 || isUnderDishes(nodes, id) === under) return nodes;
  const rest = nodes.filter((n) => n.id !== id);
  const pages = rest.findIndex(isPagesBlock);
  const out = rest.slice();
  out.splice(under ? pages : pages + 1, 0, node);
  return out;
}

/** 新加一张图插在哪：垫在菜下面的插在「菜单页」前面，别的加到最上面（undefined） */
export function insertIndexFor(nodes: readonly StudioNode[], under: boolean): number | undefined {
  if (!under) return undefined;
  const pages = nodes.findIndex(isPagesBlock);
  return pages >= 0 ? pages : undefined;
}

/** 嵌在后台已经没有的页上的图与字（编号不在 live 里）：平板上哪一页都不画，留着只会以为放好了 */
export function stalePageNodes(nodes: readonly StudioNode[], live: ReadonlySet<string>): PageNode[] {
  return nodes.filter(isPageNode).filter((n) => !live.has(n.page));
}

/** 改成每一页都有（去掉 page） */
export function unpinNode<T extends StudioNode>(n: T): T {
  if (!isPageNode(n)) return n;
  const { page: _page, ...rest } = n;
  return rest as T;
}
