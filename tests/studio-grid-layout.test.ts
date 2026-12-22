// 工作台自定义版式（店主 2026-12-16「在版式模块允许自定义创建版式，版式支持自定义添加菜品数量，一个菜品允许添加 1–2 张图片，
// 默认配上对应文字和点菜按钮」，docs/EMENU_STUDIO_1216.md 第 6 节）：只测纯函数（不连数据库、不开浏览器）。
// 拦的缺陷：编号的写法与迁移 706 的约束对不上（后台排页存不进去）；排出来的图出了内容区、互相压、文字压到下一排的图上；
// 第 2 张图不是详情大图；版面里新建、复制、改道数、删掉以后留下认不出的样子或单独改过的页；版式文件导出再上传丢了排法。
import { readFileSync } from 'node:fs';
import { describe, expect } from 'vitest';
import { test } from './steps';
import {
  EMENU_GRID_ARRANGES,
  EMENU_GRID_KEY_PATTERN,
  EMENU_GRID_MAX_DISHES,
  EMENU_LAYOUTS,
  EMENU_VARIANT_KEY_PATTERN,
  emenuLayoutInfo,
  gridLayoutKey,
  isCustomEmenuLayout,
  isEmenuLayout,
  isGridLayout,
  isVariantLayout,
  newGridLayoutKey,
  parseGridLayout,
  parseVariantLayout,
  stdBaseLayout,
  variantLayoutKey,
  type EmenuGridSpec,
} from '@shared/emenu';
import { cleanCrops, cropSlots } from '@shared/emenu-crops';
import {
  addCustomLayout,
  addGridLayout,
  applyPageToLayout,
  changeGridSpec,
  checkStudioDoc,
  copyGridLayout,
  defaultStudioDoc,
  deleteCustomLayout,
  deleteGridLayout,
  DocSchema,
  editSlot,
  effectiveOverride,
  emenuLayoutIssues,
  emenuTemplate,
  EMENU_DEVICES,
  findSlotDef,
  gridLayoutsOf,
  layoutFileOf,
  layoutName,
  layoutNameTaken,
  layoutPinOf,
  newGridKey,
  pagePinOf,
  parseLayoutFile,
  renameGridLayout,
  setSlotFlags,
  setSlotSpot,
  showsOnPage,
  validateStudioDoc,
  type StudioDoc,
  type StudioNode,
} from '@shared/studio';
import { pinName } from '../src/client/features/studio/tplPins';
import { makeText } from '../src/client/features/studio/model';

const ALL: EmenuGridSpec[] = EMENU_GRID_ARRANGES.flatMap((arrange) =>
  Array.from({ length: EMENU_GRID_MAX_DISHES }, (_, i) => i + 1).flatMap((dishes) => ([1, 2] as const).map((photos) => ({ dishes, photos, arrange }))),
);
const label = (g: EmenuGridSpec) => `${g.dishes} 道 · ${g.photos} 张 · ${g.arrange}`;
/** 放大一档的字大约是原样的 1.4 倍：文字块（菜名、英文名、介绍、价格）按这个高核对压不压别的图 */
const BIG = 1.4;
const errors = (doc: StudioDoc) =>
  validateStudioDoc(doc)
    .filter((i) => i.level === 'error')
    .map((i) => i.message);
const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5;

