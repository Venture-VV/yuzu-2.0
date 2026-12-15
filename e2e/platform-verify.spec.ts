// 8.0.21 浏览器验收：平台验券（docs/INTEGRATIONS_V8021.md 第 3 节，CW-H）。
// 只在当前页面模拟已接入验券，不给同一个应用里的其他流程打开模拟支付、人脸等服务。重试查合成库，不调用平台。
// 依赖演示数据（仅独立演示库），账号：店主 linlan，密码 yuzu2026。
//   · 平台核销补录页「验券对账」取不回来：写明加载失败、可以重试。
// 8.3.23 起旧版发卡台、收银台删了（店主 2026-12-03 QM9）：在旧版结账框里测的验券、核销、撤销核销、验券结果待确认随之删掉，服务端规则见 tests/platform-verify.test.ts。
import { expect, test, type Page } from '@playwright/test';
import { passPortal } from './portal';

const PASSWORD = 'yuzu2026';

async function login(page: Page, username = 'linlan') {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', PASSWORD);
  await page.getByRole('button', { name: '登录' }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });
}

test.describe('8.0.21 平台验券', () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== '门店电脑', '会写数据的流程只在门店电脑组执行');
  });

  test('「验券对账」取不回来：写明加载失败、可以重试', async ({ page }) => {
    test.setTimeout(90_000);
    await page.route('**/api/platform/verify/status', (route) => route.fulfill({ json: { mode: 'mock', enabled: true } }));
    await login(page);
    await page.route('**/api/platform/recon?*', (route) =>
      route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'UNAVAILABLE', message: '服务暂时不可用' } }) }),
    );
    await page.goto('/crm/platform');
    await page.getByRole('radio', { name: '验券对账' }).click();
    const failed = page.getByTestId('voucher-recon-error');
    await expect(failed).toBeVisible({ timeout: 20_000 });
    await page.unroute('**/api/platform/recon?*');
    const retry = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/platform/recon' && r.request().method() === 'GET');
    await failed.getByTestId('voucher-recon-error-retry').click();
    const result = await retry;
    expect(result.status()).toBe(200);
    expect(await result.json()).toMatchObject({ runs: expect.any(Array), issues: expect.any(Array) });
    await expect(page.getByTestId('voucher-recon-error')).toHaveCount(0, { timeout: 20_000 });
  });
});
