// 菜品 SKU 表第 2 批 2c（店主 2026-12-14「厨房屏先不用」，SM22，docs/DISH_SKU_MATRIX.md）：「厨房屏」默认停用，
// 停用时餐厅的菜（不在水吧、果吧做的）出单就算已出餐。之前的用例是按厨房屏上开始做、做好、出餐几分钟还没上编写的：
// 在各自的准备步骤里用这里临时启用，跑完恢复原样；停用的行为由 tests/kitchen-screen.test.ts 验证。
// 改餐饮设置要店主的请求。

import { expect, type APIRequestContext } from '@playwright/test';

/** 临时启用厨房屏（原来就启用的不动）；返回恢复原样的函数（owner 已经关了的，恢复时另给一个店主的请求） */
export async function useKitchenScreen(owner: APIRequestContext): Promise<(api?: APIRequestContext) => Promise<void>> {
  const res = await owner.get('/api/admin/dining');
  expect(res.ok(), `/api/admin/dining → ${res.status()}`).toBe(true);
  const was = ((await res.json()) as { rules: { kitchenScreen?: boolean } }).rules.kitchenScreen === true;
  if (!was) {
    const put = await owner.put('/api/admin/dining/rules', { data: { kitchenScreen: true } });
    expect(put.ok(), `临时启用厨房屏 → ${put.status()} ${await put.text()}`).toBe(true);
  }
  return async (api = owner) => {
    if (was) return;
    const put = await api.put('/api/admin/dining/rules', { data: { kitchenScreen: false } });
    expect(put.ok(), `厨房屏恢复停用 → ${put.status()}`).toBe(true);
  };
}
