// ERP 供应链的浮层与小部件不压别的图层（店主 2026-12-14：「要求整洁不重叠其他图层」）：
//   ① 收货页「关联采购单」的小标签：单号折成两行、整块撑出格子压到右边的「入库仓库」过；现在收在自己那一格里，摘要放不下就截断；
//   ② 单据页的「添加物料」下拉：在明细最下面、1280 × 720 上往下开，被底部操作条盖住、被滚动区裁掉过；现在下面放不下就往上翻
//      （src/client/lib/dropPlacement.ts）；库存页的「全部分类」级联面板同样不被滚动区裁掉；
//   ③ 手机宽度（商米 V3，360 × 800）：ERP 顶栏的实例标识被挤成一列一个字、压在「ERP」标题上过（标识显示错是阻断项），
//      单据页底部操作条左边的说明被确认按钮挤成一列一个字过；部门小仓单据页的标题被切成「新建直接耗」、返回按钮被压到一半宽过；
//      物料发配记录的五个页签被卡片边缘切掉、「全部」点不到过。
// 依赖演示数据（seed-demo 与 seed-inventory-demo：店主 linlan，密码 yuzu2026）。① 用自己建的两张采购单（同 inventory-inbound 只用
// M006、M007），看完作废，不收货；②③ 只读。窗口大小在用例里自己设，只在门店电脑这一组执行一次。
import { expect, test, type Locator, type Page } from '@playwright/test';
import { expectFits } from './fits';
import { passPortal } from './portal';

const getJson = async <T>(page: Page, url: string) => (await (await page.request.get(url)).json()) as T;

async function login(page: Page) {
  await page.goto('/login');
  await page.fill('#username', 'linlan');
  await page.fill('#password', 'yuzu2026');
  await page.getByRole('button', { name: '登录' }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: /主导航|ERP 导航/ })).toBeVisible({ timeout: 30_000 });
}

const box = async (l: Locator) => {
  const b = await l.boundingBox();
  expect(b, '元素要在页面上').not.toBeNull();
  return b!;
};
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) =>
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;

/** 浮层露出来的几个点上，最上面的都是它自己（没被别的图层盖住），且整块在屏幕里 */
async function expectUncovered(page: Page, pop: Locator) {
  const b = await box(pop);
  const vp = page.viewportSize()!;
  expect(b.y, '浮层上边在屏幕里').toBeGreaterThanOrEqual(0);
  expect(b.y + b.height, '浮层下边在屏幕里').toBeLessThanOrEqual(vp.height);
  const covered = await pop.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const out: string[] = [];
    for (const fy of [0.08, 0.5, 0.92])
      for (const fx of [0.1, 0.5, 0.9]) {
        const top = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
        if (top && !el.contains(top)) out.push(`${top.tagName.toLowerCase()}.${(top.getAttribute('class') ?? '').split(' ').slice(0, 3).join('.')}`);
      }
    return out;
  });
  expect(covered, '浮层没被别的图层盖住').toEqual([]);
}

