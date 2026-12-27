// 公共选人部件（src/client/components/StaffPicker）：点开按钮、搜、点那一位。
import { expect, type Locator, type Page } from '@playwright/test';

/** who 给姓名就搜出来选，给编号就直接点那一位；弹窗挂在页面最外层，所以按钮所在的弹窗与名单分开找 */
export async function pickStaff(scope: Page | Locator, testId: string, who: string | number): Promise<void> {
  const page = 'page' in scope ? scope.page() : scope;
  await scope.getByTestId(testId).click();
  const list = page.getByTestId(`${testId}-dialog`);
  if (typeof who === 'number') await list.getByTestId(`${testId}-opt-${who}`).click();
  else {
    await list.getByTestId(`${testId}-search`).fill(who);
    await list
      .locator(`[data-testid^="${testId}-opt-"]`)
      .filter({ has: page.getByText(who, { exact: true }) })
      .first()
      .click();
  }
  await expect(list).toHaveCount(0);
}