describe('自定义版式的编号', () => {
  test('几道、几张、怎么排写在编号里；与迁移 706 的约束一字不差', async ({ step }) => {
    await step('48 种排法都能拼、能读回来；最长的也放得进版面的版式名（24 个字符）', () => {
      for (const g of ALL) {
        const key = gridLayoutKey(g, 'zzzz');
        expect(parseGridLayout(key), key).toEqual(g);
        expect(key.length, key).toBeLessThanOrEqual(24);
        expect(isEmenuLayout(key)).toBe(true);
        expect(DocSchema.safeParse({ ...defaultStudioDoc('emenu'), templates: { [key]: {} }, grids: { [key]: { name: 'x' } } }).success, key).toBe(true);
      }
    });
    await step('不是这种写法的不认：11 种照旧认', () => {
      for (const bad of [
        'grid_nine_one_row_abc',
        'grid_four_three_row_abc',
        'grid_four_one_col_abc',
        'grid_four_one_row',
        'grid_four_one_row_abcde',
        'grid_four_one_row_AB',
        'xgrid_four_one_row_ab',
      ]) {
        expect(parseGridLayout(bad), bad).toBeNull();
        expect(isEmenuLayout(bad), bad).toBe(false);
      }
      expect(isEmenuLayout('trio_row')).toBe(true);
      expect(isGridLayout('trio_row')).toBe(false);
      expect(() => gridLayoutKey({ dishes: 9, photos: 1, arrange: 'row' }, 'abc')).toThrow();
    });
    await step('迁移 706 的约束用的就是这个写法', () => {
      const sql = readFileSync(new URL('../src/server/migrations/706_emenu_grid_layout.sql', import.meta.url), 'utf8');
      expect(sql).toContain(`'${EMENU_GRID_KEY_PATTERN}'`);
    });
    await step('新编号不撞已有的（后缀三个字母，撞了再取）', () => {
      const g: EmenuGridSpec = { dishes: 4, photos: 2, arrange: 'row' };
      let n = 0;
      const seq = () => [0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5][n++ % 9]!;
      const taken = [gridLayoutKey(g, 'aaa'), gridLayoutKey(g, 'aaa')];
      expect(newGridLayoutKey(g, taken, seq)).toBe(gridLayoutKey(g, 'nnn'));
    });
    await step('名字、几道菜：11 种照旧，自定义的照编号算', () => {
      expect(emenuLayoutInfo('trio_row')).toMatchObject({ label: '三菜 · 等宽', slots: 3 });
      expect(emenuLayoutInfo('grid_four_two_row_abc')).toMatchObject({ label: '自定义 · 4 道 · 每道 2 张图 · 一排', slots: 4, titled: false });
      expect(emenuLayoutInfo('grid_x').slots).toBe(0);
    });
  });
});

