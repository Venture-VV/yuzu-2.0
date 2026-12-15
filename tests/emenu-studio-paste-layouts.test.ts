// 店主 2026-12-15 转来的《工作台优化需求》（docs/EMENU_STUDIO_1215.md）：只测纯函数（不连数据库）。
// 第 1 条 复制粘贴；第 2 条 文本框宽高跟着字；第 3 条 顶对齐（连同底对齐）；第 4 条 新增版式（上传版式文件）。
import { describe, expect } from 'vitest';
import { test } from './steps';
import {
  addCustomLayout,
  applyPageToLayout,
  copyPicks,
  defaultStudioDoc,
  deleteCustomLayout,
  DocSchema,
  editSlot,
  effectiveOverride,
  layerOrder,
  LAYOUT_FILE_KIND,
  layoutFileName,
  layoutFileOf,
  pagesChangedIn,
  pagesUsingVariant,
  pageVariant,
  parseLayoutFile,
  pastePicks,
  renameCustomLayout,
  resetCustomLayout,
  resetPage,
  setPageVariant,
  uniqueLayoutName,
  validateStudioDoc,
  type EmenuScope,
  type StudioDoc,
  type StudioNode,
} from '../src/shared/studio';
import { alignPlan } from '../src/client/features/studio/snapping';
import { autoSizeAfterResize, autoTextNodes, textFitPatch } from '../src/client/features/studio/textFit';
import { findNode, insertNode, makeFrame, makeImage, makeText, pasteNodes, patchTextNode, screenOf } from '../src/client/features/studio/model';

const box = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
const L = 'duo_row';
const whole: EmenuScope = { layout: L, page: null };
const emenu = () => defaultStudioDoc('emenu');
const issuesOf = (d: StudioDoc) => validateStudioDoc(d).map((i) => i.message);

// ───────────────────────── 第 3 条 顶对齐 ─────────────────────────

describe('顶对齐、底对齐（第 3 条）', () => {
  const boxes = new Map([
    ['b', box(130, 180, 80, 20)],
    ['a', box(100, 100, 50, 40)],
    ['c', box(90, 300, 60, 60)],
  ]);

  test('对齐选区边界或指定参考项', async ({ step }) => {
    await step('不给参考：上边对到最上面的一块，底边对到最下面的一块', () => {
      expect(Object.fromEntries(alignPlan(boxes, 'top'))).toEqual({ b: { dx: 0, dy: -80 }, c: { dx: 0, dy: -200 } });
      // 最下 360
      expect(Object.fromEntries(alignPlan(boxes, 'bottom'))).toEqual({ b: { dx: 0, dy: 160 }, a: { dx: 0, dy: 220 } });
    });
    await step('给了参考（先选中的）：都对到参考，参考自己不动', () => {
      expect(Object.fromEntries(alignPlan(boxes, 'top', undefined, 'b'))).toEqual({ a: { dx: 0, dy: 80 }, c: { dx: 0, dy: -120 } });
      // 参考 b 的下沿 200
      expect(Object.fromEntries(alignPlan(boxes, 'bottom', undefined, 'b'))).toEqual({ a: { dx: 0, dy: 60 }, c: { dx: 0, dy: -160 } });
    });
  });
});

// ───────────────────────── 第 4 条 新增版式 ─────────────────────────

