// 「餐饮 → 桌台」的批量导入（店主 2026-12-11；2026-12-13 第三次起桌台只在这里导，TZ16）浏览器验收：
// 与「新建桌台」一样的七列模板（2026-12-14，TZ17）预览——已有的桌照表改、写明改了什么；写入方式两种，「以新表为准」写明现有几张、会删哪几张，
// 勾「我已核对」才能导（TZ14，原来只在空间台账那一页，挪到这里）。只预览、关掉不导；用例自己建两张桌（E2E 在表里、X2E 不在表里），
// 不靠演示库里原有的桌，用完停用这两张。账号：店主 linlan，密码 yuzu2026（仅独立演示库）。
import { expect, test, type Page } from '@playwright/test';
import type { TablesAdmin } from '../src/shared/dining';
import { passPortal } from './portal';

test.describe('餐饮 → 桌台：批量导入', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1280, '只在门店电脑尺寸跑一次');

  test('《桌台列表》（与新建桌台一样的七列）：已有的照表改；以新表为准写明删几张、勾「我已核对」才能导（店主 2026-12-13，TZ14、TZ16；这里关掉，不写）', async ({ page }) => {
    const stamp = String(Date.now()).slice(-5);
    await page.goto('/login');
    await page.fill('#username', 'linlan');
    await page.fill('#password', 'yuzu2026');
    await page.getByRole('button', { name: '登录' }).click();
    await passPortal(page);
    const made: number[] = [];
    for (const name of [`E2E${stamp}`, `X2E${stamp}`]) {
      const res = await page.request.post('/api/admin/dining/tables', { data: { name, area: '', seats: 2 } });
      expect(res.ok(), await res.text()).toBe(true);
      made.push(((await res.json()) as TablesAdmin).tables.find((t) => t.name === name)!.id);
    }
    try {
      await previewAndClose(page, stamp);
    } finally {
      // 用完停用这两张（不导入，不删；停用的不能开台）
      for (const [i, id] of made.entries()) {
        await page.request.put(`/api/admin/dining/tables/${id}`, { data: { name: `${i === 0 ? 'E2E' : 'X2E'}${stamp}`, area: '', seats: 2, active: false } });
      }
    }
  });
});

async function previewAndClose(page: Page, stamp: string) {
  await page.goto('/admin/dining/tables');
  await page.getByTestId('dining-table-import').click();
  // 2026-12-14 起的模板：与「新建桌台」一样的七列（TZ17）；空着的低消、服务费、排序与原来一样，不算改
  const csv = ['填写须知：各列与「新建桌台」一样', '桌号,分区,座位,排序,包房房型,低消（元）,服务费（%）', `E2E${stamp},,6,,,,`, `N2E${stamp},,4,,,,`].join('\r\n');
  await page.getByTestId('table-import-file').setInputFiles({ name: '桌台列表.csv', mimeType: 'text/csv', buffer: Buffer.from(`\ufeff${csv}`, 'utf8') });
  await page.getByTestId('table-import-preview').click();
  const result = page.getByTestId('table-import-result');
  await expect(result).toContainText('新建 1 张');
  await expect(result).toContainText('照表改 1 张');
  await expect(page.getByTestId('table-import-rows')).toContainText('座位 2 → 6');
  await expect(page.getByTestId('table-import-apply')).toContainText('导入（新建 1、照表改 1）');
  await expect(page.getByTestId('table-import-apply')).toBeEnabled();

  // 以新表为准：写明会删几张（至少 X2E 那一张），不勾「我已核对」不能导
  await page.getByTestId('table-import-mode').getByRole('radio', { name: '以新表为准（表里没有的删掉）' }).click();
  const removes = page.getByTestId('table-import-removes');
  await expect(removes).toContainText(/表里没有、会删掉的：[1-9]\d* 张/);
  await expect(removes).toContainText(`X2E${stamp}`);
  await expect(removes).not.toContainText(`E2E${stamp}`);
  const apply = page.getByTestId('table-import-apply');
  await expect(apply).toContainText('以新表为准导入（删掉');
  await expect(apply).toBeDisabled();
  const whyNot = page.getByTestId('table-import-why-not');
  // 演示库里别的用例开着台的桌不能删：那时写明在用、拦下（不靠演示库此刻有没有开着的台）
  if ((await page.getByTestId('table-import-in-use').count()) > 0) {
    await expect(whyNot).toContainText('有客人在用的桌不能删');
    await expect(page.getByTestId('table-import-confirm')).toHaveCount(0);
  } else {
    await expect(whyNot).toContainText('我已核对');
    await page.getByTestId('table-import-confirm').getByText('我已核对').click();
    await expect(apply).toBeEnabled();
    await expect(whyNot).toHaveCount(0);
  }

  // 换回覆盖：勾选清掉，按钮回到导入
  await page.getByTestId('table-import-mode').getByRole('radio', { name: '覆盖桌台（表里没有的不动）' }).click();
  await expect(page.getByTestId('table-import-removes')).toHaveCount(0);
  await expect(apply).toContainText('导入（新建 1、照表改 1）');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('table-import')).toHaveCount(0);
}
