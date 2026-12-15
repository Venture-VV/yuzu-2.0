// 「房间 → 房型与房价」的价格总览与「改收费」（店主 2026-12-15 第 2 批，docs/ROOM_BILLING_1215.md 第 3.2、3.3 节）浏览器验收：
// 自己建一个开房计时房的房型（自编业态，没有房间），总览里先是红字「未定价」；点「改收费」按小时 ¥68、起开 2 小时、加一档 12 小时 ¥699 勾满额转，
// 存好总览照运营表的写法；再从房型树的房型详情改成「只卖套餐」两档（填的先后反着），树上与总览一起变；填得不对存不了。做完把房型停用。
// 账号：店主 linlan，密码 yuzu2026（仅独立演示库）。
import { expect, test, type Page } from '@playwright/test';
import type { RoomCategoriesAdmin } from '../src/shared/room-center';
import { passPortal } from './portal';

async function login(page: Page) {
  await page.goto('/login');
  await page.fill('#username', 'linlan');
  await page.fill('#password', 'yuzu2026');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });
}

async function call<T>(page: Page, method: 'get' | 'post' | 'put', url: string, data?: unknown): Promise<T> {
  const res = await page.request[method](url, data === undefined ? undefined : { data });
  expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

test('价格总览：未定价标红；改收费按小时、只卖套餐，总览与房型树一起变', async ({ page }, info) => {
  test.skip(info.project.name !== '门店电脑', '会建一个房型（做完停用），只在门店电脑尺寸跑一次');
  await login(page);
  const s = String(Date.now()).slice(-5);
  const name = `E2E计时房${s}`;
  const made = await call<RoomCategoriesAdmin>(page, 'post', '/api/admin/room-categories', {
    name,
    source: 'party',
    businessTypes: [`计时${s}`],
    sortOrder: 9200,
    groupName: '',
    department: 'leisure',
  });
  const id = made.categories.find((c) => c.name === name)!.id;
  try {
    await page.goto('/admin/rooms/types');
    const overview = page.getByTestId('room-price-overview');
    const fee = overview.getByTestId(`room-price-fee-${name}`);
    await expect(fee).toHaveText('未定价');
    await expect(fee).toHaveClass(/text-clay/);
    await expect(overview.getByTestId('room-price-unpriced')).toContainText(name);

    // 按小时：开房计时房默认就是按小时、起开 2 小时
    await overview.getByTestId(`room-price-edit-${name}`).click();
    const dlg = page.getByTestId('fee-plan-dialog');
    await expect(dlg.getByRole('radio', { name: '按小时' })).toHaveAttribute('aria-checked', 'true');
    await expect(dlg.getByTestId('fee-plan-min-hours')).toHaveValue('2');
    await dlg.getByTestId('fee-plan-hour-price').fill('68');
    await dlg.getByTestId('fee-plan-package-add').click();
    await dlg.getByTestId('fee-plan-package-hours-0').fill('12');
    await dlg.getByTestId('fee-plan-package-price-0').fill('699');
    await dlg.getByText('满额自动转：', { exact: false }).click();
    await page.getByTestId('fee-plan-save').click();
    await expect(dlg).toHaveCount(0);
    await expect(fee).toHaveText('按小时 ¥68，起开 2 小时；12 小时 ¥699 满额转');
    await expect(overview.getByTestId(`room-price-row-${name}`)).toContainText('每次问');
    await expect(overview.getByTestId('room-price-unpriced')).not.toContainText(name);

    // 从房型树改：只卖套餐，两档填的先后反着；套餐越长越便宜存不了
    await page.getByTestId('room-tree-search').fill(name);
    await page.getByTestId(`room-category-${name}`).click();
    const detail = page.getByTestId('room-tree-detail');
    await expect(detail.getByTestId(`room-category-fee-text-${name}`)).toHaveText('按小时 ¥68，起开 2 小时；12 小时 ¥699 满额转');
    await detail.getByTestId(`room-category-fee-${name}`).click();
    await dlg.getByRole('radio', { name: '只卖套餐' }).click();
    await dlg.getByTestId('fee-plan-package-add').click();
    await dlg.getByTestId('fee-plan-package-hours-1').fill('6');
    await dlg.getByTestId('fee-plan-package-price-1').fill('999');
    await expect(page.getByTestId('fee-plan-problem')).toHaveText('12 小时的套餐要比 6 小时的贵');
    await expect(page.getByTestId('fee-plan-save')).toBeDisabled();
    await dlg.getByTestId('fee-plan-package-price-0').fill('1599');
    await expect(page.getByTestId('fee-plan-problem')).toHaveCount(0);
    await page.getByTestId('fee-plan-save').click();
    await expect(dlg).toHaveCount(0);
    await expect(detail.getByTestId(`room-category-fee-text-${name}`)).toHaveText('只卖套餐：6 小时 ¥999 / 12 小时 ¥1,599');
    await expect(fee).toHaveText('只卖套餐：6 小时 ¥999 / 12 小时 ¥1,599');
    const plan = (await call<RoomCategoriesAdmin>(page, 'get', '/api/admin/room-categories')).feePlans.find((p) => p.categoryId === id);
    expect(plan).toMatchObject({
      mode: 'package',
      hourPrice: null,
      minHours: 0,
      autoPackage: false,
      version: 2,
      packages: [
        { hours: 6, price: 99900 },
        { hours: 12, price: 159900 },
      ],
    });
  } finally {
    const c = (await call<RoomCategoriesAdmin>(page, 'get', '/api/admin/room-categories')).categories.find((x) => x.id === id);
    if (c) await call(page, 'put', `/api/admin/room-categories/${id}`, { name: c.name, source: c.source, businessTypes: c.businessTypes, sortOrder: c.sortOrder, active: false, version: c.version });
  }
});
