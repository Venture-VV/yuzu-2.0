// 选物料、选供应商（店主 2026-12-27「支持分大小类去选中或手动输入搜索」）：
//   · 新建 SKU：先点大类、再点小类，或者直接搜；供应商照供货品类分；手机上一样能用；
//   · 物料搜索框旁边的「按分类选」：点着加一行，光标落到数量框；弹窗里扫码不会被收货页抢走。
// 只看、只选，不写数据，所有尺寸都跑。

import { expect, test, type Page } from '@playwright/test';
import type { PickGroupsBrief } from '../src/shared/pick-groups';
import { passPortal } from './portal';

interface Row {
  id: number;
  code: string;
  name: string;
}
interface Stock extends Row {
  active: boolean;
  tracked: boolean;
  counterUse: boolean;
  stockMilli: number;
}

async function open(page: Page, path: string) {
  await page.goto('/login');
  await page.fill('#username', 'linlan');
  await page.fill('#password', 'yuzu2026');
  await page.getByRole('button', { name: '登录' }).click();
  await passPortal(page);
  await page.goto(path);
}
const MAJOR = '客用消耗品';
const MINOR = '卫生纸品';
/** 演示物料、供应商没有归小类：把页面取回来的分类改成分好的（只改这一页收到的，不写数据）——两样物料分在两个大类里，头一家供应商供其中一类 */
async function sorted(page: Page) {
  const get = async <T>(url: string) => (await (await page.request.get(url)).json()) as T;
  const usable = (await get<Stock[]>('/api/inventory/materials')).filter((m) => m.active && m.tracked && !m.counterUse && m.stockMilli > 0);
  const [one, other] = [usable[0]!, usable[1]!];
  const supplier = (await get<Row[]>('/api/inventory/suppliers'))[0]!;
  const groups = [
    { major: MAJOR, minor: MINOR },
    { major: '餐饮食材', minor: '鲜蔬与鲜菌' },
    { major: '', minor: '' },
  ];
  await page.route('**/api/inventory/pick-groups/*', async (route) => {
    const r = await route.fetch();
    const { items } = (await r.json()) as PickGroupsBrief;
    const ids = route.request().url().endsWith('/materials') ? [one.id, other.id] : [supplier.id];
    await route.fulfill({ response: r, json: { groups, items: items.map((i) => ({ ...i, groups: [ids.includes(i.id) ? ids.indexOf(i.id) : 2] })) } });
  });
  return { one, other, supplier };
}

test('新建 SKU：物料先点大类再点小类，也能搜；供应商一样', async ({ page }) => {
  await open(page, '/erp/info?view=quotes');
  const { one, other, supplier } = await sorted(page);
  await page.reload();
  await page.getByTestId('shop-sku-new').click();
  await expect(page.getByTestId('shop-sku-save')).toBeDisabled();

  const button = page.getByTestId('shop-sku-material');
  await button.click();
  const dialog = page.getByTestId('shop-sku-material-dialog');
  const option = (m: Row) => dialog.getByTestId(`shop-sku-material-opt-${m.id}`);
  await dialog.getByTestId(`shop-sku-material-cat-${MAJOR}`).click();
  await expect(option(other)).toHaveCount(0);
  // 小类：电脑和平板在大类下面展开，手机在上面单独一行
  const phone = page.viewportSize()!.width < 640;
  await (phone ? dialog.getByTestId('shop-sku-material-minors').getByRole('button', { name: MINOR }) : dialog.getByTestId(`shop-sku-material-cat-${MAJOR}/${MINOR}`)).click();
  await option(one).click();
  await expect(dialog).toHaveCount(0);
  await expect(button).toHaveAttribute('data-value', String(one.id));
  await expect(button).toContainText(one.name);

  // 再打开停在它那一类；一开始搜就在全部里找，编码打全了回车就选上
  await button.click();
  await expect(option(one)).toBeVisible();
  await expect(option(other)).toHaveCount(0);
  await dialog.getByTestId('shop-sku-material-search').fill(other.code);
  await expect(option(other)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(button).toHaveAttribute('data-value', String(other.id));

  // 供应商：照供货品类分到同样的大类小类，也能搜名称
  await page.getByTestId('shop-sku-supplier').click();
  const suppliers = page.getByTestId('shop-sku-supplier-dialog');
  const row = suppliers.getByTestId(`shop-sku-supplier-opt-${supplier.id}`);
  await suppliers.getByTestId(`shop-sku-supplier-cat-${MAJOR}`).click();
  await expect(row).toBeVisible();
  await suppliers.getByTestId('shop-sku-supplier-search').fill('没有这一家');
  await expect(row).toHaveCount(0);
  await suppliers.getByTestId('shop-sku-supplier-search').fill(supplier.name);
  await row.click();
  await expect(page.getByTestId('shop-sku-supplier')).toHaveAttribute('data-value', String(supplier.id));
  // 弹窗自己不撑出屏幕
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test('收货单：弹窗里扫码只加一行；领料单：「按分类选」加一行接着敲数量，加过的不能再选', async ({ page }) => {
  await open(page, '/inventory/new/receipt');
  const { one, other } = await sorted(page);
  await page.reload();
  const dialog = page.getByTestId('by-category-dialog');
  await page.getByTestId('pick-by-category').click();
  // 扫码枪像键盘一样很快敲完再回车：焦点在弹窗的搜索框里，由弹窗自己选，后面的单子不会再加一行
  await dialog.getByTestId('by-category-search').pressSequentially(one.code, { delay: 5 });
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText(one.name)).toHaveCount(1);

  await page.goto('/inventory/new/issue');
  await page.getByTestId('pick-by-category').click();
  await dialog.getByTestId(`by-category-cat-${MAJOR}`).click();
  await expect(dialog.getByTestId(`by-category-opt-${other.id}`)).toHaveCount(0);
  await dialog.getByTestId(`by-category-opt-${one.id}`).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('input:focus')).toHaveAttribute('inputmode', 'decimal');
  await page.getByTestId('pick-by-category').click();
  await expect(dialog.getByTestId(`by-category-opt-${one.id}`)).toBeDisabled();
});
