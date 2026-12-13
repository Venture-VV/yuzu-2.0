// 菜品理顺第 3c 批（店主 2026-12-13 LS1，docs/DISH_UNIFY.md 第 5 节）的浏览器验收：后台 → 餐饮 → 菜品管理——
//   点「多选」勾两道菜，点「批量改档口、餐段、分区」，勾「改出品档口」「改售卖餐段」，选好档口、勾「早餐」，保存：
//   两道都到了新档口、只在早餐卖；「只看没有图的」筛得出这两道（新建的菜没有图）。
// 店主 linlan（密码 yuzu2026）。用接口建两道水吧的菜与一个档口（菜名带这一次的后缀，可重复执行）。只在门店电脑尺寸跑。
import { expect, test, type Page } from '@playwright/test';
import { allDiningSlots, diningOutletsOf, slotKey, type DiningRules } from '../src/shared/dining';
import type { DishesBoard } from '../src/shared/dishes';
import { passPortal } from './portal';

const RUN = `${Date.now() % 100000}`;
const A = `批量甲${RUN}`;
const B = `批量乙${RUN}`;
const STATION = `批量档${RUN}`;

async function login(page: Page) {
  await page.goto('/login');
  await page.fill('#username', 'linlan');
  await page.fill('#password', 'yuzu2026');
  await page.getByRole('button', { name: '登录' }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: /主导航|后台/ }).first()).toBeVisible({ timeout: 30_000 });
}

const post = async (page: Page, url: string, data: Record<string, unknown>) => {
  const r = await page.request.post(url, { data });
  expect(r.ok(), `${url}：${await r.text()}`).toBe(true);
  return r.json();
};

const put = async (page: Page, url: string, data: Record<string, unknown>) => {
  const r = await page.request.put(url, { data });
  expect(r.ok(), `${url}：${await r.text()}`).toBe(true);
};

const dishOf = async (page: Page, name: string) => ((await (await page.request.get('/api/dining/dishes')).json()) as DishesBoard).dishes.find((d) => d.name === name)!;

test.describe('菜品理顺第 3c 批：菜品管理里批量改档口、售卖餐段、分区', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1280, '只在门店电脑尺寸执行一次');

  test('多选两道菜，一次改档口与售卖餐段；只看没有图的筛得出来', async ({ page }) => {
    await login(page);
    // 别的用例可能把餐饮关了（关着时菜品管理只写「餐饮功能没有开启」）：先开、用完照原样放回
    const before = ((await (await page.request.get('/api/admin/dining')).json()) as { rules: { enabled: boolean } }).rules.enabled;
    if (!before) await put(page, '/api/admin/dining/rules', { enabled: true });
    try {
      await steps(page);
    } finally {
      if (!before) await put(page, '/api/admin/dining/rules', { enabled: false });
    }
  });
});

async function steps(page: Page) {
  type Admin = { stations: { id: number; name: string; active: boolean }[]; rules: DiningRules };
  await post(page, '/api/admin/dining/stations', { name: STATION });
  const admin = (await (await page.request.get('/api/admin/dining')).json()) as Admin;
  const target = admin.stations.find((s) => s.name === STATION)!;
  const from = admin.stations.find((s) => s.active && s.id !== target.id) ?? target;
  // 水吧的菜不进全品类价目表（只有餐厅的菜写回），不动别的用例导的那份
  const slots = allDiningSlots(diningOutletsOf(admin.rules));
  const slot = slots.find((s) => s.outlet === 'water') ?? slots[0]!;
  for (const name of [A, B]) {
    await post(page, '/api/dining/dishes', {
      clientKey: crypto.randomUUID(),
      name,
      category: '餐饮',
      slot: slotKey(slot),
      stationId: from.id,
      imageId: null,
      methods: [],
      addons: [],
      combo: [],
      prices: { standard: 1800 },
    });
  }

  await page.goto('/admin/dining/dishes');
  await page.getByTestId('dishes-search').fill(RUN);
  await expect(page.getByTestId(`dish-row-${A}`)).toBeVisible();
  await expect(page.getByTestId(`dish-row-${B}`)).toBeVisible();

  // 只看没有图的：新建的两道都没有图
  await page.getByTestId('dishes-lack').selectOption('image');
  await expect(page.getByTestId(`dish-row-${A}`)).toBeVisible();
  await page.getByTestId('dishes-lack').selectOption('');

  // 多选两道 → 批量改
  await page.getByTestId('dishes-multi').click();
  await page.getByTestId(`dish-select-${A}`).check();
  await page.getByTestId(`dish-select-${B}`).check();
  await page.getByTestId('dishes-bulk-fields').click();
  const dialog = page.getByTestId('dish-bulk-fields');
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId('dish-bulk-fields-names')).toContainText(A);
  // 一样都没勾：不能保存
  await expect(page.getByTestId('dish-bulk-fields-save')).toBeDisabled();
  await page.getByTestId('dish-bulk-part-station').check();
  await page.getByTestId('dish-bulk-station').selectOption(String(target.id));
  await page.getByTestId('dish-bulk-part-periods').check();
  await page.getByTestId('dish-bulk-period-breakfast').click();
  await expect(page.getByTestId('dish-bulk-period-breakfast')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('dish-bulk-period-all')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('dish-bulk-fields-save').click();
  await expect(page.getByText('已改 2 道')).toBeVisible();
  await expect(dialog).toBeHidden();

  for (const name of [A, B]) {
    const d = await dishOf(page, name);
    expect(d.stationId).toBe(target.id);
    expect(d.salePeriods).toEqual(['breakfast']);
  }
  await expect(page.getByTestId(`dish-row-${A}`)).toContainText(STATION);
}
