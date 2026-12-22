import { expect, test } from '@playwright/test';
import { buildXlsx } from '../src/server/lib/xlsx';
import { DEMO_PASSWORD } from './dining-setup';
test('董事会预检使用合成 Excel，换表清除旧结果，窄屏不溢出', async ({ page }) => {
  const login = await page.request.post('/api/auth/login', { data: { username: 'linlan', password: DEMO_PASSWORD } });
  expect(login.ok()).toBe(true);
  await page.goto('/admin/dashboard/data-center');
  const date = page.getByLabel('营业日期', { exact: true });
  await expect(date).toBeVisible();
  const day = await date.inputValue();
  const file = page.getByLabel('项目收入明细表', { exact: true });
  const upload = (buffer: Buffer) => file.setInputFiles({ name: '合成数据.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
  const run = page.getByRole('button', { name: '开始预检' });
  await upload(
    buildXlsx({
      name: '明细',
      columns: ['营业日期', '订单号', '手牌号', '项目名称', '销售金额', '优惠金额', '销售收入'].map((header) => ({ header })),
      rows: [
        [day, 'TEST', '001', '项目甲', 42, 2, 40],
        [day, 'TEST', '002', '项目乙', 0, 0, 0],
      ],
    }),
  );
  await run.click();
  await expect(page.getByTestId('board-visits')).toContainText('2');
  await expect(page.getByTestId('board-orders')).toContainText('1');
  await expect(page.getByTestId('board-revenue')).toContainText('40');
  await expect(page.getByText('原表缺少门店信息', { exact: false })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await expect(page.getByTestId('board-revenue')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await upload(Buffer.from('bad'));
  await expect(page.getByTestId('board-revenue')).toHaveCount(0);
  await run.click();
  await expect(page.getByText(/无法读取工作簿/)).toBeVisible();
  await page.getByRole('button', { name: '清除', exact: true }).click();
  await expect(run).toBeDisabled();
});

test('董事会电脑、手机查看已发布区间，缺期提示并可展开版本', async ({ page }) => {
  expect((await page.request.post('/api/auth/login', { data: { username: 'linlan', password: DEMO_PASSWORD } })).ok()).toBe(true);
  await page.route(/\/api\/erp\/revenue\/board\?storeId=\d+$/, (route) => {
    const storeId = Number(new URL(route.request().url()).searchParams.get('storeId'));
    return route.fulfill({
      json: {
        storeId,
        months: [],
        days: [{ version: 8, businessDate: '2026-02-02', publishedAt: '2026-02-03T01:00:00Z', orders: 10, visits: 20, revenue: 1200000, sales: 1220000, discount: 20000, categories: null }],
      },
    });
  });
  await page.goto('/admin/dashboard/board');
  const board = page.getByTestId('directors-board');
  await expect(board.getByText(/有 1 天未发布/)).toBeVisible();
  await board.getByText(/逐日明细/).click();
  await expect(board.getByText(/2026-02-02 · V8/)).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await board.getByRole('button', { name: '最近一天' }).click();
  await expect(board.getByText(/有 1 天未发布/)).toHaveCount(0);
  await board.getByRole('button', { name: '上月', exact: true }).click();
  await expect(board.getByText('所选期间暂无发布数据')).toBeVisible();
  await board.getByRole('button', { name: '自选' }).click();
  await expect(board.getByLabel('开始日期')).toBeVisible();
  expect(await board.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
});