describe('各块默认在哪', () => {
  test('48 种排法：每道菜有图有字；图在内容区里、不互相压；文字压不到别的图', async ({ step }) => {
    for (const g of ALL) {
      await step(label(g), () => {
        const t = emenuTemplate(gridLayoutKey(g, 'abc'))!;
        expect(t.slots).toHaveLength(g.dishes * (g.photos + 1));
        const photos = t.slots.filter((s) => s.kind === 'photo');
        const texts = t.slots.filter((s) => s.kind === 'text');
        for (let i = 0; i < g.dishes; i++) {
          const mine = photos.filter((s) => s.dish === i);
          expect(mine.map((s) => s.source)).toEqual(g.photos === 2 ? ['image', 'detail'] : ['image']);
          // 第 2 张图用详情大图，没有时用餐品图（WP9）
          if (g.photos === 2) expect(mine[1]).toMatchObject({ fallback: true });
          expect(texts.filter((s) => s.dish === i)).toHaveLength(1);
        }
        for (const p of photos) {
          expect(p.w, p.key).toBeGreaterThan(40);
          expect(p.h, p.key).toBeGreaterThan(40);
          expect(p.x).toBeGreaterThanOrEqual(40 - 0.1);
          expect(p.x + p.w).toBeLessThanOrEqual(984 + 0.1);
          expect(p.y).toBeGreaterThanOrEqual(133.8 - 0.1);
          expect(p.y + p.h).toBeLessThanOrEqual(728 + 0.1);
        }
        for (const [i, a] of photos.entries()) for (const b of photos.slice(i + 1)) expect(overlap(a, b), `${a.key} × ${b.key}`).toBe(false);
        for (const s of texts) {
          // 放大一档的文字块：y 照 big（没写跟原样），高按 1.4 倍
          const box = { x: s.x, y: s.big?.y ?? s.y, w: s.w, h: s.h * BIG };
          expect(box.y + box.h, s.key).toBeLessThanOrEqual(768);
          expect(box.x + box.w, s.key).toBeLessThanOrEqual(984 + 0.1);
          for (const p of photos) expect(overlap(box, p), `${s.key} × ${p.key}`).toBe(false);
        }
      });
    }
  });

  test('同样排法、后缀不同的编号共用一组块；块能改（与 11 种一样的改法）', async ({ step }) => {
    await step('块按编号找得到；裁切照这些图片位置收拾', () => {
      const a = emenuTemplate('grid_three_two_rows_abc')!;
      const b = emenuTemplate('grid_three_two_rows_xyz')!;
      expect(a.slots).toBe(b.slots);
      expect(a.layout).toBe('grid_three_two_rows_abc');
      expect(findSlotDef('grid_three_two_rows_xyz', 'c.detail')?.label).toBe('第 3 道的第 2 张图');
      expect(findSlotDef('grid_three_one_rows_xyz', 'c.detail')).toBeUndefined();
      expect(cropSlots('grid_two_two_side_abc').map((s) => s.key)).toEqual(['a.photo', 'a.detail', 'b.photo', 'b.detail']);
      expect(cleanCrops('grid_two_one_side_abc', { 'a.photo': { x: 10, y: 20, zoom: 1.5 }, 'a.detail': { x: 1, y: 1, zoom: 1 } })).toEqual({ 'a.photo': { x: 10, y: 20, zoom: 1.5 } });
    });
    await step('挪一块、藏一块与 11 种一样存在 templates[编号]', () => {
      let doc = defaultStudioDoc('emenu');
      doc = setSlotSpot(doc, 'grid_four_one_row_abc', 'a.photo', 'design', { x: 60 });
      doc = setSlotFlags(doc, 'grid_four_one_row_abc', 'b.text', { hidden: true });
      expect(doc.templates?.grid_four_one_row_abc).toEqual({ 'a.photo': { design: { x: 60 } }, 'b.text': { hidden: true } });
      expect(errors(doc)).toEqual([]);
    });
  });
});

