// 进化线 F15（2026-12-22）浏览器验收：后台填了不起作用、有条件才起作用的格子，旁边写着一句话；加了字以后页面不横向滚。
// 只读（打开弹窗看字，不保存）；依赖演示数据（仅独立演示库），账号：店主 linlan，密码 yuzu2026。
import { expect, test, type Page } from '@playwright/test';
import { passPortal } from './portal';

async function login(page: Page) {
  await page.goto('/login');
  await page.fill('#username', 'linlan');
  await page.fill('#password', 'yuzu2026');
  await page.getByRole('button', { name: '登录' }).click();
  await passPortal(page);
  await page.waitForURL((u) => !u.pathname.startsWith('/login'));
}
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

test('充值套餐：列表、说明、赠金格都写着填的赠金不生效、去哪改', async ({ page }) => {
  await login(page);
  await page.goto('/admin/catalog/plans');
  await expect(page.getByText('套餐里填的赠金不生效；比例在「会员体系 → 会员规则」改')).toBeVisible();
  await expect(page.getByRole('button', { name: /常泡 500/ })).toContainText('填的赠金 ¥50.00 不生效');
  await expect(page.getByRole('button', { name: /轻享 300/ })).toContainText('赠金按档位比例送');
  await noSideScroll(page);
  await page.getByRole('button', { name: /常泡 500/ }).click();
  const dialog = page.getByRole('dialog', { name: '编辑充值套餐' });
  await expect(dialog.getByText('现在不生效：赠金按会员档位的比例送，在「会员体系 → 会员规则」改')).toBeVisible();
  // 格子保留，已填的值不动
  await expect(dialog.locator('#c-bonus')).toHaveValue('50');
});

for (const [path, words] of [
  ['/admin/tags/rules', ['现在不起作用：发卡台点「超时加收」时金额由员工自己填']],
  ['/admin/dictionaries', ['现在没有页面用它：发卡台「取消发牌」的原因是固定的几条', '现在没有页面用它：发卡台「超时加收」的原因由员工自己填']],
  ['/admin/membership/benefits?view=vip', ['要勾上「VIP 柜只许等级够的会员用」才起作用']],
  ['/admin/stores', ['现在只用到名称；税号、地址电话、开户行、账号只作记录']],
  ['/erp/settings/inventory', ['这里改了不生效，保存后还是原来的数']],
  ['/erp/settings/expenses', ['现在不起作用：不管多少钱，每张报销都要审批']],
] as const) {
  test(`${path}：不起作用的格子写清楚了，页面不横向滚`, async ({ page }) => {
    await login(page);
    await page.goto(path);
    for (const w of words) await expect(page.getByText(w).first()).toBeVisible();
    await noSideScroll(page);
  });
}
