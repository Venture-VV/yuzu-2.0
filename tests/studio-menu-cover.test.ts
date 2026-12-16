// 每份菜单的氛围大图在工作台里换（店主 2026-12-16「氛围大图可以跟不同菜单在工作台里修改」，docs/EMENU_STUDIO_1216.md 第 3 节）：
// 只测纯函数（不连数据库、不开浏览器）——版面格式、这份菜单用哪张图与裁切、设与清、发布前检查。
import { describe, expect } from 'vitest';
import { test } from './steps';
import {
  checkStudioDoc,
  coverNodeFor,
  defaultStudioDoc,
  docAssets,
  DocSchema,
  EMENU_DEVICES,
  menuCoverOf,
  resolveStartCover,
  setMenuCover,
  STUDIO_MAX_MENU_COVERS,
  validateStudioDoc,
  type StudioBlockNode,
  type StudioDoc,
} from '@shared/studio';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const url = (id: string) => `/api/studio/assets/${id}`;
const coverBlock = (doc: StudioDoc) => doc.screens.start!.nodes.find((n): n is StudioBlockNode => n.type === 'block' && n.block === 'start.cover')!;

describe('每份菜单的氛围大图', () => {
  test('用哪张、裁哪里', async ({ step }) => {
    const base = defaultStudioDoc('emenu');
    const doc = setMenuCover(base, 3, { asset: A, focus: { x: 20, y: 70 }, zoom: 1.4 });
    await step('设了自己的图的菜单用它；没设的、不知道是哪份菜单的用默认那张', () => {
      expect(menuCoverOf(doc, 3)).toEqual({ asset: A, focus: { x: 20, y: 70 }, zoom: 1.4 });
      expect(resolveStartCover(doc, 3, '/api/emenu/images/9', url)).toEqual({ url: url(A), own: menuCoverOf(doc, 3) });
      expect(resolveStartCover(doc, 4, '/api/emenu/images/9', url)).toEqual({ url: '/api/emenu/images/9', own: null });
      expect(resolveStartCover(doc, null, null, url)).toEqual({ url: null, own: null });
      expect(resolveStartCover(doc, undefined, null, url).own).toBeNull();
    });
    await step('画这一块：自己的图用自己的裁切；默认那张照这一块上的', () => {
      const n = { ...coverBlock(base), focus: { x: 50, y: 10 }, zoom: 2 };
      expect(coverNodeFor(n, null)).toBe(n);
      const own = coverNodeFor(n, { asset: A, focus: { x: 20, y: 70 } });
      expect(own).toMatchObject({ x: n.x, y: n.y, w: n.w, h: n.h, props: n.props, focus: { x: 20, y: 70 } });
      // 自己的图没设放大：不带这一块上的放大
      expect(own).not.toHaveProperty('zoom');
    });
    await step('设、换、清：清到一份都没有时去掉这一项；清没设过的原样返回', () => {
      const two = setMenuCover(doc, 5, { asset: B });
      expect(Object.keys(two.menuCovers!).sort()).toEqual(['3', '5']);
      expect(setMenuCover(two, 5, { asset: A }).menuCovers!['5']).toEqual({ asset: A });
      const one = setMenuCover(two, 3, null);
      expect(Object.keys(one.menuCovers!)).toEqual(['5']);
      expect(setMenuCover(setMenuCover(one, 5, null), 5, null)).not.toHaveProperty('menuCovers');
      expect(setMenuCover(base, 7, null)).toBe(base);
      // 原来的不动
      expect(Object.keys(doc.menuCovers!)).toEqual(['3']);
    });
  });

  test('格式与检查', async ({ step }) => {
    const base = defaultStudioDoc('emenu');
    await step('存得进、读得回；版面用到的素材里有它', () => {
      const doc = setMenuCover(base, 3, { asset: A, zoom: 1.2 });
      expect(validateStudioDoc(doc)).toEqual([]);
      const back = DocSchema.parse(JSON.parse(JSON.stringify(doc)));
      expect(back.menuCovers).toEqual({ '3': { asset: A, zoom: 1.2 } });
      expect(docAssets(doc)).toContain(A);
    });
    await step('菜单编号、图的编号不对的不收；最多 60 份', () => {
      expect(DocSchema.safeParse({ ...base, menuCovers: { '0': { asset: A } } }).success).toBe(false);
      expect(DocSchema.safeParse({ ...base, menuCovers: { x: { asset: A } } }).success).toBe(false);
      expect(DocSchema.safeParse({ ...base, menuCovers: { '3': { asset: 'nope' } } }).success).toBe(false);
      const many = Object.fromEntries(Array.from({ length: STUDIO_MAX_MENU_COVERS + 1 }, (_, i) => [String(i + 1), { asset: A }]));
      expect(DocSchema.safeParse({ ...base, menuCovers: many }).success).toBe(false);
    });
    await step('小程序的版面没有按菜单换的氛围大图', () => {
      const mp = { ...defaultStudioDoc('mp'), menuCovers: { '3': { asset: A } } } as StudioDoc;
      expect(validateStudioDoc(mp).map((i) => i.message)).toContain('微信小程序没有按菜单换的氛围大图');
    });
    await step('发布前：图不在素材库里报错、大于 1 MB 提醒、在平板上发糊提醒，写菜单名字、点了跳到起始页的氛围大图', () => {
      const doc = setMenuCover(setMenuCover(base, 3, { asset: A }), 5, { asset: B });
      const cover = coverBlock(doc);
      const issues = checkStudioDoc(doc, {
        assets: new Map([[B, 2 * 1024 * 1024]]),
        menuNames: { '3': '午餐' },
        assetDims: new Map([[B, { w: 800, h: 600 }]]),
        device: EMENU_DEVICES[0],
      }).filter((i) => i.message.includes('氛围大图'));
      expect(issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ level: 'error', message: expect.stringContaining('「午餐」的氛围大图不在素材库里'), screen: 'start', nodeId: cover.id }),
          expect.objectContaining({ level: 'warn', message: expect.stringContaining('「菜单 5」的氛围大图大于 1 MB'), screen: 'start' }),
          expect.objectContaining({ level: 'warn', message: expect.stringContaining('「菜单 5」的氛围大图只有 800 × 600'), screen: 'start' }),
        ]),
      );
    });
  });
});