describe('版面里新建、复制、改道数、删掉', () => {
  const base = defaultStudioDoc('emenu');
  const four: EmenuGridSpec = { dishes: 4, photos: 2, arrange: 'row' };

  test('一种自定义版式从新建到删掉', async ({ step }) => {
    const key = newGridKey(base, four);
    let doc = addGridLayout(base, key, '四菜 · 一排 · 两图');
    await step('新建：记名字；编号不撞版面里有的、菜单里用着的', () => {
      expect(doc.grids).toEqual({ [key]: { name: '四菜 · 一排 · 两图' } });
      expect(gridLayoutsOf(doc)).toEqual([{ key, name: '四菜 · 一排 · 两图', spec: four }]);
      expect(layoutName(doc, key)).toBe('四菜 · 一排 · 两图');
      expect(layoutName(base, key)).toBe('自定义 · 4 道 · 每道 2 张图 · 一排');
      expect(layoutNameTaken(doc, '四菜 · 一排 · 两图')).toBe(true);
      expect(layoutNameTaken(doc, '四菜 · 一排 · 两图', key)).toBe(false);
      expect(addGridLayout(doc, key, '重复')).toBe(doc);
      let n = 0;
      const fixed = () => [0, 0, 0, 0.1, 0.1, 0.1][n++ % 6]!;
      expect(newGridKey(doc, four, [gridLayoutKey(four, 'aaa')], fixed)).toBe(gridLayoutKey(four, 'ccc'));
      expect(DocSchema.safeParse(doc).success).toBe(true);
      expect(checkStudioDoc(doc, { device: EMENU_DEVICES[0]! }).filter((i) => i.level === 'error')).toEqual([]);
    });
    doc = setSlotSpot(doc, key, 'a.text', 'design', { w: 200 });
    doc = { ...doc, pages: { '5-0': { layout: key, slots: { 'a.photo': { hidden: true } } } } };
    await step('改名；照它复制一份（样子带上、同样的排法换编号）', () => {
      doc = renameGridLayout(doc, key, '四菜');
      expect(doc.grids?.[key]?.name).toBe('四菜');
      const to = newGridKey(doc, four);
      const copied = copyGridLayout(doc, key, to, '四菜 副本');
      expect(copied.grids?.[to]?.name).toBe('四菜 副本');
      expect(copied.templates?.[to]).toEqual(doc.templates?.[key]);
      expect(copied.templates?.[to]).not.toBe(doc.templates?.[key]);
      // 排法不一样的编号不能当副本
      expect(copyGridLayout(doc, key, gridLayoutKey({ ...four, dishes: 3 }, 'abc'), 'x')).toBe(doc);
    });
    await step('改道数：换编号、名字带过去，原来挪过的、单独改过的页去掉', () => {
      const to = newGridKey(doc, { dishes: 6, photos: 1, arrange: 'rows' });
      const changed = changeGridSpec(doc, key, to);
      expect(changed.grids).toEqual({ [to]: { name: '四菜' } });
      expect(changed.templates?.[key]).toBeUndefined();
      expect(changed.templates?.[to]).toBeUndefined();
      expect(changed.pages).toBeUndefined();
      expect(errors(changed)).toEqual([]);
    });
    await step('删掉：名字、样子、单独改过的页、照它复制出来的另一种一起去掉', () => {
      const withVariant: StudioDoc = { ...doc, layouts: { uabcd1234: { name: '旧副本', base: key, slots: {} } }, pages: { ...doc.pages, '6-1': { layout: key, slots: {}, variant: 'uabcd1234' } } };
      const gone = deleteGridLayout(withVariant, key);
      expect(gone.grids).toBeUndefined();
      expect(gone.templates).toBeUndefined();
      expect(gone.layouts).toBeUndefined();
      expect(gone.pages).toBeUndefined();
      expect(deleteGridLayout(base, key)).toBe(base);
    });
  });

  test('版面格式与发布前检查', async ({ step }) => {
    const key = gridLayoutKey(four, 'abc');
    await step('编号写法不对、名字空的存不进去；最多 40 种', () => {
      expect(DocSchema.safeParse({ ...base, grids: { grid_four_two_row: { name: 'x' } } }).success).toBe(false);
      expect(DocSchema.safeParse({ ...base, grids: { [key]: { name: ' ' } } }).success).toBe(false);
      const many = Object.fromEntries(
        Array.from({ length: 41 }, (_, i) => [gridLayoutKey(four, String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26))), { name: `第${i}种` }]),
      );
      expect(DocSchema.safeParse({ ...base, grids: many }).success).toBe(false);
    });
    await step('重名、块认不出、不是平板菜单的报红', () => {
      const two = { ...base, grids: { [key]: { name: '四菜' }, [gridLayoutKey(four, 'xyz')]: { name: '四菜' } } };
      expect(errors(two).join()).toContain('自定义版式里有两种都叫「四菜」');
      const clash: StudioDoc = { ...base, grids: { [key]: { name: '四菜' } }, layouts: { uabcd1234: { name: '四菜', base: 'trio_row', slots: {} } } };
      expect(errors(clash).join()).toContain('新增的版式「四菜」与一种自定义版式重名');
      const badSlot: StudioDoc = { ...base, grids: { [key]: { name: '四菜' } }, templates: { [key]: { 'e.photo': { hidden: true } } } };
      expect(errors(badSlot).join()).toContain('e.photo');
      expect(errors({ ...defaultStudioDoc('mp'), grids: { [key]: { name: '四菜' } } })).toContain('微信小程序没有自定义版式');
    });
    await step('排版检查照自定义版式的名字报（把菜名价格整块藏了）', () => {
      let doc: StudioDoc = { ...base, grids: { [key]: { name: '四菜' } } };
      doc = setSlotFlags(doc, key, 'b.text', { hidden: true });
      const issues = emenuLayoutIssues(doc);
      expect(issues.some((i) => i.message.includes('「四菜」') && i.target.layout === key)).toBe(true);
    });
  });

  test('版式文件：自定义版式导出再上传，排法与改过的样子都在', async ({ step }) => {
    const key = gridLayoutKey(four, 'abc');
    let doc: StudioDoc = { ...base, grids: { [key]: { name: '四菜' } } };
    doc = setSlotSpot(doc, key, 'a.photo', 'design', { x: 50 });
    const file = layoutFileOf(doc, key, null)!;
    await step('导出：名字是起的名字，base 是编号', () => {
      expect(file).toMatchObject({ name: '四菜', base: key, slots: { 'a.photo': { design: { x: 50 } } } });
    });
    await step('上传：认得出编号；块对不上的不收', () => {
      const r = parseLayoutFile(JSON.stringify(file));
      expect('layout' in r && r.layout).toMatchObject({ name: '四菜', base: key });
      // 每道一张图的没有第 2 张图那一块
      const wrong2 = parseLayoutFile(JSON.stringify({ ...file, slots: { 'd.detail': { hidden: true } }, base: gridLayoutKey({ ...four, photos: 1 }, 'abc') }));
      expect('error' in wrong2 && wrong2.error).toContain('没有「d.detail」');
    });
  });
});