test('新增版式（第 4 条）', async ({ step }) => {
  const withCustom = () => addCustomLayout(emenu(), 'uwide1', { name: '两菜·宽图', base: L, slots: { 'a.photo': { design: { w: 500 } }, 'zz.nope': { design: { x: 1 } }, 'b.photo': {} } });

  await step('加进来只留基础版式里有的块、去掉空的改动；改的是它自己，11 种原来的不动', () => {
    const d = withCustom();
    expect(d.layouts?.uwide1).toEqual({ name: '两菜·宽图', base: L, slots: { 'a.photo': { design: { w: 500 } } } });
    expect(effectiveOverride(d, { layout: L, variant: 'uwide1' }, 'a.photo')).toEqual({ design: { w: 500 } });
    expect(effectiveOverride(d, whole, 'a.photo')).toBeUndefined();
    const e = editSlot(d, { layout: L, page: null, variant: 'uwide1' }, 'b.photo', () => ({ design: { h: 200 } }));
    expect(e.layouts?.uwide1?.slots['b.photo']).toEqual({ design: { h: 200 } });
    expect(e.templates).toBeUndefined();
    // 删掉了的那一种不改（不落到原来的上面）
    expect(editSlot(e, { layout: L, page: null, variant: 'ugone' }, 'b.photo', () => ({ design: { h: 1 } }))).toBe(e);
  });
  await step('一页换用新增的一种：照它画；在它上面单独改；整页恢复默认还用它；换回去单独改的去掉', () => {
    let d = setPageVariant(withCustom(), '7-0', L, 'uwide1');
    expect(d.pages?.['7-0']).toEqual({ layout: L, slots: {}, variant: 'uwide1' });
    const page: EmenuScope = { layout: L, page: '7-0' };
    expect(pageVariant(d, '7-0', L)).toBe('uwide1');
    // 基础版式对不上的不算
    expect(pageVariant(d, '7-0', 'trio_row')).toBeNull();
    expect(setPageVariant(d, '7-1', 'trio_row', 'uwide1')).toBe(d);
    expect(effectiveOverride(d, page, 'a.photo')).toEqual({ design: { w: 500 } });
    d = editSlot(d, page, 'a.photo', (o) => ({ ...o, design: { ...o.design, x: 60 } }));
    expect(d.pages?.['7-0']).toEqual({ layout: L, slots: { 'a.photo': { design: { x: 60 } } }, variant: 'uwide1' });
    expect(effectiveOverride(d, page, 'a.photo')).toEqual({ design: { w: 500, x: 60 } });
    expect(pagesChangedIn(d, L)).toEqual([]);
    expect(pagesChangedIn(d, L, 'uwide1')).toEqual(['7-0']);
    expect(resetPage(d, '7-0').pages?.['7-0']).toEqual({ layout: L, slots: {}, variant: 'uwide1' });
    expect(setPageVariant(d, '7-0', L, null).pages).toBeUndefined();
  });
  await step('「应用到同版式的所有页」写进那一页用的新增版式，不动 11 种原来的', () => {
    let d = setPageVariant(withCustom(), '7-0', L, 'uwide1');
    d = editSlot(d, { layout: L, page: '7-0' }, 'b.photo', () => ({ design: { y: 100 } }));
    const r = applyPageToLayout(d, '7-0');
    expect(r.layouts?.uwide1?.slots['b.photo']).toEqual({ design: { y: 100 } });
    expect(r.templates).toBeUndefined();
    expect(r.pages?.['7-0']).toEqual({ layout: L, slots: {}, variant: 'uwide1' });
  });
  await step('改名、整种恢复、删掉（用它的页回到基础版式）', () => {
    let d = setPageVariant(withCustom(), '7-0', L, 'uwide1');
    d = setPageVariant(d, '7-1', L, 'uwide1');
    expect(pagesUsingVariant(d, 'uwide1').sort()).toEqual(['7-0', '7-1']);
    expect(renameCustomLayout(d, 'uwide1', '  宽图  ').layouts?.uwide1?.name).toBe('宽图');
    expect(renameCustomLayout(d, 'uwide1', '  ')).toBe(d);
    expect(resetCustomLayout(d, 'uwide1').layouts?.uwide1?.slots).toEqual({});
    const r = deleteCustomLayout(d, 'uwide1');
    expect(r.layouts).toBeUndefined();
    expect(r.pages).toBeUndefined();
    // 层级照这一种算
    expect(layerOrder(withCustom(), { layout: L, variant: 'uwide1' })).toEqual(layerOrder(emenu(), whole));
  });
  await step('版面核对：基础版式要有、名字不重、块要在、页用的要还在而且基础版式对得上；格式里编号要 u 开头', () => {
    const ok = setPageVariant(withCustom(), '7-0', L, 'uwide1');
    expect(issuesOf(ok)).toEqual(issuesOf(emenu()));
    expect(DocSchema.parse(JSON.parse(JSON.stringify(ok))).layouts?.uwide1?.base).toBe(L);
    const bad: StudioDoc = {
      ...ok,
      layouts: {
        ...ok.layouts,
        uwide2: { name: '两菜·宽图', base: L, slots: {} },
        uhead1: { name: '顶栏', base: 'header', slots: {} },
        uslot1: { name: '多一块', base: L, slots: { 'z.photo': { design: { x: 1 } } } },
      },
      pages: { ...ok.pages, '7-1': { layout: 'trio_row', slots: {}, variant: 'uwide1' }, '7-2': { layout: L, slots: {}, variant: 'ugone1' } },
    };
    const msgs = issuesOf(bad).join('\n');
    expect(msgs).toContain('新增的版式里有两种都叫「两菜·宽图」');
    expect(msgs).toContain('基础版式「header」没有');
    expect(msgs).toContain('里没有「z.photo」这一块');
    expect(msgs).toContain('不是在「trio_row」上改的');
    expect(msgs).toContain('「ugone1」已经没有了');
    expect(DocSchema.safeParse({ ...ok, layouts: { X1: { name: 'a', base: L, slots: {} } } }).success).toBe(false);
  });
  await step('版式文件：导出再读回来一样；文件名去掉不能用的字', () => {
    const d = editSlot(emenu(), whole, 'a.text', () => ({ design: { w: 300 }, parts: { name: { design: { size: 30 } } } }));
    const f = layoutFileOf(d, L, null, new Date('2026-12-15T00:00:00Z'))!;
    expect(f.kind).toBe(LAYOUT_FILE_KIND);
    expect(f.base).toBe(L);
    expect(f.slots).toEqual({ 'a.text': { design: { w: 300 }, parts: { name: { design: { size: 30 } } } } });
    const r = parseLayoutFile(JSON.stringify(f));
    expect(r).toEqual({ layout: { name: f.name, base: L, slots: f.slots } });
    // 新增的一种导出的是它自己
    const c = addCustomLayout(d, 'uwide1', { name: '宽图', base: L, slots: { 'b.photo': { design: { h: 200 } } } });
    expect(layoutFileOf(c, L, 'uwide1')?.slots).toEqual({ 'b.photo': { design: { h: 200 } } });
    expect(layoutFileOf(c, 'trio_row', 'uwide1')).toBeNull();
    expect(layoutFileName('两菜/错落?')).toBe('版式-两菜-错落-.json');
  });
  await step('版式文件读不进的说清楚：不是 JSON、不是版式文件、基础版式不认识、没有的块、数不对', () => {
    const file = (o: object) => JSON.stringify({ kind: LAYOUT_FILE_KIND, version: 1, name: '试试', base: L, slots: {}, ...o });
    const err = (text: string) => ('error' in parseLayoutFile(text) ? (parseLayoutFile(text) as { error: string }).error : '');
    expect(err('{not json')).toContain('不是 JSON');
    expect(err(JSON.stringify({ hello: 1 }))).toContain('不是工作台导出的版式文件');
    expect(err(file({ version: 9 }))).toContain('格式对不上');
    expect(err(file({ base: 'nope' }))).toContain('不认识');
    expect(err(file({ slots: { 'z.photo': {} } }))).toContain('没有「z.photo」这一块');
    expect(err(file({ slots: { 'a.photo': { design: { w: 'wide' } } } }))).toContain('数不对');
    // 名字截到 16 个字，空的用基础版式的名字
    expect('layout' in parseLayoutFile(file({ name: '一'.repeat(30) })) && (parseLayoutFile(file({ name: '一'.repeat(30) })) as { layout: { name: string } }).layout.name).toBe('一'.repeat(16));
  });
  await step('名字不撞：撞了在后面加 2、3', () => {
    const d = addCustomLayout(addCustomLayout(emenu(), 'uaaa1', { name: '宽图', base: L, slots: {} }), 'uaaa2', { name: '宽图 2', base: L, slots: {} });
    expect(uniqueLayoutName(d, '窄图')).toBe('窄图');
    expect(uniqueLayoutName(d, '宽图')).toBe('宽图 3');
    expect(uniqueLayoutName(d, '  ')).toBe('新版式');
  });
});

