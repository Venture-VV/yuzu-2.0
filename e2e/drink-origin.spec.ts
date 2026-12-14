import { test, expect } from '@playwright/test';
import { emptyDrinkDetails } from '../src/shared/drink-card';
import { passPortal } from './portal';

test('饮品扫码页逐款预填本服域名，保存和发布都尊重手动修改', async ({ page }) => {
  await page.goto('/login');
  await page.fill('#username', 'linlan');
  await page.fill('#password', 'yuzu2026');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });

  // 仅在浏览器内模拟两款饮品与发布回执，不向任何实例发布资料。
  let instance = 'demo';
  await page.route('**/api/auth/me', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), instance } });
  });
  const items = [1, 2].map((id) => ({ id, name: '测试饮品' + id, slot: { outlet: 'water' } }));
  await page.route('**/api/admin/dining', (route) => route.fulfill({ json: { items } }));
  const saved = ['', '', 'https://tea.example'];
  const requests: string[] = [];
  await page.route('**/api/admin/dining/drinks/*', async (route) => {
    const req = route.request();
    const id = Number(req.url().split('/').pop());
    const card = { details: emptyDrinkDetails('测试饮品' + id), origin: saved[id], link: null, version: 1 };
    if (req.method() === 'GET') return route.fulfill({ json: card });
    const body = req.postDataJSON();
    saved[id] = body.origin;
    requests.push([id, body.publish, body.origin].join(' '));
    await route.fulfill({ json: { ...card, ...body, version: 2, link: body.publish ? body.origin + '/d/1-1-000000000000' : null } });
  });
  page.on('dialog', (dialog) => dialog.accept());
  const open = async () => {
    await page.goto('/admin/print-design');
    await page.getByRole('button', { name: '饮品扫码页' }).click();
  };
  await open();
  const origin = page.getByLabel('顾客扫码域名');
  await expect(origin).toHaveValue('https://demo.yuzusystem.xyz');
  instance = 'prod';
  await open();
  await expect(origin).toHaveValue('https://sys.yuzusystem.xyz');
  await page.getByLabel('简介').fill('测试介绍');
  await page.getByRole('button', { name: '发布扫码页' }).click();
  await expect(page.getByText('已发布，可用下方链接核对')).toBeVisible();
  await page.getByLabel('关联饮品').selectOption('2');
  await expect(origin).toHaveValue('https://tea.example');
  await origin.clear();
  await expect(origin).toHaveValue('');
  await origin.fill('https://new.example/');
  await page.getByRole('button', { name: '保存资料' }).click();
  await expect(page.getByText('资料已保存，未公开')).toBeVisible();
  await expect(origin).toHaveValue('https://new.example');
  expect(requests).toEqual(['1 true https://sys.yuzusystem.xyz', '2 false https://new.example']);
});