test.describe('ERP 供应链：浮层与小部件不压别的图层（2026-12-14）', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1280, '窗口大小在用例里自己设，只在门店电脑这一组执行一次');

  test('① 收货页关联两张采购单：小标签收在自己那一格里，不压到「入库仓库」', async ({ page }) => {
    test.setTimeout(90_000);
    await login(page);
    const me = await getJson<{ calendarToday: string }>(page, '/api/auth/me');
    const supplier = (await getJson<{ id: number; code: string }[]>(page, '/api/inventory/suppliers')).find((s) => s.code === 'S001')!;
    const mats = await getJson<{ id: number; code: string }[]>(page, '/api/inventory/materials');
    const line = (code: string, priceCents: number) => ({ materialId: mats.find((m) => m.code === code)!.id, purchaseQtyMilli: 1000, priceCents });
    // 两行的采购单：摘要「棉签小包、一次性内裤」，加上单号比一格宽
    const makePo = async () => {
      const res = await page.request.post('/api/purchase-orders', {
        data: { clientKey: crypto.randomUUID(), supplierId: supplier.id, orderDate: me.calendarToday, approveNow: true, lines: [line('M006', 1250), line('M007', 2000)] },
      });
      expect(res.status(), await res.text()).toBe(201);
      return (await res.json()).po as { id: number; docNo: string };
    };
    const made: number[] = [];
    try {
      const a = await makePo();
      made.push(a.id);
      const b = await makePo();
      made.push(b.id);

      for (const size of [
        { width: 1440, height: 900 },
        { width: 1280, height: 720 },
      ]) {
        await page.setViewportSize(size);
        await page.goto(`/inventory/new/receipt?po=${a.id}`);
        await expect(page.getByTestId('receipt-po-chip')).toHaveCount(1);
        await page.getByTestId('receipt-po').selectOption(String(b.id));
        const chips = page.getByTestId('receipt-po-chip');
        await expect(chips).toHaveCount(2);
        await expect(chips.first()).toContainText('棉签小包');
        const cell = await box(page.getByTestId('receipt-po'));
        const warehouse = await box(page.getByTestId('receipt-doc-warehouse'));
        for (const [i, chip] of (await chips.all()).entries()) {
          const c = await box(chip);
          const no = await box(chip.getByText([a, b][i]!.docNo, { exact: true }));
          expect(no.height, '单号一行，不折成两行').toBeLessThanOrEqual(22);
          expect(c.x + c.width, '小标签不超出这一格').toBeLessThanOrEqual(cell.x + cell.width + 1);
          expect(overlaps(c, warehouse), '小标签不压到「入库仓库」').toBe(false);
        }
      }
    } finally {
      // 作废这两张（没收过货）；作废不了的关掉，不留给别的用例
      for (const id of made) {
        const res = await page.request.post(`/api/purchase-orders/${id}/cancel`, { data: { reason: '浏览器用例：只看布局，用完作废' } });
        if (!res.ok()) await page.request.post(`/api/purchase-orders/${id}/close`, { data: { reason: '浏览器用例：只看布局，用完关闭', kind: 'other' } });
      }
    }
  });

  test('② 1280 × 720：单据页的「添加物料」下拉、库存页的分类面板不被底部操作条盖住、不被裁掉', async ({ page }) => {
    test.setTimeout(90_000);
    await login(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    for (const url of ['/inventory/new/issue', '/inventory/new/direct_use', '/inventory/direct/new']) {
      await page.goto(url);
      const input = page.getByRole('combobox', { name: '添加物料' });
      await input.scrollIntoViewIfNeeded();
      await input.focus();
      if (url === '/inventory/direct/new') await input.fill('一次性');
      const list = page.getByRole('listbox');
      await expect(list).toBeVisible();
      await expect(list.getByRole('option').first()).toBeVisible();
      await expectUncovered(page, list);
      await page.keyboard.press('Escape');
    }

    await page.goto('/inventory');
    await page.getByTestId('stock-category').click();
    const panel = page.getByTestId('stock-category-panel');
    await expect(panel).toBeVisible();
    await expectUncovered(page, panel);
  });

  test('③ 360 × 800：ERP 顶栏的实例标识一行、不压标题；单据页底部的说明不被按钮挤成一列', async ({ page }) => {
    test.setTimeout(60_000);
    await login(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/inventory');
    const badge = page.getByTestId('erp-instance').getByTestId('instance-badge');
    await expect(badge).toBeVisible();
    const b = await box(badge);
    expect(b.height, '实例标识一行').toBeLessThanOrEqual(24);
    expect(b.width, '实例标识没被挤窄').toBeGreaterThanOrEqual(40);
    const title = await page
      .getByTestId('erp-shell')
      .locator('header p')
      .first()
      .evaluate((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        const t = r.getBoundingClientRect();
        return { x: t.left, y: t.top, width: t.width, height: t.height };
      });
    expect(overlaps(b, title), '实例标识不压在标题上').toBe(false);
    await expect(page.getByRole('link', { name: '返回门店' })).toBeVisible();

    await page.goto('/inventory/new/issue');
    const note = page.getByText('提交即生效，库存立即更新');
    await expect(note).toBeVisible();
    const n = await box(note);
    expect(n.height, '说明一行，不被挤成一列').toBeLessThanOrEqual(24);

    // 部门小仓的单据页：标题放不下就换行，不在半个字处切掉；返回按钮不被压窄
    await page.goto('/erp/dept-stock');
    const href = await page.locator('a[href*="/erp/dept-stock/new/direct_use"]').first().getAttribute('href');
    await page.goto(href!);
    const h1 = page.getByRole('heading', { level: 1 });
    await expect(h1).toContainText('新建直接耗用');
    expect(await h1.evaluate((el) => el.scrollWidth - el.clientWidth), '标题没被切掉').toBeLessThanOrEqual(1);
    expect((await box(page.getByRole('link', { name: '返回本部门小仓' }))).width, '返回按钮没被压窄').toBeGreaterThanOrEqual(30);

    // 物料发配记录：五个页签在这一行里左右滑，「全部」滑得到；整页不横向溢出
    await page.goto('/inventory/dispatch');
    const all = page.getByRole('radiogroup', { name: '发配状态' }).getByRole('radio', { name: /^全部/ });
    await all.scrollIntoViewIfNeeded();
    await expect(all).toBeInViewport({ ratio: 1 });
    await expectFits(page);
  });
});