// ───────────────────────── 第 1 条 复制粘贴 ─────────────────────────

test('版式里的复制粘贴（第 1 条）', async ({ step }) => {
  await step('整块贴到另一块（选中的）：大小、样子照复制的，位置照它原来的', () => {
    const d = editSlot(emenu(), whole, 'a.photo', () => ({ design: { w: 300 }, focus: { x: 0.2, y: 0.3 } }));
    const clip = copyPicks(d, whole, ['a.photo'])!;
    const r = pastePicks(d, whole, clip, ['b.photo']);
    expect(r.pasted).toEqual(['b.photo']);
    expect(effectiveOverride(r.doc, whole, 'b.photo')).toEqual({ design: { w: 300 }, focus: { x: 0.2, y: 0.3 } });
  });
  await step('没选中：贴到同一编号——别的页照原样搬过来（连位置）', () => {
    const p1: EmenuScope = { layout: L, page: '7-0' };
    const p2: EmenuScope = { layout: L, page: '7-1' };
    const d = editSlot(emenu(), p1, 'a.photo', () => ({ design: { x: 60, w: 300 } }));
    const r = pastePicks(d, p2, copyPicks(d, p1, ['a.photo'])!, []);
    expect(effectiveOverride(r.doc, p2, 'a.photo')).toEqual({ design: { x: 60, w: 300 } });
    expect(r.doc.templates).toBeUndefined();
  });
  await step('一组块（照片 + 菜名价格）搬到另一道菜：按第一块原来的位置摆，相对位置不变；两档都照复制的', () => {
    const d = emenu();
    const r = pastePicks(d, whole, copyPicks(d, whole, ['a.photo', 'a.text'])!, ['b.photo', 'b.text']);
    expect(r.pasted).toEqual(['b.photo', 'b.text']);
    // 照片 a→b 右移 386.2；菜名价格跟着右移，宽照 a 的 370（放大一档 b 原来 540）
    expect(effectiveOverride(r.doc, whole, 'b.text')).toEqual({ design: { x: 425.9, w: 370 }, big: { w: 370 } });
    expect(effectiveOverride(r.doc, whole, 'b.photo')).toEqual({ design: { w: 386.2 } });
  });
  await step('元素贴元素：同一个元素连位置一起；不同的元素只贴字的样子', () => {
    const d = editSlot(emenu(), whole, 'a.text', () => ({ parts: { name: { design: { size: 30, dx: 5, color: '#AA0000' } } } }));
    const clip = copyPicks(d, whole, ['a.text/name'])!;
    const same = pastePicks(d, whole, clip, ['b.text/name']);
    expect(effectiveOverride(same.doc, whole, 'b.text')?.parts?.name).toEqual({ design: { size: 30, dx: 5, color: '#AA0000' } });
    const other = pastePicks(d, whole, clip, ['b.text/price']);
    expect(effectiveOverride(other.doc, whole, 'b.text')?.parts?.price).toEqual({ design: { size: 30, color: '#AA0000' } });
    // 选中的是整块：贴到它里面的同一个元素
    const blk = pastePicks(d, whole, clip, ['b.text']);
    expect(blk.pasted).toEqual(['b.text/name']);
  });
  await step('锁定了的、类不对的、这里没有的不贴，说明原因；藏没藏、锁定、层级照目标原来的', () => {
    let d = editSlot(emenu(), whole, 'b.photo', () => ({ locked: true }));
    d = editSlot(d, whole, 'a.photo', () => ({ design: { w: 300 }, hidden: true, z: 9 }));
    const clip = copyPicks(d, whole, ['a.photo'])!;
    const r = pastePicks(d, whole, clip, ['b.photo', 'a.text', 'zz']);
    expect(r.pasted).toEqual([]);
    expect(r.skipped.map((x) => x.why)).toEqual(['锁定了', '不是同一类（照片贴照片、文字贴文字）', '这里没有这一块']);
    const t = editSlot(emenu(), { layout: 'trio_row', page: null }, 'b.photo', () => ({ z: 2 }));
    const moved = pastePicks(t, { layout: 'trio_row', page: null }, clip, ['b.photo']);
    expect(effectiveOverride(moved.doc, { layout: 'trio_row', page: null }, 'b.photo')).toMatchObject({ z: 2, design: { w: 300 } });
    expect(effectiveOverride(moved.doc, { layout: 'trio_row', page: null }, 'b.photo')?.hidden).toBeUndefined();
  });
  await step('复制一项、选中几项：每一项都贴', () => {
    const d = editSlot(emenu(), { layout: 'trio_row', page: null }, 'a.photo', () => ({ design: { h: 300 } }));
    const s: EmenuScope = { layout: 'trio_row', page: null };
    const r = pastePicks(d, s, copyPicks(d, s, ['a.photo'])!, ['b.photo', 'c.photo']);
    expect(r.pasted).toEqual(['b.photo', 'c.photo']);
    expect(effectiveOverride(r.doc, s, 'c.photo')).toEqual({ design: { h: 300 } });
  });
});

