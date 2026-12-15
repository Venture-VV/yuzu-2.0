// WCP 应用工作台 · 差评公示（docs/CS_REVIEWS.md；迁移 912、968）：
//   · 从 WCP 应用工作台（/admin/apps）进入「差评公示」（/admin/cs-reviews）；旧地址 /crm/cs-reviews 自动跳转；
//   · 多部门勾选登记差评 → 实时预览多部门负责人抄送 → 公示栏与领奖台展示；
//   · 实时评查按顺序改成「已核实」、多选责任人同步部门负责人、评查结论下方导入图片；
//   · 设置页签切换应用总开关（关闭与恢复开启）；
//   · 全店差评公示页（/crm/cs-board）可看改进关注榜与实时动态。

import { expect, test, type Page } from '@playwright/test';
import { passPortal } from './portal';

const PASSWORD = 'yuzu2026';
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

async function login(page: Page, username: string) {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', PASSWORD);
  await page.getByRole('button', { name: '登录' }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });
}

test.describe('WCP 应用工作台：差评公示', () => {
  test('应用工作台入口 → 多部门登记 → 实时评查多选责任人与导图 → 应用开关 → 差评公示', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== '门店电脑', '会登记差评，只在门店电脑尺寸跑一次');
    await login(page, 'linlan');
    const content = `测试差评 ${Date.now() % 1_000_000}：水吧出餐慢且前厅指引不清`;

    // 从 WCP 应用工作台进入差评公示
    await page.goto('/admin/apps');
    await expect(page.getByTestId('apps-card-csReviews')).toContainText('差评公示');
    await page.getByTestId('apps-open-csReviews').click();
    await expect(page).toHaveURL(/\/admin\/cs-reviews/);

    // 登记差评：勾选多个部门联动
    await page.getByTestId('cs-add').click();
    await page.getByTestId('cs-new-dept-front').click();
    await page.getByTestId('cs-new-dept-kitchen').click();
    await expect(page.getByTestId('cs-new-head')).toContainText(/抄送|提醒|没有负责人/);
    await page.locator('#cs-new-content').fill(content);
    await page.getByTestId('cs-submit').click();

    // 保存后跳到实时评查的这一条
    await expect(page).toHaveURL(/\/admin\/cs-reviews\/review\?review=\d+/);
    const panel = page.getByTestId('cs-review-panel');
    await expect(panel).toContainText(content);
    await expect(panel).toContainText('前厅部');
    await expect(panel).toContainText('出品部');

    // 按顺序走：待评查只能改成已核实
    const options = await page.locator('#cs-status-next option').allTextContents();
    expect(options).toEqual(['待评查（不改）', '已核实']);

    // 多选责任人（勾选前两位在职员工）+ 导入评查图片
    const ownerPicker = page.getByTestId('cs-owner-picker');
    const ownerBoxes = ownerPicker.locator('[data-testid^="cs-owner-opt-"]');
    const count = await ownerBoxes.count();
    if (count > 0) await ownerBoxes.nth(0).click();
    if (count > 1) await ownerBoxes.nth(1).click();

    await page.locator('#cs-note').fill('查了监控，已确认多部门责任人并附现场截图');
    await page.getByTestId('cs-review-images-input').setInputFiles({
      name: 'review-proof.png',
      mimeType: 'image/png',
      buffer: TINY_PNG,
    });
    await expect(page.getByTestId('cs-review-images').locator('img')).toHaveCount(1);

    await page.getByTestId('cs-review-submit').click();
    await expect(panel.getByText('已核实').first()).toBeVisible();
    await expect(page.getByTestId('cs-timeline')).toContainText('查了监控，已确认多部门责任人并附现场截图');
    await expect(page.getByTestId('cs-activity')).toContainText(content.slice(0, 12));

    // 公示栏：改进关注榜、日期快捷与表格筛选
    await page.getByRole('link', { name: '公示栏' }).click();
    await expect(page.getByTestId('cs-podium-1')).toBeVisible();
    await page.getByRole('radiogroup', { name: '日期范围' }).getByRole('radio', { name: '全部' }).click();
    await page.getByTestId('cs-filter-clear').click();
    await expect(page.getByTestId('cs-filter-clear')).toHaveCount(0);
    await page.locator('#cs-q').fill(content.slice(0, 12));
    const row = page.getByTestId('cs-table').locator('tr', { hasText: content });
    await expect(row).toBeVisible();
    await expect(row).toContainText('已核实');

    // 设置页签：验证应用开关切换并恢复开启
    await page.getByTestId('subnav-settings').click();
    await expect(page.getByTestId('cs-settings-state')).toHaveText('已开启');
    await page.getByTestId('cs-settings-toggle').click();
    await expect(page.getByTestId('cs-settings-state')).toHaveText('已关闭');
    await expect(page.getByTestId('cs-closed-banner')).toBeVisible();
    await page.getByTestId('cs-settings-toggle').click();
    await expect(page.getByTestId('cs-settings-state')).toHaveText('已开启');

    // 旧地址 /crm/cs-reviews 自动重定向至 /admin/cs-reviews
    await page.goto('/crm/cs-reviews');
    await expect(page).toHaveURL(/\/admin\/cs-reviews/);

    // 全店差评公示页（/crm/cs-board）：可看关注榜、实时动态与差评
    await page.goto('/crm/cs-board');
    const podium = page.getByTestId('cs-podium');
    await expect(podium.getByTestId('cs-podium-1')).toBeVisible();
    await podium.getByRole('radiogroup', { name: '关注榜的时间范围' }).getByRole('radio', { name: '近 7 天' }).click();
    await expect(podium.getByRole('heading', { name: '近 7 天差评量 TOP 3' })).toBeVisible();
    await expect(page.getByTestId('cs-podium-updated')).toContainText('每分钟自动更新');
    await expect(page.getByTestId('cs-activity')).toContainText(content.slice(0, 12));
    const all = page.getByRole('radio', { name: '全店' });
    if (await all.isVisible()) await all.click();
    await page.locator('#cs-q').fill(content.slice(0, 12));
    await expect(page.getByTestId('cs-table').locator('tr', { hasText: content })).toBeVisible();
  });
});
