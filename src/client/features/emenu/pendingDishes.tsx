// 菜品理顺第 2 批（店主 2026-12-13 需求 ③、LS11，docs/DISH_UNIFY.md 第 4 节）：电子菜单的菜都从菜品管理里来。
//   · placementsOf：每张卡排在哪几页，版面的选菜下拉里写「已在 中式午餐 第 2 页」。
//   · 「待上平板」电子菜单第 E2 批（店主 2026-12-14 MU5）起按菜单算、按 SKU 分类补进，在「菜单」页签里（menus.tsx）。

import type { EmenuAdmin } from '@shared/emenu';

/** 每张卡排在哪几页：「中式午餐 第 2 页」 */
export function placementsOf(data: EmenuAdmin): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const c of data.categories)
    c.pages.forEach((p, i) => {
      for (const id of p.dishIds) if (id !== null) out.set(id, [...(out.get(id) ?? []), `${c.name} 第 ${i + 1} 页`]);
    });
  return out;
}