describe('基于内置 11 种的衍生版式统一进电子菜单（2026-12-22，UL1–UL4）', () => {
  test('衍生版式编号 var_<基础版式>_u<编号> 与迁移 1079 约束一字不差', async ({ step }) => {
    await step('11 种都能拼出、解析、归入 isEmenuLayout / isCustomEmenuLayout，并与迁移 1079 正则一致', () => {
      for (const b of EMENU_LAYOUTS) {
        const key = variantLayoutKey(b, 'u1234abcd');
        expect(parseVariantLayout(key), key).toEqual({ base: b, id: 'u1234abcd' });
        expect(isVariantLayout(key)).toBe(true);
        expect(isCustomEmenuLayout(key)).toBe(true);
        expect(isEmenuLayout(key)).toBe(true);
        expect(stdBaseLayout(key)).toBe(b);
        expect(emenuLayoutInfo(key).slots).toBe(emenuLayoutInfo(b).slots);
        expect(emenuLayoutInfo(key).titled).toBe(emenuLayoutInfo(b).titled);
        expect(emenuTemplate(key)?.slots).toBe(emenuTemplate(b)?.slots);
      }
      const sql = readFileSync(new URL('../src/server/migrations/1079_emenu_variant_layout.sql', import.meta.url), 'utf8');
      expect(sql).toContain(`'${EMENU_VARIANT_KEY_PATTERN}'`);
    });
    await step('写法不对的衍生编号一律拒绝；基础版式和 grid_ 照旧各归其类', () => {
      for (const bad of ['var_unknown_u1234', 'var_cover_x1234', 'var_cover_u12', 'var_cover_u1234567890123456', 'var_cover_U1234', 'var_grid_four_one_row_abc_u1234']) {
        expect(parseVariantLayout(bad), bad).toBeNull();
        expect(isVariantLayout(bad), bad).toBe(false);
        expect(isEmenuLayout(bad), bad).toBe(false);
      }
      expect(stdBaseLayout('cover')).toBe('cover');
      expect(stdBaseLayout('grid_four_one_row_abc')).toBeNull();
      expect(() => variantLayoutKey('cover', 'bad')).toThrow();
    });
  });

  test('衍生版式读写、单页覆盖、应用到所有页、钉住图文与删除清理', async ({ step }) => {
    const base = defaultStudioDoc('emenu');
    const id = 'u1234abcd';
    const vKey = variantLayoutKey('duo_stagger', id);
    let doc = addCustomLayout(base, id, { name: '两菜·错落 副本', base: 'duo_stagger', slots: { 'a.photo': { design: { w: 420 } } } });

    await step('通过新编号 var_… 能读写整种版式、查名、裁切与导出再导入', () => {
      expect(layoutName(doc, vKey)).toBe('两菜·错落 副本');
      expect(layoutName(base, vKey)).toBe('自定义 · 两菜 · 错落');
      expect(cropSlots(vKey).map((s) => s.key)).toEqual(cropSlots('duo_stagger').map((s) => s.key));
      expect(effectiveOverride(doc, { layout: vKey }, 'a.photo')).toEqual({ design: { w: 420 } });
      doc = editSlot(doc, { layout: vKey, page: null }, 'b.photo', () => ({ design: { h: 280 } }));
      expect(doc.layouts?.[id]?.slots['b.photo']).toEqual({ design: { h: 280 } });
      expect(doc.templates).toBeUndefined();
      const file = layoutFileOf(doc, vKey, null)!;
      expect(file).toMatchObject({ name: '两菜·错落 副本', base: 'duo_stagger', slots: { 'a.photo': { design: { w: 420 } }, 'b.photo': { design: { h: 280 } } } });
      const back = parseLayoutFile(JSON.stringify({ ...file, base: vKey }));
      expect('layout' in back && back.layout.base).toBe('duo_stagger');
    });

    await step('单页覆盖存在 pages[k]（layout = var_…），能过格式校验、应用到整种版式并同步排版检查', () => {
      doc = editSlot(doc, { layout: vKey, page: '5-0' }, 'a.photo', (o) => ({ ...o, design: { ...o.design, x: 55 } }));
      expect(doc.pages?.['5-0']).toEqual({ layout: vKey, slots: { 'a.photo': { design: { x: 55 } } } });
      expect(DocSchema.safeParse(doc).success).toBe(true);
      expect(errors(doc)).toEqual([]);
      expect(effectiveOverride(doc, { layout: vKey, page: '5-0' }, 'a.photo')).toEqual({ design: { w: 420, x: 55 } });
      const applied = applyPageToLayout(doc, '5-0');
      expect(applied.layouts?.[id]?.slots['a.photo']).toEqual({ design: { w: 420, x: 55 } });
      expect(applied.pages).toBeUndefined();
      // 排版检查指到 var_… 且写自定义名
      const hidden = editSlot(doc, { layout: vKey, page: null }, 'a.text', () => ({ hidden: true }));
      const issues = emenuLayoutIssues(hidden);
      expect(issues.some((i) => i.message.includes('「两菜·错落 副本」') && i.target.layout === vKey)).toBe(true);
    });

    await step('钉在衍生版式上的图文与历史 u 编号互通，删掉版式后连同单页覆盖与图文一并清理', () => {
      expect(layoutPinOf(vKey)).toBe(id);
      expect(pagePinOf(doc, '5-0', vKey)).toBe(id);
      expect(pinName(doc, vKey)).toBe('两菜·错落 副本');
      expect(pinName(base, vKey)).toBeNull();
      const pinned = { ...makeText(100, 500, '贴纸'), id: 'p1', onLayout: id } as StudioNode;
      expect(showsOnPage(pinned, '5-0', vKey)).toBe(true);
      const withPin: StudioDoc = { ...doc, screens: { ...doc.screens, menu: { ...doc.screens.menu!, nodes: [...doc.screens.menu!.nodes, pinned] } } };
      const gone = deleteCustomLayout(withPin, id);
      expect(gone.layouts).toBeUndefined();
      expect(gone.pages).toBeUndefined();
      expect(gone.screens.menu!.nodes.some((n) => n.id === 'p1')).toBe(false);
    });
  });
});
