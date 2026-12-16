// 工作台菜单页上的文字、矩形、圆形只在某一页（店主 2026-12-16，docs/EMENU_STUDIO_1216.md 第 2 节）：只测纯函数（不连数据库、不开浏览器）。
// 「插入图片能针对某一页，增加文字却同步到每一页；我只要在一个页面加一段文字，另外一个页面可加可不加」。
import { describe, expect } from 'vitest';
import { test } from './steps';
import {
  canPinToPage,
  defaultStudioDoc,
  DocSchema,
  isPageNode,
  MENU_PAGES_BLOCK,
  PAGE_NODE_TYPES,
  pageNodesOf,
  stalePageNodes,
  unpinNode,
  validateStudioDoc,
  type StudioDoc,
  type StudioNode,
} from '@shared/studio';
import { makeButton, makeEllipse, makeFrame, makeRect, makeText, pasteNodes } from '../src/client/features/studio/model';

const pin = (n: StudioNode, page: string) => ({ ...n, page }) as StudioNode;
const withMenu = (nodes: StudioNode[]): StudioDoc => {
  const d = defaultStudioDoc('emenu');
  return { ...d, screens: { ...d.screens, menu: { ...d.screens.menu!, nodes: [...d.screens.menu!.nodes, ...nodes] } } };
};
const ids = (list: readonly StudioNode[]) => list.map((n) => n.id);

describe('菜单页上的文字、矩形、圆形只在某一页', () => {
  test('哪些能嵌、画在哪一页', async ({ step }) => {
    const text = pin({ ...makeText(100, 200, '本页推荐'), id: 't-1' } as StudioNode, '7-0');
    const rect = pin({ ...makeRect(100, 240), id: 'r-1' } as StudioNode, '7-0');
    const dot = pin({ ...makeEllipse(300, 240), id: 'e-1' } as StudioNode, '8-1');
    const every = { ...makeText(40, 40, '每页都有'), id: 't-all' } as StudioNode;
    const pages = { type: 'block', id: 'b-pages', name: '菜单页', x: 0, y: 0, w: 1024, h: 768, rotate: 0, opacity: 1, hidden: false, locked: false, block: MENU_PAGES_BLOCK, props: {} } as StudioNode;

    await step('能嵌的是图片、文字、矩形、圆形；框、按钮不能', () => {
      expect([...PAGE_NODE_TYPES]).toEqual(['image', 'text', 'rect', 'ellipse']);
      expect(canPinToPage(text)).toBe(true);
      expect(canPinToPage(rect)).toBe(true);
      expect(canPinToPage(dot)).toBe(true);
      expect(canPinToPage(makeFrame(0, 0))).toBe(false);
      expect(canPinToPage(makeButton(0, 0))).toBe(false);
      expect(isPageNode(text)).toBe(true);
      expect(isPageNode(every)).toBe(false);
    });
    await step('这一页的字照图层先后分垫在菜下面、盖在菜上面；别的页、每页都有的不算', () => {
      const nodes = [rect, pages, text, dot, every];
      expect(ids(pageNodesOf(nodes, '7-0').under)).toEqual(['r-1']);
      expect(ids(pageNodesOf(nodes, '7-0').over)).toEqual(['t-1']);
      expect(ids(pageNodesOf(nodes, '8-1').over)).toEqual(['e-1']);
      expect(pageNodesOf(nodes, '9-0')).toEqual({ under: [], over: [] });
    });
    await step('后台删了那一页：文字也列出来，改成每一页都有就去掉 page', () => {
      expect(ids(stalePageNodes([text, rect, dot, every], new Set(['7-0'])))).toEqual(['e-1']);
      const free = unpinNode(text);
      expect('page' in free).toBe(false);
      expect(unpinNode(every)).toBe(every);
    });
  });

  test('格式与校验', async ({ step }) => {
    await step('菜单页最外层的文字、矩形、圆形可以嵌在某一页；版面存得进、读得回', () => {
      const doc = withMenu([
        pin({ ...makeText(0, 0, '只这一页'), id: 't-1' } as StudioNode, '7-0'),
        pin({ ...makeRect(0, 0), id: 'r-1' } as StudioNode, '7-1'),
        pin({ ...makeEllipse(0, 0), id: 'e-1' } as StudioNode, '7-2'),
      ]);
      expect(validateStudioDoc(doc)).toEqual([]);
      const back = DocSchema.parse(JSON.parse(JSON.stringify(doc)));
      const at = (id: string) => back.screens.menu!.nodes.find((n) => n.id === id);
      expect(at('t-1')).toMatchObject({ type: 'text', page: '7-0' });
      expect(at('r-1')).toMatchObject({ type: 'rect', page: '7-1' });
      expect(at('e-1')).toMatchObject({ type: 'ellipse', page: '7-2' });
    });
    await step('起始页、框里、组件里的文字不能嵌在某一页，报的是「文字」', () => {
      const d = defaultStudioDoc('emenu');
      const onStart: StudioDoc = { ...d, screens: { ...d.screens, start: { ...d.screens.start!, nodes: [...d.screens.start!.nodes, pin({ ...makeText(0, 0), id: 't-s' } as StudioNode, '7-0')] } } };
      expect(validateStudioDoc(onStart).map((i) => i.message)).toContain('只有平板菜单「菜单页」上的文字能嵌在某一页里');
      const frame = { ...makeFrame(0, 0), children: [pin({ ...makeRect(0, 0), id: 'r-f' } as StudioNode, '7-0')] } as StudioNode;
      expect(validateStudioDoc(withMenu([frame])).map((i) => i.message)).toContain('嵌在某一页里的矩形不能放进框里');
      const withComp = { ...d, components: { 'c-1': { name: '角标', node: pin({ ...makeText(0, 0), id: 't-c' } as StudioNode, '7-0') } } } as StudioDoc;
      expect(validateStudioDoc(withComp).map((i) => i.message)).toContain('组件「角标」里的文字不能嵌在某一页里');
    });
    await step('按钮写了 page 读的时候去掉（按钮不能嵌）', () => {
      const doc = withMenu([pin({ ...makeButton(0, 0), id: 'u-1' } as StudioNode, '7-0')]);
      const back = DocSchema.parse(JSON.parse(JSON.stringify(doc)));
      expect(back.screens.menu!.nodes.find((n) => n.id === 'u-1')).not.toHaveProperty('page');
    });
  });

  test('复制到另一页', async ({ step }) => {
    const text = pin({ ...makeText(100, 200, '本页推荐'), id: 't-1' } as StudioNode, '7-0');
    await step('在菜单页上换一页贴：嵌到画布上现在这一页（另一页可加可不加）', () => {
      const r = pasteNodes(withMenu([text]), 'menu', [text], { offset: 0, pageKey: '7-3' });
      const copy = r.doc.screens.menu!.nodes.find((n) => n.id === r.ids[0]);
      expect(copy).toMatchObject({ type: 'text', page: '7-3', x: 100, y: 200 });
      // 原来那一页的那一段还在
      expect(r.doc.screens.menu!.nodes.find((n) => n.id === 't-1')).toMatchObject({ page: '7-0' });
    });
    await step('贴到起始页：不嵌', () => {
      const r = pasteNodes(withMenu([text]), 'start', [text], { offset: 16, pageKey: '7-3' });
      expect(r.doc.screens.start!.nodes.find((n) => n.id === r.ids[0])).not.toHaveProperty('page');
    });
  });
});
