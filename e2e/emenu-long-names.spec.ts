// 电子菜单第 E2 批「长菜名」（店主 2026-12-14 确认，docs/EMENU_MENUS.md 第 7 节，MU16、MU17）的浏览器验收：
//   平板上中文名换行显示全名，最多两行；两行还放不下的第二行末尾是「…」；折了两行的那道，英文名与属性跟着往下挪、不压菜名。
//   文字陈列（一键导入给长名字空出后面一格；一行约 10 个字）与三菜 · 等宽（宽一些）各看一页。
// 只在「门店电脑」这一组跑，另开小米平板 6S Pro 12.4 大小的窗口（1355 × 903）；菜单用合成的（只读）。
// 只要 seed-demo 的店主 linlan（密码 yuzu2026）。可重复执行。
import { expect, test, type Page } from '@playwright/test';
import { DEFAULT_EMENU_PERIODS, type EmenuLayout, type EmenuMenu } from '../src/shared/emenu';
import { passPortal } from './portal';

const PASSWORD = 'yuzu2026';
const XIAOMI = { width: 1355, height: 903 };
const LONG15 = '秘制黑椒汁香煎澳洲谷饲牛仔骨'; // 14 个字：文字陈列折两行、全名都在
const LONG40 = '招牌秘制黑椒汁香煎澳洲谷饲安格斯牛仔骨配时令蔬菜拼盘与松露土豆泥及法式红酒烩洋葱'; // 哪种版式两行都放不下：末尾「…」

function syntheticMenu(): EmenuMenu {
  const dish = (id: number, name: string, nameEn: string) => ({
    id,
    name,
    nameEn,
    tagline: '',
    description: '',
    attrs: ['产地：中国广东'],
    unit: '份',
    taglineEn: '',
    descriptionEn: '',
    attrsEn: ['Origin: Guangdong'],
    unitEn: '',
    imageUrl: null,
    detailUrl: null,
    specs: [{ itemId: 9000 + id, label: '', labelEn: '', price: 4200, state: 'ok' as const, remaining: null }],
  });
  const short = dish(1, '牛肉面', 'Beef Noodles');
  const long = dish(2, LONG15, 'Black Pepper Short Ribs');
  const longer = dish(3, LONG40, 'Signature Short Ribs');
  const page = (layout: EmenuLayout, dishes: (ReturnType<typeof dish> | null)[]) => ({ layout, title: '精品推荐', titleEn: 'BEST SELLERS', dishes });
  return {
    serverTime: new Date().toISOString(),
    businessDate: '2026-12-15',
    enabled: true,
    rules: {
      footerText: '',
      avoidOptions: [],
      serveOptions: ['即起'],
      idleMinutes: 0,
      offHours: 'hide',
      langSwitch: true,
      optionsEn: {},
      motion: false,
      requirePin: false,
      textSize: 'design',
      periods: [...DEFAULT_EMENU_PERIODS],
      coverUrl: null,
    },
    period: { ...DEFAULT_EMENU_PERIODS[1]!, end: DEFAULT_EMENU_PERIODS[2]!.start },
    nextChangeAt: null,
    categories: [
      {
        id: 1,
        name: '主菜',
        nameEn: 'MAINS',
        periods: [],
        window: null,
        open: true,
        // 一键导入的排法：两行的后面空一格
        pages: [page('list_text', [short, long, null, longer, null]), page('trio_row', [short, long, longer])],
      },
    ],
    later: [],
    tables: [],
  } as unknown as EmenuMenu;
}

/** 这一页每道菜：菜名几行（量出来的高 ÷ 行高）、文字是否被截、英文名的上沿是否在菜名下沿之下 */
const facts = (page: Page, i: number) =>
  page.evaluate((i) => {
    const root = document.querySelector(`[data-page="${i}"]`)!;
    return [...root.querySelectorAll<HTMLElement>('[data-testid^=emenu-dish-]')].map((d) => {
      const id = d.getAttribute('data-testid')!.replace('emenu-dish-', '');
      const name = d.querySelector<HTMLElement>(`[data-testid="emenu-name-${id}"]`)!;
      const en = d.querySelector<HTMLElement>('[data-studio-part$="en"]');
      const n = name.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(name).lineHeight) * (n.height / name.offsetHeight || 1);
      return {
        id,
        lines: Math.round(n.height / lh),
        cut: name.scrollHeight > name.clientHeight + 1,
        enBelow: en ? en.getBoundingClientRect().top >= n.bottom - 0.5 : true,
      };
    });
  }, i);

test('平板上的长菜名：最多两行，放不下的末尾「…」，英文名不压菜名（MU16、MU17）', async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== '门店电脑', '平板窗口只在门店电脑这一组另开一次');
  const ctx = await browser.newContext({ baseURL, viewport: XIAOMI, hasTouch: true, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  const page = await ctx.newPage();
  try {
    await page.goto('/login');
    await page.fill('#username', 'linlan');
    await page.fill('#password', PASSWORD);
    await page.getByRole('button', { name: '登录' }).click();
    await passPortal(page);
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/emenu/**', (route, request) => {
      const url = new URL(request.url());
      if (request.method() !== 'GET') return route.abort();
      if (url.pathname === '/api/emenu/menu') return route.fulfill({ json: syntheticMenu() });
      if (url.pathname === '/api/emenu/guest') return route.fulfill({ json: { visitId: 1, tagCode: 'A8060', ordered: [], orderedTotal: 0 } });
      if (url.pathname === '/api/emenu/table') return route.fulfill({ json: { tableName: 'A01' } });
      if (url.pathname.startsWith('/api/emenu/orders/by-key/')) return route.fulfill({ json: { found: false, abandoned: false } });
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: '没有' } } });
    });
    await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('yuzu.emenu.'))
        .forEach((k) => localStorage.removeItem(k)),
    );
    await page.goto('/emenu');
    await page.getByTestId('emenu-start').click();
    for (const d of '8060') await page.getByTestId(`emenu-key-${d}`).click();
    await page.getByTestId('emenu-field-table').click();
    await page.getByTestId('emenu-key-clear').click();
    for (const d of '01') await page.getByTestId(`emenu-key-${d}`).click();
    await page.getByTestId('emenu-field-guests').click();
    await page.getByTestId('emenu-key-2').click();
    await page.getByTestId('emenu-ask-go').click();
    await expect(page.getByTestId('emenu-header')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);

    for (const i of [0, 1]) {
      if (i > 0) await page.keyboard.press('ArrowRight');
      await expect(page.getByTestId('emenu-dots')).toHaveAttribute('data-page', String(i));
      await expect(page.locator(`[data-page="${i}"] [data-testid=emenu-dish-2]`)).toHaveCount(1);
      const got = Object.fromEntries((await facts(page, i)).map((f) => [f.id, f]));
      const where = i === 0 ? '文字陈列' : '三菜 · 等宽';
      expect(got['1']!.lines, `${where}：短名一行`).toBe(1);
      // 文字陈列一行约 10 个字：14 个字折两行；三菜 · 等宽宽一些，一行放得下
      expect(got['2']!.lines, `${where}：14 个字`).toBe(i === 0 ? 2 : 1);
      expect(got['2']!.cut, `${where}：14 个字全名都在`).toBe(false);
      expect(got['3']!.lines, `${where}：两行放不下的只占两行`).toBe(2);
      expect(got['3']!.cut, `${where}：两行放不下的被截（末尾「…」）`).toBe(true);
      for (const id of ['1', '2', '3']) expect(got[id]!.enBelow, `${where}：第 ${id} 道英文名在菜名下面`).toBe(true);
    }
  } finally {
    await ctx.close();
  }
});
