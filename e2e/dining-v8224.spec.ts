// 8.2.4 餐饮浏览器验收（docs/V8224_DINING.md）：后台建包房房型、桌台挂房型；餐饮规则里的门店服务费、返台时限。
// 分组默认档口（8.2.4）菜品 SKU 表第 3 批 3a 删掉（SM8）：餐饮设置那一处换成「去菜品管理改」，这里点过去、再回来。
// 依赖演示数据（仅独立演示库）；账号：店主 linlan，密码 yuzu2026。房型名带随机后缀，可重复执行（房型不删，留着停用也行）。
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { TablesAdmin } from '../src/shared/dining';
import { passPortal } from './portal';

const PASSWORD = 'yuzu2026';

async function login(page: Page, username: string) {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', PASSWORD);
  await page.getByRole('button', { name: '登录' }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });
}

test.describe('8.2.4 餐饮后台', () => {
  test('建房型（低消 + 中消按人数）→ 列表写明低消与中消；餐饮设置里「去菜品管理改」点过去、再回来', async ({ page }) => {
    await login(page, 'linlan');
    const name = `E2E${randomUUID().slice(0, 4)}`;
    await page.goto('/admin/dining/tables');
    await page.getByTestId('room-type-new').click();
    await page.getByTestId('room-type-name').fill(name);
    await page.getByTestId('room-type-min').fill('500');
    await page.getByTestId('room-type-mid').fill('300');
    await page.getByLabel('或人数不超过').fill('2');
    await page.getByTestId('room-type-save').click();
    await expect(page.getByTestId(`room-type-${name}`)).toContainText('低消 ¥500.00 · 中消 ¥300.00（2 人以下）');
    const admin = (await (await page.request.get('/api/admin/dining/tables')).json()) as TablesAdmin;
    expect(admin.roomTypes.find((r) => r.name === name)).toMatchObject({ chargeMode: 'min_spend', minSpend: 50000, midSpend: 30000, midMaxGuests: 2 });

    // 菜品管理只在开了餐饮功能时显示（「← 回到…」也在里面）。同一通道里先跑的 dining-817 结束时会关掉餐饮：
    // 这里先开，用完照原样关回去（#610 CI 分通道时发现，与它在不在同一通道无关）
    const rules = ((await (await page.request.get('/api/admin/dining')).json()) as { rules: { enabled: boolean } }).rules;
    const turnOn = async (enabled: boolean) => {
      const res = await page.request.put('/api/admin/dining/rules', { data: { enabled } });
      expect(res.ok(), await res.text()).toBe(true);
    };
    if (!rules.enabled) await turnOn(true);
    try {
      // 菜单配置第 1 批（店主 2026-12-10）：「餐饮规则」「档口与出品」合成「餐饮设置」一页
      await page.goto('/admin/dining/settings');
      await expect(page.getByTestId('dining-group-stations')).toHaveCount(0);
      await expect(page.getByTestId('dining-groups-editor')).toHaveCount(0);
      const jump = page.getByTestId('dining-rules-card').getByTestId('dish-manage-link');
      await expect(jump).toHaveText('去菜品管理改');
      await jump.click();
      await expect(page).toHaveURL(/\/admin\/dining\/dishes\?/);
      await expect(page.getByTestId('dishes-jump-back')).toHaveText('← 回到餐饮设置');
      await page.getByTestId('dishes-jump-back').click();
      await expect(page).toHaveURL(/\/admin\/dining\/settings$/);

      await expect(page.getByTestId('dining-service-fee')).toBeVisible();
      await expect(page.getByTestId('dining-return-window')).toHaveValue('30');
    } finally {
      if (!rules.enabled) await turnOn(false);
    }
  });
});
