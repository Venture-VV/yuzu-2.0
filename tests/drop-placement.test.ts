// 下拉往哪边开（2026-12-14，ERP 供应链的浮层不压别的图层）：src/client/lib/dropPlacement.ts 的 placeDrop。
// 单据页的「添加物料」在明细最下面，以前只往下开，被底部操作条盖住、被滚动区裁掉。
import { expect } from 'vitest';
import { test } from './steps';
import { placeDrop } from '../src/client/lib/dropPlacement';

// 看得见的范围：滚动区从 130 到 648（1280 × 720 的单据页，下面是 72 高的底部操作条）
const band = { top: 130, bottom: 648 };

test('placeDrop', async ({ step }) => {
  await step('下面放得下就往下，高度用上限', () => expect(placeDrop({ top: 200, bottom: 244 }, band, 320)).toEqual({ up: false, maxHeight: 320 }));

  await step('下面不够、上面更宽敞：往上翻，高度不超过上面的空间', () => {
    // 1280 × 720 的领料单：搜索框在 570–612，下面只剩 22
    expect(placeDrop({ top: 570, bottom: 612 }, band, 320)).toEqual({ up: true, maxHeight: 320 });
    // 上面也不到 320：收成上面放得下的高度
    expect(placeDrop({ top: 400, bottom: 444 }, band, 320)).toEqual({ up: true, maxHeight: 400 - 130 - 6 - 8 });
  });
  await step('下面够 need 就不翻，哪怕上面更宽：高度收成下面的空间', () => {
    const p = placeDrop({ top: 300, bottom: 344 }, band, 320);
    expect(p.up).toBe(false);
    expect(p.maxHeight).toBe(648 - 344 - 6 - 8);
  });
  await step('下面不够但上面更挤：照旧往下，高度收成下面的空间', () => expect(placeDrop({ top: 140, bottom: 450 }, band, 320)).toEqual({ up: false, maxHeight: 648 - 450 - 6 - 8 }));

  await step('两边都很挤：至少给 96 高，不收成一条缝', () => {
    expect(placeDrop({ top: 150, bottom: 620 }, band, 320).maxHeight).toBe(96);
    // 上限比 96 还小时用上限
    expect(placeDrop({ top: 150, bottom: 620 }, band, 60).maxHeight).toBe(60);
  });
});
