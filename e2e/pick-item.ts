// 公共选物料、选供应商部件（src/client/components/ItemPicker）：点开按钮、搜、点那一样。
import { expect, type Locator, type Page } from '@playwright/test';

/** 弹窗挂在页面最外层，所以按钮所在的弹窗与名单分开找 */
async function openList(scope: Page | Locator, testId: string): Promise<Locator> {
  const page = 'page' in scope ? scope.page() : scope;
  await scope.getByTestId(testId).click();
  const list = page.getByTestId(`${testId}-dialog`);
  await expect(list).toBeVisible();
  return list;
}

/** who 给编码或名称就搜出来选（要一字不差的那一样），给编号就翻到那一行点它 */
export async function pickItem(scope: Page | Locator, testId: string, who: string | number): Promise<void> {
  const list = await openList(scope, testId);
  if (typeof who === 'number') {
    const option = list.getByTestId(`${testId}-opt-${who}`);
    const all = list.getByTestId(`${testId}-cat-全部`);
    const more = list.getByTestId(`${testId}-more`);
    await expect(option.or(all).or(more).first()).toBeVisible();
    if ((await option.count()) === 0 && (await all.count()) > 0) await all.click();
    while ((await option.count()) === 0 && (await more.count()) > 0) await more.click();
    await option.click();
  } else {
    await list.getByTestId(`${testId}-search`).fill(who);
    await list
      .locator(`[data-testid^="${testId}-opt-"]`)
      .filter({ has: list.page().getByText(who, { exact: true }) })
      .first()
      .click();
  }
  await expect(list).toHaveCount(0);
}

/** 随便选一样：名单里的第几个（从 0 数） */
export async function pickNth(scope: Page | Locator, testId: string, nth = 0): Promise<void> {
  const list = await openList(scope, testId);
  await list.locator(`[data-testid^="${testId}-opt-"]:enabled`).nth(nth).click();
  await expect(list).toHaveCount(0);
}