test('普通画布的复制粘贴（第 1 条）', async ({ step }) => {
  await step('框连同里面的都换编号；同一屏往右下错开', () => {
    const frame = { ...makeFrame(100, 100), children: [makeText(10, 10, '里面')] } as StudioNode;
    const d = insertNode(emenu(), 'start', frame);
    const r = pasteNodes(d, 'start', [frame], { offset: 32, pageKey: null });
    const copy = findNode(r.doc, 'start', r.ids[0]!)!.node as Extract<StudioNode, { type: 'frame' }>;
    expect(copy.id).not.toBe(frame.id);
    expect(copy.children[0]!.id).not.toBe((frame as Extract<StudioNode, { type: 'frame' }>).children[0]!.id);
    expect([copy.x, copy.y]).toEqual([frame.x + 32, frame.y + 32]);
  });
  await step('嵌在某一页的图：贴到菜单页嵌到现在这一页，贴到别的屏不嵌', () => {
    const img = { ...makeImage(0, 0, 'a1', 100, 100), page: '7-0' } as StudioNode;
    const onMenu = pasteNodes(emenu(), 'menu', [img], { offset: 0, pageKey: '7-3' });
    expect((findNode(onMenu.doc, 'menu', onMenu.ids[0]!)!.node as { page?: string }).page).toBe('7-3');
    const onStart = pasteNodes(emenu(), 'start', [img], { offset: 0, pageKey: null });
    expect((findNode(onStart.doc, 'start', onStart.ids[0]!)!.node as { page?: string }).page).toBeUndefined();
    expect(screenOf(onStart.doc, 'start').nodes.length).toBe(screenOf(emenu(), 'start').nodes.length + 1);
  });
});

