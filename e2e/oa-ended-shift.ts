import { expect, type Page } from '@playwright/test';
import { shiftDate } from '../src/shared/labels';

// 门店零点过后还不足半小时，改用刚结束的前一日短班，保留实际结算与补卡步骤。
export function endedShift(clock: { now: number; today: string }) {
  const minute = ((clock.now % 1440) + 1440) % 1440;
  const earlier = minute < 31;
  const startMinute = earlier ? 23 * 60 : minute - 30;
  return { targetDay: earlier ? shiftDate(clock.today, -1) : clock.today, startMinute, endMinute: startMinute + 10 };
}

export async function openAttendance(page: Page, targetDay: string) {
  await page.goto('/oa/attendance');
  const label = page.getByTestId('my-att-month');
  const month = targetDay.slice(0, 7).replace('-', ' 年 ') + ' 月';
  await expect(label).toBeVisible({ timeout: 20000 });
  if ((await label.innerText()).trim() !== month) await page.getByTestId('my-att-prev-month').click();
  await expect(label).toHaveText(month);
}
