// 菜品理顺第 3 批（店主 2026-12-13 LS1、LS5，docs/DISH_UNIFY.md 第 5 节）的浏览器验收：后台 → 餐饮 → 菜品管理——
//   对接了全品类价目表的菜：行上写「价目表 · 早餐」；点「改价」弹窗写明价目表同时改；改完价目表里那一项是新价。
//   新增餐厅的菜：表单里选「记进全品类价目表的哪一节」，保存后价目表里多一项、行上写着那一节。
// 店主 linlan（密码 yuzu2026）。已经有生效中的价目表时用菜品管理的接口新增一道记进去（不换掉别的用例导的那份），没有时导入、切换生效一份只有零点菜品的
// 合成价目表；菜名带这一次的后缀，可重复执行。只在门店电脑尺寸跑。
import { expect, test, type Page } from '@playwright/test';
import { buildWorkbook } from '../src/server/lib/xlsx';
import { allDiningSlots, diningOutletsOf, slotKey, type DiningRules } from '../src/shared/dining';
import { passPortal } from './portal';

const RUN = `${Date.now() % 100000}`;
const PORRIDGE = `回写粥${RUN}`;
const BEEF = `回写牛肉${RUN}`;

const book = () =>
  buildWorkbook([
    {
      name: '零点菜品价格',
      widths: [10],
      merges: ['A1:E1'],
      rows: [['早餐自助零点菜品'], ['序号', '菜品分类', '菜品名称', '售价', '单位'], [1, '生滚粥', PORRIDGE, 38, '份']].map((cells) => ({ cells })),
    },
  ]).toString('base64');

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

/** 生效中的价目表里这一道菜的那一项 */
const entryOf = async (page: Page, name: string) => {
  const overview = await (await page.request.get('/api/admin/price-catalog')).json();
  const set = await (await page.request.get(`/api/admin/price-catalog/sets/${overview.active.id}`)).json();
  return (set.entries as { name: string; section: string; priceCents: number | null; deleted?: boolean }[]).find((e) => e.name === name);
};

test.describe('菜品理顺第 3 批：菜品管理里改，价目表同时改', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 1280, '会切换价目表，只在门店电脑尺寸执行一次');

  test('对接了价目表的菜：行上写明哪一节、改价同时改价目表；新增餐厅的菜选一节记进价目表', async ({ page }) => {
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
  // 价目表建菜要挂一个在用的出品档口（演示库里可能一个都没有）：没有就建一个
  type Admin = { stations: { id: number; name: string; active: boolean; sortOrder: number }[]; rules: DiningRules };
  let admin = (await (await page.request.get('/api/admin/dining')).json()) as Admin;
  if (!admin.stations.some((s) => s.active)) {
    const old = admin.stations.find((s) => s.name === '回写热菜');
    if (old) await put(page, `/api/admin/dining/stations/${old.id}`, { name: old.name, sortOrder: old.sortOrder, active: true });
    else await post(page, '/api/admin/dining/stations', { name: '回写热菜' });
    admin = (await (await page.request.get('/api/admin/dining')).json()) as Admin;
  }
  // 这道粥进生效中的价目表（对接上、建成菜）：已经有生效中的，用菜品管理的「新增菜品」记进「早餐」（生效中价目表的零点菜品不能在价目表里加，第 3b 批）；
  // 没有就导入一份只有零点菜品的、切换生效
  const active = (await (await page.request.get('/api/admin/price-catalog')).json()).active as { id: number } | null;
  if (active) {
    const slot = allDiningSlots(diningOutletsOf(admin.rules)).find((s) => s.outlet === 'restaurant')!;
    await post(page, '/api/dining/dishes', {
      clientKey: crypto.randomUUID(),
      name: PORRIDGE,
      category: '餐饮',
      slot: slotKey(slot),
      stationId: admin.stations.find((s) => s.active)!.id,
      imageId: null,
      methods: [],
      addons: [],
      combo: [],
      prices: { standard: 3800 },
      priceSection: '早餐',
    });
  } else {
    // 菜品理顺第 4a 批（LS8）起价目表新建的菜挂小类的默认档口，没设的成草稿、先不上架（菜品管理默认不列）：餐厅第一个小类没设的设上
    const first = slotKey(allDiningSlots(diningOutletsOf(admin.rules)).find((s) => s.outlet === 'restaurant')!);
    const groupStations = (admin.rules.groupStations ?? {}) as Record<string, number>;
    if (!admin.stations.some((s) => s.active && s.id === groupStations[first])) {
      await put(page, '/api/admin/dining/group-stations', { groupStations: { ...groupStations, [first]: admin.stations.find((s) => s.active)!.id } });
    }
    const xlsxBase64 = book();
    const preview = await post(page, '/api/admin/price-catalog/import/preview', { fileName: 'dish.xlsx', xlsxBase64, sheet: 'dish' });
    const draft = await post(page, '/api/admin/price-catalog/import', {
      fileName: 'dish.xlsx',
      xlsxBase64,
      sheet: 'dish',
      previewDigest: preview.digest,
      title: `回写演练${RUN}`,
      opKey: crypto.randomUUID(),
    });
    await post(page, '/api/admin/price-catalog/activate', { draftId: draft.id, opKey: crypto.randomUUID(), countReason: '演练：只导了零点菜品' });
  }

  await page.goto('/admin/dining/dishes');
  await page.getByTestId('dishes-search').fill(RUN);
  await expect(page.getByTestId(`dish-price-entry-${PORRIDGE}`)).toContainText('价目表 · 早餐');

  // 改价：弹窗写明价目表同时改；改完价目表里那一项是新价
  await page.getByTestId(`dish-price-${PORRIDGE}`).click();
  await expect(page.getByTestId('dish-price-catalog')).toContainText('全品类价目表「早餐」');
  await page.getByTestId('dish-price-new-standard').fill('42');
  await page.getByTestId('dish-price-reasons').getByRole('button', { name: '食材涨价' }).click();
  await page.getByTestId('dish-price-save').click();
  await expect(page.getByText(`「${PORRIDGE}」已改价，价目表同时改了`)).toBeVisible();
  expect((await entryOf(page, PORRIDGE))?.priceCents).toBe(4200);

  // 新增餐厅的菜：选「晚餐」，保存后价目表里多一项
  await page.getByTestId('dishes-new').click();
  await page.getByTestId('dish-name').fill(BEEF);
  await page.getByTestId('dish-station').selectOption({ index: 1 });
  await page.getByTestId('dish-price-input-standard').fill('58');
  await page.getByTestId('dish-price-section').selectOption('晚餐');
  await page.getByTestId('dish-save').click();
  await expect(page.getByText(`已新增「${BEEF}」`)).toBeVisible();
  await expect(page.getByTestId(`dish-price-entry-${BEEF}`)).toContainText('价目表 · 晚餐');
  expect(await entryOf(page, BEEF)).toMatchObject({ section: '晚餐', priceCents: 5800 });
}