// ───────────────────────── 第 2 条 文本框宽高跟着字 ─────────────────────────

test('文本框宽高跟着字（第 2 条）', async ({ step }) => {
  const t = (o: Partial<Extract<StudioNode, { type: 'text' }>> = {}) => ({ ...(makeText(100, 100) as Extract<StudioNode, { type: 'text' }>), w: 200, h: 40, ...o });

  await step('新加的文本框宽高跟着字', () => expect((makeText(0, 0) as { autoSize?: string }).autoSize).toBe('wh'));

  await step('宽高跟着字：左对齐左边不动、居中两边一起、右对齐右边不动；竖直中、下按中线、下沿', () => {
    expect(textFitPatch(t(), { w: 120, h: 33.6 })).toEqual({ w: 120, h: 33.6 });
    expect(textFitPatch(t({ align: 'center' }), { w: 120, h: 40 })).toEqual({ w: 120, h: 40, x: 140 });
    expect(textFitPatch(t({ align: 'right' }), { w: 260, h: 40 })).toEqual({ w: 260, h: 40, x: 40 });
    expect(textFitPatch(t({ valign: 'bottom' }), { w: 200, h: 80 })).toEqual({ w: 200, h: 80, y: 60 });
    expect(textFitPatch(t({ valign: 'middle' }), { w: 200, h: 80 })).toEqual({ w: 200, h: 80, y: 80 });
    // 差不到半个像素不改；没字留一个字宽、一行高
    expect(textFitPatch(t(), { w: 200.3, h: 39.8 })).toBeNull();
    expect(textFitPatch(t(), { w: 0, h: 0 })).toEqual({ w: 24, h: 33.6 });
  });
  await step('宽固定、高跟着字：只改高；固定大小的不管', () => {
    expect(textFitPatch(t({ autoSize: 'h' }), { w: 80, h: 100 })).toEqual({ w: 200, h: 100 });
    expect(textFitPatch(t({ autoSize: undefined }), { w: 80, h: 100 })).toBeNull();
  });
  await step('拉左右两边变成宽固定，拉上下、四角、Shift 等比变成固定大小；右边改宽、改高也一样', () => {
    expect(autoSizeAfterResize(t(), 'e', false)).toEqual({ autoSize: 'h' });
    expect(autoSizeAfterResize(t(), 'w', true)).toEqual({ autoSize: undefined });
    expect(autoSizeAfterResize(t(), 'se', false)).toEqual({ autoSize: undefined });
    expect(autoSizeAfterResize(t({ autoSize: undefined }), 'e', false)).toEqual({});
    expect(patchTextNode(t(), { w: 300 }, 1024, false).autoSize).toBe('h');
    expect(patchTextNode(t({ autoSize: 'h' }), { w: 300 }, 1024, false).autoSize).toBe('h');
    expect(patchTextNode(t(), { h: 90 }, 1024, false).autoSize).toBeUndefined();
    // 跟着字的改了字不在这里撑框（画布量了再改）
    expect(patchTextNode(t(), { text: { zh: '很长很长很长很长很长很长很长很长很长很长很长很长很长', en: '' } }, 1024, false).w).toBe(200);
  });
  await step('只管自由摆放的：自动排列的框里的不管', () => {
    const a = t({ id: 'ta' });
    const b = t({ id: 'tb' });
    const free = { ...makeFrame(0, 0), children: [a] } as StudioNode;
    const flow = { ...makeFrame(0, 0, undefined, 'column'), children: [b] } as StudioNode;
    expect(autoTextNodes([free, flow]).map((n) => n.id)).toEqual(['ta']);
    expect(autoTextNodes([a], true)).toEqual([]);
  });
});
