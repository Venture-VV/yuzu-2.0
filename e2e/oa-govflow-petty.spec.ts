// 使用演示库的真实预检，不提交单据。场景 02、03 和 UX02。
import { expect, test } from '@playwright/test';
import { expectFits } from './fits';
import { login } from './flow-probe/probe';

test('零采按含税金额和件数提示三项依据，非紧急超日限禁止提交', async ({ page }) => {
  await login(page, 'linlan');
  await page.goto('/oa/gov?box=petty');
  await page.getByTestId('gf-petty-new').click();
  await page.getByLabel('费用承担部门', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('供应商', { exact: true }).fill('合成预检供应商');
  await page.getByLabel('买什么', { exact: true }).fill('合成清洁工具');
  const amount = page.getByLabel('含税金额（元）');
  const qty = page.getByLabel('件数', { exact: true });
  const submit = page.getByTestId('gf-petty-submit');
  const preview = page.getByTestId('gf-petty-preview');
  await qty.fill('50');
  await amount.fill('3000');
  await expect(preview).toContainText('基础审核');
  await expect(submit).toBeEnabled();
  await qty.fill('51');
  await expect(preview).toContainText('加强审核');
  await expect(submit).toBeDisabled();
  await page.getByLabel('价格依据').fill('比较三家报价');
  await page.getByLabel('采购必要性').fill('无库存');
  await expect(preview).toContainText('请补充拆单说明');
  await page.getByLabel('拆单说明').fill('整单未拆');
  await expect(submit).toBeEnabled();
  for (const [width, height] of [
    [1920, 1080],
    [1280, 720],
    [1355, 903],
    [360, 800],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expectFits(page);
    await expect(submit).toBeInViewport();
  }
  await amount.fill('10000.01');
  await expect(preview).toContainText('转正式采购');
  await expect(submit).toBeDisabled();
  await page.getByLabel('紧急采购').check();
  await expect(preview).toContainText('部门负责人 → 财总 → CFO');
  await expect(preview).toContainText('整单待批');
  await expect(submit).toBeEnabled();
  await expectFits(page);
  await amount.fill('3000.01');
  await expect(preview).not.toContainText('整单待批');
  await expect(preview).toContainText('部门负责人 → 财总 → CFO');
  await page.getByLabel('紧急采购').uncheck();
  await expect(preview).not.toContainText('部门负责人 → 财总 → CFO');
  await expect(submit).toBeEnabled();
  await expect(page.getByLabel('价格依据')).toHaveValue('比较三家报价');
});

test('非紧急超限保留申购草稿，不要求员工重新填写原始说明', async ({ page }) => {
  await login(page, 'linlan');
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/oa/gov?box=petty');
  await page.getByTestId('gf-petty-new').click();
  await page.getByLabel('费用承担部门', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('供应商', { exact: true }).fill('合成转入商号');
  await page.getByLabel('买什么', { exact: true }).fill('合成转入物品');
  await page.getByLabel('件数', { exact: true }).fill('3');
  await page.getByLabel('含税金额（元）').fill('10000.01');
  const transfer = page.getByTestId('gf-petty-formal');
  await expect(transfer).toBeEnabled();
  await expectFits(page);
  await transfer.click();
  await expect(page).toHaveURL(/\/erp\/requests\/new\?draft=/);
  const key = new URL(page.url()).searchParams.get('draft');
  try {
    await expect(page.getByTestId('rq-petty-source')).toContainText('合成转入商号');
    await page.getByTestId('rq-petty-source').locator('summary').click();
    await expect(page.getByTestId('rq-petty-source')).toContainText('合成转入物品');
    await expectFits(page);
  } finally {
    if (key) expect((await page.request.post('/api/erp/requests/drafts/' + key + '/delete', { data: {} })).ok()).toBe(true);
  }
});

test('主管在手机和桌面可核对代理、借款、付款授权，空表不能取号', async ({ page }) => {
  await login(page, 'linlan');
  await page.setViewportSize({ width: 360, height: 800 });
  for (const [box, card] of [
    ['roles', 'gf-proxies'],
    ['advances', 'gf-advances'],
    ['payments', 'gf-payment-controls'],
  ] as const) {
    await page.goto('/oa/gov?box=' + box);
    await expect(page.getByTestId(card)).toBeVisible();
    await expectFits(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await expectFits(page);
    await page.setViewportSize({ width: 360, height: 800 });
  }
  const authorizations = page.getByTestId('gf-authorities');
  await expect(authorizations).toContainText('部门负责人、财总、CFO');
  await authorizations.getByRole('button', { name: '新建紧急付款事项' }).click();
  const create = page.getByRole('button', { name: '建立业务号' });
  await expect(create).toBeDisabled();
  await expect(create).toBeInViewport();
  await expectFits(page);
});
