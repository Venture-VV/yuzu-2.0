// 电子菜单第 E3 批「平板开台」的平板页面（店主 2026-12-14 确认，docs/EMENU_MENUS.md 第 7 节，MU9、MU10、MU12、MU19、MU24）：
//   后台开着「平板开台」时，平板打开是锁着的选桌页 → 服务员输点单密码解锁 → 选这一餐的菜单 → 选桌页按首字母分区（记住上次点的）、收银开的台点不了
//   → 点空桌、开台框里服务员填人数（收费区的桌顺手填手牌，自助位置不用；店主 2026-12-16 MU43）开台 → 交给客人：欢迎页是氛围大图，
//   点一下进菜单 → 点菜、下单：单上带着选的菜单与交出去的时刻 → 回到选桌页（没开点单密码的锁着）→ 用餐中的桌点了直接进菜单接着点。
// 店主 2026-12-16（MU39–MU41）：开了台的欢迎页、菜单页左下角「返回」只有继续点餐、结束点餐回选桌页，
//   没有返回工作台、退出登录（平板在客人手上，那两样只在选桌页）；用餐中的自助桌点了先问「继续点餐 / 清台」，还有没上的菜清不了。
//   还没开台的欢迎页（断网点餐）员工按住「回选桌页」在 e2e/emenu.spec.ts 的断网用例里。
// 只在「门店电脑」这一组跑，另开小米平板 6S Pro 12.4 大小的窗口（1355 × 903）；菜单、桌、下单都是拦在浏览器里的合成数据（不进库）。
// 只要 seed-demo 的店主 linlan（密码 yuzu2026）。可重复执行。
import { expect, test, type Locator } from '@playwright/test';
import type { EmenuDishView, EmenuLayout, EmenuMenu, EmenuOrderBody } from '../src/shared/emenu';
import type { TabletMenus, TabletTables } from '../src/shared/emenu-menus';
import { passPortal } from './portal';

const PASSWORD = 'yuzu2026';
const XIAOMI = { width: 1355, height: 903 };
const PIN = '246810';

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
  const long = dish(2, '清蒸鱼', 'Steamed Fish');
  // 不在 SKU 表出餐时间的（第 E4 批，MU30）：灰显、写「11:00 开卖」，加号点不了
  const later = { ...dish(3, '白粥', 'Congee'), specs: [{ ...dish(3, '白粥', 'Congee').specs[0]!, state: 'closed' as const, opensAt: 660 }] };

  const page = (layout: EmenuLayout, dishes: (EmenuDishView | null)[]) => ({ layout, title: '精品推荐', titleEn: 'BEST SELLERS', dishes });
  return {
    serverTime: new Date().toISOString(),
    businessDate: '2026-12-15',
    enabled: true,
    rules: {
      footerText: '',
      avoidOptions: [],
      serveOptions: ['即起'],
      idleMinutes: 0,
      langSwitch: true,
      optionsEn: {},
      motion: false,
      requirePin: false,
      textSize: 'design',
      coverUrl: null,
    },
    categories: [
      {
        id: 1,
        name: '主菜',
        nameEn: 'MAINS',
        open: true,
        // 一键导入的排法：两行的后面空一格（第三格放一道不在出餐时间的）
        pages: [page('trio_row', [short, long, later])],
      },
    ],
    tables: [],
    meal: 'lunch',
  } as unknown as EmenuMenu;
}

const MENUS: TabletMenus = {
  meal: { key: 'lunch', name: '午餐', until: 870 },
  menus: [
    { id: 7, name: '大厅午餐', nameEn: '' },
    { id: 8, name: '自助午餐', nameEn: '' },
  ],
};
const free = { area: '大厅', buffet: false, guests: null, tags: [], since: null, orders: 0 };
const TABLES: TabletTables = {
  menuId: 7,
  tables: [
    { id: 1, name: 'A1', group: 'A', state: 'free', ...free },
    { id: 2, name: 'A2', group: 'A', state: 'dining', ...free, guests: 3, tags: ['··61'], since: new Date().toISOString(), orders: 1 },
    { id: 3, name: 'B1', group: 'B', state: 'cashier', ...free, guests: 2 },
    { id: 4, name: '8号', group: '其他', state: 'free', ...free },
    { id: 5, name: 'A3', group: 'A', state: 'dirty', ...free, guests: 2, tags: ['··62'], tablet: true, sessionId: 55 },
    { id: 6, name: 'A4', group: 'A', state: 'dining', ...free, guests: 2, tags: ['··63'], tablet: true, sessionId: 66, since: new Date().toISOString(), orders: 0 },
    { id: 7, name: 'A5', group: 'A', state: 'dining', ...free, area: '自助区', buffet: true, guests: 2, sessionId: 77, since: new Date().toISOString(), orders: 1 },
  ],
};

test('平板开台：解锁、选菜单、选桌、交给客人、下单带着菜单、回选桌页、接着点（MU7–MU12）', async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== '门店电脑', '平板窗口只在门店电脑这一组另开一次');
  const ctx = await browser.newContext({ baseURL, viewport: XIAOMI, hasTouch: true, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  const page = await ctx.newPage();
  const menuUrls: string[] = [];
  const orders: EmenuOrderBody[] = [];
  const tableChecks: { checkedAt: string; tableRevision: string }[] = [];
  const pins: string[] = [];
  const opens: Record<string, unknown>[] = [];
  const clears: Record<string, unknown>[] = [];
  const buffetClears: Record<string, unknown>[] = [];
  const edits: Record<string, unknown>[] = [];
  // 第一次下单后重返选桌时先扣住回包，防止轮询或机器速度影响验收。
  let sendAfterClear!: () => void;
  const afterClear = new Promise<void>((resolve) => {
    sendAfterClear = resolve;
  });
  let sendTables!: () => void;
  const nextTables = new Promise<void>((resolve) => {
    sendTables = resolve;
  });
  try {
    await page.goto('/login');
    await page.fill('#username', 'linlan');
    await page.fill('#password', PASSWORD);
    await page.getByRole('button', { name: '登录' }).click();
    await passPortal(page);
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/emenu/**', async (route, request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/emenu/orders' && request.method() === 'POST') {
        const body = request.postDataJSON() as EmenuOrderBody;
        orders.push(body);
        const guest = { visitId: body.visitId, tagCode: body.tagCode, checkedInAt: new Date().toISOString(), ordered: [], orderedTotal: 0 };
        return route.fulfill({ json: { orderNo: 'D0001', tableName: body.tableName, guests: body.guests, total: body.expectedTotal, quantity: 1, waiterName: '平板', replayed: false, guest } });
      }
      if (url.pathname === '/api/emenu/staff-check') {
        const pin = (request.postDataJSON() as { pin: string }).pin;
        pins.push(pin);
        return pin === PIN ? route.fulfill({ json: { ok: true, displayName: '服务员' } }) : route.fulfill({ status: 403, json: { error: { code: 'PIN_INVALID', message: '点单密码不正确' } } });
      }
      if (url.pathname === '/api/emenu/tables/1/open') {
        opens.push(request.postDataJSON() as Record<string, unknown>);
        return route.fulfill({ json: { sessionId: 99, tableName: 'A1', guests: 2, buffet: false, tag: { visitId: 1, code: 'A8060' } } });
      }
      if (url.pathname === '/api/emenu/tables/6/edit') {
        edits.push(request.postDataJSON() as Record<string, unknown>);
        // 第一次没回话（断网、超时）：平板要原样重提存着的那一份
        if (edits.length === 1) return route.abort('connectionreset');
        return route.fulfill({ json: { tableName: 'A4', guests: 4, tag: { visitId: 31, code: 'A8063' } } });
      }
      if (url.pathname === '/api/emenu/tables/5/clear') {
        clears.push(request.postDataJSON() as Record<string, unknown>);
        return route.fulfill({ json: { tableName: 'A3' } });
      }
      // 自助桌清台（MU41）：还有没上的菜，门店系统拒绝
      if (url.pathname === '/api/emenu/tables/7/clear') {
        buffetClears.push(request.postDataJSON() as Record<string, unknown>);
        return route.fulfill({
          status: 409,
          json: {
            error: { code: 'BUFFET_UNSERVED', message: '桌「A5」还有 1 道菜没上：先去上菜，或到收银桌台页写原因退掉再清台', details: { dishes: [{ name: '牛肉面', quantity: 1, status: 'queued' }] } },
          },
        });
      }
      if (url.pathname === '/api/emenu/tables/2/resume') {
        pins.push((request.postDataJSON() as { pin: string }).pin);
        return route.fulfill({ json: { tableName: 'A2', buffet: false, guests: 3, tags: [{ visitId: 21, code: 'A8061' }] } });
      }
      if (url.pathname === '/api/emenu/tables/7/resume') {
        return route.fulfill({ json: { tableName: 'A5', buffet: true, guests: 2, tags: [] } });
      }
      if (request.method() !== 'GET') return route.abort();
      if (url.pathname === '/api/emenu/menu') {
        menuUrls.push(url.search);
        const menu = syntheticMenu();
        return route.fulfill({ json: { ...menu, rules: { ...menu.rules, buffetAreas: ['自助区'] }, tables: [{ name: 'A5', area: '自助区' }] } });
      }
      if (url.pathname === '/api/emenu/menus') return route.fulfill({ json: MENUS });
      if (url.pathname === '/api/emenu/tables') {
        if (clears.length) await afterClear;
        if (orders.length === 1) {
          await nextTables;
          const tables = TABLES.tables.map((t) => (t.id === 1 ? { ...t, state: 'dining' as const, tablet: true, sessionId: 99, guests: 2, tags: ['··60'], orders: 1 } : t));
          return route.fulfill({ json: { ...TABLES, tables } });
        }
        // 第二次回来时 A1 已由别的平板清台。
        return route.fulfill({ json: TABLES });
      }
      if (url.pathname === '/api/emenu/guest') return route.fulfill({ json: { visitId: 1, tagCode: 'A8060', checkedInAt: new Date().toISOString(), ordered: [], orderedTotal: 0 } });
      if (url.pathname === '/api/emenu/table' && url.searchParams.get('table') === 'A5') {
        const check = { checkedAt: new Date(1700000000000 + tableChecks.length).toISOString(), tableRevision: (tableChecks.length + 1).toString(16).padStart(64, '0') };
        tableChecks.push(check);
        const guest = { visitId: 0, tagCode: '', checkedInAt: check.checkedAt, ordered: [], orderedTotal: 0, table: { name: 'A5', sessionNo: 'T0001' } };
        return route.fulfill({ json: { tableName: 'A5', buffet: true, guest, ...check } });
      }
      if (url.pathname === '/api/emenu/table') return route.fulfill({ json: { tableName: url.searchParams.get('table') ?? 'A1' } });
      if (url.pathname.startsWith('/api/emenu/orders/by-key/')) return route.fulfill({ json: { found: false, abandoned: false } });
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: '没有' } } });
    });
    await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('yuzu.emenu.'))
        .forEach((k) => localStorage.removeItem(k)),
    );
    await page.goto('/emenu');
    /** 按住的键里进度条现在的宽（像素） */
    const fillWidth = (btn: Locator) =>
      btn.evaluate((el) =>
        Math.max(
          0,
          ...Array.from(el.querySelectorAll('span'))
            .filter((sp) => sp.style.width.endsWith('%'))
            .map((sp) => sp.getBoundingClientRect().width),
        ),
      );
    /** 按住确认框里的「清台」走满（MU42），清了或被拒、确认框收起再松手 */
    const holdClear = async () => {
      const ok = page.getByTestId('emenu-desk-clear-ok');
      await ok.hover();
      await page.mouse.down();
      await expect(ok).toHaveAttribute('data-holding', '');
      // 键上的进度条跟着走（每帧改宽度的那条带着过渡时一直停在 0）
      await expect.poll(() => fillWidth(ok)).toBeGreaterThan(10);
      await expect(ok).toHaveCount(0, { timeout: 10_000 });
      await page.mouse.up();
    };
    const unlock = async () => {
      await page.getByTestId('emenu-desk-pin').fill(PIN);
      await page.getByTestId('emenu-desk-unlock').click();
      await expect(page.getByTestId('emenu-desk')).toBeVisible();
    };

    // ① 锁着；服务员输点单密码解锁（后台没开「点单密码」也要，MU10）：输错的不开
    await expect(page.getByTestId('emenu-desk-locked')).toBeVisible();
    await expect(page.getByTestId('emenu-start')).toHaveCount(0);
    await expect(page.getByTestId('emenu-desk-exit')).toBeVisible();
    expect.soft(await page.getByTestId('emenu-leave-key').count(), '锁屏后面不能还有第二个退出键').toBe(0);
    await page.getByTestId('emenu-desk-pin').fill('111111');
    await page.getByTestId('emenu-desk-unlock').click();
    await expect(page.getByTestId('emenu-desk-locked')).toContainText('点单密码不正确');
    await unlock();
    // ② 这一餐两份菜单：选「大厅午餐」
    await expect(page.getByTestId('emenu-desk-menus')).toBeVisible();
    await page.getByTestId('emenu-desk-menu-7').click();
    await expect(page.getByTestId('emenu-desk-menu-name')).toHaveText('大厅午餐 · 午餐');
    // ③ 首字母分区：A、B、其他；点 B 只看 B1（收银开的台，点不了）
    for (const g of ['all', 'A', 'B', '其他']) await expect(page.getByTestId(`emenu-desk-group-${g}`)).toBeVisible();
    await page.getByTestId('emenu-desk-group-B').click();
    await expect(page.getByTestId('emenu-desk-table-A1')).toHaveCount(0);
    await expect(page.getByTestId('emenu-desk-table-B1')).toBeDisabled();
    await expect(page.getByTestId('emenu-desk-table-B1')).toContainText('收银开的台');
    // 记住上次点的分区：重新打开还在 B
    await page.reload();
    await unlock();
    await expect(page.getByTestId('emenu-desk-group-B')).toHaveAttribute('aria-selected', 'true');
    await page.getByTestId('emenu-desk-group-all').click();
    // 手牌只露末两位（#615 安全审查 P1）
    await expect(page.getByTestId('emenu-desk-table-A2')).toContainText('··61');
    await expect(page.getByTestId('emenu-desk-table-A2')).not.toContainText('A8061');

    // ④ 点空桌 A1 → 开台框（MU43）：服务员填人数，收费区的桌顺手填客人的手牌；关掉不开、什么请求都不发
    await page.getByTestId('emenu-desk-table-A1').click();
    const openBox = page.getByTestId('emenu-desk-open');
    await expect(openBox).toBeVisible();
    await expect(page.getByTestId('emenu-desk-open-tag')).toBeVisible();
    await expect(page.getByTestId('emenu-desk-open-buffet')).toHaveCount(0);
    await expect(page.getByTestId('emenu-start')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(openBox).toHaveCount(0);
    // 人数、手牌都要填：没填的不发
    await page.getByTestId('emenu-desk-table-A1').click();
    await page.getByTestId('emenu-desk-open-ok').click();
    await expect(page.getByTestId('emenu-desk-open-error')).toContainText('请填人数');
    await page.getByTestId('emenu-desk-open-guests-2').click();
    await expect(page.getByTestId('emenu-desk-open-guests')).toHaveValue('2');
    await expect(page.getByTestId('emenu-desk-open-guests-2')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('emenu-desk-open-ok').click();
    await expect(page.getByTestId('emenu-desk-open-error')).toContainText('请填客人的手牌号');
    expect(opens).toHaveLength(0);
    await page.getByTestId('emenu-desk-open-tag').fill('8060');
    await page.getByTestId('emenu-desk-open-ok').click();
    // 门店系统核对通过的这一刻开台（第 E3 批第三步，MU18）：带着选的菜单、手牌、人数；开好了才交给客人
    await expect(page.getByTestId('emenu-start')).toBeVisible();
    expect(opens).toHaveLength(1);
    expect(opens[0]).toMatchObject({ menuId: 7, visitId: 1, tagCode: 'A8060', guests: 2 });
    // 开成了：存在平板上的「待确认的开台」清掉（#634 审查 P1：发之前先存、没回话原样重提）
    await expect.poll(() => page.evaluate(() => localStorage.getItem('yuzu.emenu.open.v1'))).toBeNull();
    // 客人拿到的欢迎页：没有填手牌、人数的弹窗；开了台，左下角「返回」点开只有客人的继续点餐、结束点餐回选桌页（MU40），
    // 没有返回工作台、退出登录、员工按住的回选桌页
    const back = page.getByTestId('emenu-leave-key');
    await expect(back).toHaveAttribute('data-kind', 'back');
    await expect(back).toContainText('返回');
    await back.click();
    const sheet = page.getByTestId('emenu-leave');
    await expect(sheet.getByTestId('emenu-leave-stay')).toContainText('继续点餐');
    await expect(sheet.getByTestId('emenu-leave-end')).toContainText('结束点餐 · 回到选桌页');
    for (const id of ['emenu-leave-home', 'emenu-leave-signout', 'emenu-leave-desk']) await expect(sheet.getByTestId(id)).toHaveCount(0);
    await sheet.getByTestId('emenu-leave-stay').click();
    await expect(sheet).toHaveCount(0);
    // 点任意位置就进菜单，什么都不用填
    await page.getByTestId('emenu-start').click();
    await expect(page.getByTestId('emenu-ask')).toHaveCount(0);
    await expect(page.getByTestId('emenu-header')).toBeVisible();
    expect(menuUrls.at(-1)).toBe('?menu=7&table=A1');
    // 不在出餐时间的菜：写几点开卖、加号点不了（MU30）
    await expect(page.getByTestId('emenu-dish-3')).toContainText('11:00 开卖');
    await expect(page.getByTestId('emenu-add-3').first()).toBeDisabled();
    expect(opens).toHaveLength(1);

    // 开了台的菜单页：左下角「返回」点开只有客人的继续点餐、结束点餐回选桌页，没有员工的那一栏（MU40）
    await page.getByTestId('emenu-leave-key').click();
    await expect(sheet.getByTestId('emenu-leave-stay')).toContainText('继续点餐');
    await expect(sheet.getByTestId('emenu-leave-end')).toContainText('结束点餐 · 回到选桌页');
    for (const id of ['emenu-leave-home', 'emenu-leave-signout', 'emenu-leave-desk']) await expect(sheet.getByTestId(id)).toHaveCount(0);
    await expect(sheet).not.toContainText('员工操作');
    await sheet.getByTestId('emenu-leave-stay').click();
    await expect(sheet).toHaveCount(0);

    // ⑤ 点一道、下单：单上带着菜单与交出去的时刻 → 回到选桌页（锁着）
    await page.getByTestId('emenu-add-1').first().click();
    await page.getByTestId('emenu-order-open').click();
    await page.getByTestId('emenu-submit').click();
    await page.getByTestId('emenu-confirm-go').click();
    await expect(page.getByTestId('emenu-success')).toBeVisible();
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ tableName: 'A1', tagCode: 'A8060', guests: 2, menuId: 7 });
    expect(Date.now() - new Date(orders[0]!.menuSince!).getTime()).toBeLessThan(5 * 60_000);
    await expect(page.getByTestId('emenu-desk-locked')).toBeVisible({ timeout: 10_000 });

    // ⑥ 用餐中的 A2：凭解锁时的点单密码向门店系统要这张桌的手牌 → 直接进菜单（不再填手牌、人数），下单记在 A8061
    await unlock();
    const a1 = page.getByTestId('emenu-desk-table-A1');
    await expect(page.getByTestId('emenu-desk-search')).toBeVisible();
    await expect(page.getByTestId('emenu-desk-loading')).toBeVisible();
    expect(await a1.count(), '新桌单还没回来，旧的 A1 空桌不能操作').toBe(0);
    sendTables();
    await expect(a1).toHaveAttribute('data-state', 'dining');
    await a1.click();
    await expect(page.getByTestId('emenu-desk-act-resume')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('emenu-desk-act-resume')).toHaveCount(0);
    await page.getByTestId('emenu-desk-table-A2').click();
    await expect(page.getByTestId('emenu-header')).toBeVisible();
    expect(pins.at(-1)).toBe(PIN);
    await expect(page.getByTestId('emenu-header')).toBeVisible();
    await page.getByTestId('emenu-add-1').first().click();
    await page.getByTestId('emenu-order-open').click();
    await page.getByTestId('emenu-submit').click();
    await page.getByTestId('emenu-confirm-go').click();
    await expect(page.getByTestId('emenu-success')).toBeVisible();
    expect(orders[1]).toMatchObject({ tableName: 'A2', visitId: 21, tagCode: 'A8061', guests: 3, menuId: 7 });
    expect(orders[1]).not.toHaveProperty('tableRevision');

    // #332 自助桌接着点。选桌时和确认时分两次核对，发单带上确认时门店系统给的那一对值。
    await expect(page.getByTestId('emenu-desk-locked')).toBeVisible({ timeout: 10_000 });
    await unlock();
    await expect(a1).toHaveAttribute('data-state', 'free');
    // 用餐中的自助桌（MU41）：先问继续点餐 / 清台（不带手牌，没有改人数、换手牌）
    await page.getByTestId('emenu-desk-table-A5').click();
    await expect(page.getByTestId('emenu-desk-act-resume')).toHaveText('继续点餐');
    await expect(page.getByTestId('emenu-desk-act-clear')).toBeVisible();
    await expect(page.getByTestId('emenu-desk-act-guests')).toHaveCount(0);
    await expect(page.getByTestId('emenu-desk-act-tag')).toHaveCount(0);
    await page.getByTestId('emenu-desk-act-resume').click();
    await expect(page.getByTestId('emenu-header')).toBeVisible();
    expect(tableChecks.length).toBeGreaterThan(0);
    await page.getByTestId('emenu-add-1').first().click();
    await page.getByTestId('emenu-order-open').click();
    await page.getByTestId('emenu-submit').click();
    const before = tableChecks.length;
    await page.getByTestId('emenu-confirm-go').click();
    await expect(page.getByTestId('emenu-success')).toBeVisible();
    expect(tableChecks.length).toBeGreaterThan(before);
    const last = tableChecks.at(-1)!;
    expect(orders[2]).toMatchObject({ tableName: 'A5', visitId: 0, tagCode: '', guests: 2, seenAt: last.checkedAt, tableRevision: last.tableRevision });

    // ⑦ 清台（MU21；店主 2026-12-15）：平板开的、客人已离店的 A3（待清台）直接点就问清台；顶上「清台」按钮照旧能进能退
    await expect(page.getByTestId('emenu-desk-locked')).toBeVisible({ timeout: 10_000 });
    await unlock();
    await expect(page.getByTestId('emenu-desk-table-A3')).toBeEnabled();
    await expect(page.getByTestId('emenu-desk-table-A3')).toContainText('待清台');
    await expect(page.getByTestId('emenu-desk-table-A3')).toContainText('点一下清台');
    await page.getByTestId('emenu-desk-clear-mode').click();
    await expect(page.getByTestId('emenu-desk-table-A1')).toBeDisabled();
    await page.getByTestId('emenu-desk-clear-mode').click();
    await expect(page.getByTestId('emenu-desk-clear-mode')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('emenu-desk-table-A3').click();
    await expect(page.getByRole('dialog')).toContainText('客人已经结账离店');
    // 清台怕误触（MU42）：确认框里点一下（连点两下）不清，只提示要按住；按住约 1.5 秒才清
    const ok = page.getByTestId('emenu-desk-clear-ok');
    await expect(ok).toHaveText('按住清台');
    await ok.dblclick();
    await expect(page.getByTestId('emenu-desk-clear-hint')).toContainText('要按住');
    expect(clears).toHaveLength(0);
    await holdClear();
    await expect.poll(() => clears.length).toBe(1);
    // 清的是确认时看到的那次开台（#634 审查 P1）
    expect(clears[0]).toMatchObject({ pin: PIN, sessionId: 55 });
    // 清台已经回话，但清台后的新桌单还没回来。空桌也要等这一轮，不能拿上次的结果继续开台。
    await expect(page.getByTestId('emenu-desk-clear-ok')).toHaveCount(0);
    await expect(page.getByTestId('emenu-desk-clear-mode')).toHaveAttribute('aria-pressed', 'false');
    await expect(a1).toHaveAttribute('data-state', 'free');
    await expect(a1).toBeDisabled();
    sendAfterClear();
    await expect(a1).toBeEnabled();
    // 回话处理完才清掉存着的（请求拦到了不等于平板已经收到回话）
    await expect.poll(() => page.evaluate(() => localStorage.getItem('yuzu.emenu.clear.v1'))).toBeNull();
    expect(String(clears[0]!.clientKey)).toMatch(/^[0-9a-f-]{36}$/);

    // ⑧ 平板手牌开的桌（MU20；店主 2026-12-15）：点了先问继续点餐 / 改人数 / 换手牌 / 清台；改人数带着这次开台与点单密码
    await expect(page.getByTestId('emenu-desk-clear-mode')).toHaveAttribute('aria-pressed', 'false');
    await page.getByTestId('emenu-desk-table-A4').click();
    await expect(page.getByTestId('emenu-desk-act-resume')).toHaveText('继续点餐');
    // 弹窗里的「清台」：不用先点顶上的按钮，问一句（客人还在店）；不清就关掉，不发请求
    await page.getByTestId('emenu-desk-act-clear').click();
    await expect(page.getByRole('dialog')).toContainText('清台：桌 A4');
    await expect(page.getByRole('dialog')).toContainText('客人还在店');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('emenu-desk-clear-ok')).toHaveCount(0);
    expect(clears).toHaveLength(1);
    await page.getByTestId('emenu-desk-table-A4').click();
    await page.getByTestId('emenu-desk-act-guests').click();
    await page.getByTestId('emenu-desk-edit-value').fill('4');
    await page.getByTestId('emenu-desk-edit-ok').click();
    await expect.poll(() => edits.length).toBe(1);
    expect(edits[0]).toMatchObject({ sessionId: 66, guests: 4, pin: PIN });
    // 没回话：存着的还在
    await expect.poll(() => page.evaluate(() => localStorage.getItem('yuzu.emenu.edit.v1'))).not.toBeNull();
    // #643 审查 P1：改成 5 再确定——先把没确认的「4 位」原样重提（同一个编号），确认了才停下让服务员看一眼
    await page.getByTestId('emenu-desk-edit-value').fill('5');
    await page.getByTestId('emenu-desk-edit-ok').click();
    await expect.poll(() => edits.length).toBe(2);
    expect(edits[1]).toMatchObject({ clientKey: edits[0]!.clientKey, guests: 4 });
    await expect(page.getByRole('alert').filter({ hasText: '已经确认生效' }).first()).toBeVisible();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('yuzu.emenu.edit.v1'))).toBeNull();
    // 再点一次才发「5 位」，新编号
    await page.getByTestId('emenu-desk-edit-ok').click();
    await expect.poll(() => edits.length).toBe(3);
    expect(edits[2]).toMatchObject({ guests: 5 });
    expect(edits[2]!.clientKey).not.toBe(edits[0]!.clientKey);

    // ⑨ 自助桌清台（MU41）：弹窗里点「清台」，说明是自助桌；还有没上的菜门店系统不清，平板写出来、桌还是用餐中
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('emenu-desk-edit-value')).toHaveCount(0);
    await page.getByTestId('emenu-desk-table-A5').click();
    await page.getByTestId('emenu-desk-act-clear').click();
    await expect(page.getByRole('dialog')).toContainText('清台：桌 A5');
    await expect(page.getByRole('dialog')).toContainText('自助桌');
    await holdClear();
    await expect.poll(() => buffetClears.length).toBe(1);
    expect(buffetClears[0]).toMatchObject({ pin: PIN, sessionId: 77 });
    await expect(page.getByTestId('emenu-desk-error')).toContainText('还有 1 道菜没上');
    await expect(page.getByTestId('emenu-desk-error')).toContainText('收银桌台页');
    await expect(page.getByTestId('emenu-desk-clear-ok')).toHaveCount(0);
    // 拒绝了：存着的待确认清台清掉
    await expect.poll(() => page.evaluate(() => localStorage.getItem('yuzu.emenu.clear.v1'))).toBeNull();
    await expect(page.getByTestId('emenu-desk-table-A5')).toHaveAttribute('data-state', 'dining');
  } finally {
    sendTables();
    sendAfterClear();
    await ctx.close();
  }
});

test('开台框（MU43）：手牌对不上不开、数字重了点选、没回话再点原样重提同一个编号；自助位置只填人数，单上带核对桌号的时刻', async ({ browser, baseURL }, info) => {
  test.skip(info.project.name !== '门店电脑', '平板窗口只在门店电脑这一组另开一次');
  const ctx = await browser.newContext({ baseURL, viewport: XIAOMI, hasTouch: true, locale: 'zh-CN', timezoneId: 'Asia/Shanghai' });
  const page = await ctx.newPage();
  const opens: { table: string; body: Record<string, unknown> }[] = [];
  const guestQueries: string[] = [];
  const orders: EmenuOrderBody[] = [];
  const tables: TabletTables = {
    menuId: 7,
    tables: [
      { id: 1, name: 'A1', group: 'A', state: 'free', ...free },
      { id: 9, name: 'Z1', group: 'Z', state: 'free', ...free, area: '自助区', buffet: true },
    ],
  };
  const SEEN = { checkedAt: '2026-12-16T04:00:00.000Z', tableRevision: 'a'.repeat(64) };
  // 自助桌开好以后取核对桌号的时刻：先压着不回，看平板等它（#703 审查 P1）
  let releaseSeen = () => {};
  let seenAsked = 0;
  const seenGate = new Promise<void>((done) => (releaseSeen = done));
  try {
    await page.goto('/login');
    await page.fill('#username', 'linlan');
    await page.fill('#password', PASSWORD);
    await page.getByRole('button', { name: '登录' }).click();
    await passPortal(page);
    await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.route('**/api/emenu/**', async (route, request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/emenu/staff-check') return route.fulfill({ json: { ok: true, displayName: '服务员' } });
      const open = /^\/api\/emenu\/tables\/(\d+)\/open$/.exec(url.pathname);
      if (open) {
        const body = request.postDataJSON() as Record<string, unknown>;
        const table = open[1] === '1' ? 'A1' : 'Z1';
        opens.push({ table, body });
        // A1 第一次没回话（断网、超时）：开台可能已经成了，平板要用同一个编号原样重提
        if (table === 'A1' && opens.filter((o) => o.table === 'A1').length === 1) return route.abort('connectionreset');
        if (table === 'A1') return route.fulfill({ json: { sessionId: 101, tableName: 'A1', guests: body.guests, buffet: false, tag: { visitId: body.visitId, code: body.tagCode } } });
        return route.fulfill({ json: { sessionId: 109, tableName: 'Z1', guests: body.guests, buffet: true, tag: null } });
      }
      if (url.pathname === '/api/emenu/orders' && request.method() === 'POST') {
        const body = request.postDataJSON() as EmenuOrderBody;
        orders.push(body);
        const guest = { visitId: 0, tagCode: '', checkedInAt: new Date().toISOString(), ordered: [], orderedTotal: 0, table: { name: 'Z1', sessionNo: 'T0109' } };
        return route.fulfill({ json: { orderNo: 'D0002', tableName: body.tableName, guests: body.guests, total: body.expectedTotal, quantity: 1, waiterName: '平板', replayed: false, guest } });
      }
      if (request.method() !== 'GET') return route.abort();
      if (url.pathname === '/api/emenu/menu') {
        const menu = syntheticMenu();
        return route.fulfill({ json: { ...menu, rules: { ...menu.rules, buffetAreas: ['自助区'] }, tables: [{ name: 'Z1', area: '自助区' }] } });
      }
      if (url.pathname === '/api/emenu/menus') return route.fulfill({ json: MENUS });
      if (url.pathname === '/api/emenu/tables') return route.fulfill({ json: tables });
      if (url.pathname === '/api/emenu/guest') {
        const tag = url.searchParams.get('tag') ?? '';
        guestQueries.push(tag);
        if (tag === '8060') {
          return route.fulfill({
            status: 409,
            json: { error: { code: 'TAG_AMBIGUOUS', message: '有 2 张在店的手牌数字是 8060，请点选是哪一张', details: { candidates: ['A8060', 'B8060'] } } },
          });
        }
        if (tag === 'B8060') return route.fulfill({ json: { visitId: 2, tagCode: 'B8060', checkedInAt: new Date().toISOString(), ordered: [], orderedTotal: 0 } });
        return route.fulfill({ status: 404, json: { error: { code: 'TAG_NOT_IN_STORE', message: `手牌 ${tag} 现在没有在店客人，请核对牌号` } } });
      }
      if (url.pathname === '/api/emenu/table' && url.searchParams.get('table') === 'Z1') {
        seenAsked++;
        await seenGate;
        const guest = { visitId: 0, tagCode: '', checkedInAt: SEEN.checkedAt, ordered: [], orderedTotal: 0, table: { name: 'Z1', sessionNo: 'T0109' } };
        return route.fulfill({ json: { tableName: 'Z1', buffet: true, guest, ...SEEN } });
      }
      if (url.pathname.startsWith('/api/emenu/orders/by-key/')) return route.fulfill({ json: { found: false, abandoned: false } });
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: '没有' } } });
    });
    await page.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith('yuzu.emenu.'))
        .forEach((k) => localStorage.removeItem(k)),
    );
    await page.goto('/emenu');
    const unlock = async () => {
      await page.getByTestId('emenu-desk-pin').fill(PIN);
      await page.getByTestId('emenu-desk-unlock').click();
      await expect(page.getByTestId('emenu-desk')).toBeVisible();
    };
    const openError = page.getByTestId('emenu-desk-open-error');
    const savedOpen = () => page.evaluate(() => JSON.parse(localStorage.getItem('yuzu.emenu.open.v1') ?? 'null') as { key: string; tableId: number } | null);
    await unlock();
    await page.getByTestId('emenu-desk-menu-7').click();

    // ① 收费区的 A1：手牌对不上门店系统不开（核对手牌是只读的，不发开台、不存待确认）
    await page.getByTestId('emenu-desk-table-A1').click();
    await page.getByTestId('emenu-desk-open-guests').fill('3');
    await page.getByTestId('emenu-desk-open-tag').fill('9999');
    await page.getByTestId('emenu-desk-open-ok').click();
    await expect(openError).toContainText('手牌 9999 现在没有在店客人');
    expect(opens).toHaveLength(0);
    expect(await savedOpen()).toBeNull();

    // ② 数字对得上两张在店的牌：列出来让服务员点选；点 B8060 就按它开台——这一次没回话
    await page.getByTestId('emenu-desk-open-tag').fill('8060');
    await page.getByTestId('emenu-desk-open-ok').click();
    await expect(openError).toContainText('请点选是哪一张');
    await expect(page.getByTestId('emenu-desk-open-tag-A8060')).toBeVisible();
    await page.getByTestId('emenu-desk-open-tag-B8060').click();
    await expect.poll(() => opens.length).toBe(1);
    expect(opens[0]!.body).toMatchObject({ menuId: 7, visitId: 2, tagCode: 'B8060', guests: 3 });
    await expect(openError).toContainText('没连上门店系统，请再点一次「开台」');
    await expect(page.getByTestId('emenu-start')).toHaveCount(0);
    // 发之前先存在平板上（结果待确认），没回话还在
    const firstKey = String(opens[0]!.body.clientKey);
    expect(firstKey).toMatch(/^[0-9a-f-]{36}$/);
    expect(await savedOpen()).toMatchObject({ key: firstKey, tableId: 1 });

    // ③ 关掉再点 A1：带出上一次填的；再点「开台」用同一个编号原样重提，门店系统只开一张 → 交给客人
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('emenu-desk-open')).toHaveCount(0);
    await page.getByTestId('emenu-desk-table-A1').click();
    await expect(page.getByTestId('emenu-desk-open-guests')).toHaveValue('3');
    await expect(page.getByTestId('emenu-desk-open-tag')).toHaveValue('B8060');
    await expect(openError).toContainText('上一次开这张桌没回话');
    await page.getByTestId('emenu-desk-open-ok').click();
    await expect(page.getByTestId('emenu-start')).toBeVisible();
    expect(opens).toHaveLength(2);
    expect(opens[1]!.body).toEqual(opens[0]!.body);
    await expect.poll(savedOpen).toBeNull();
    await page.getByTestId('emenu-start').click();
    await expect(page.getByTestId('emenu-tag')).toContainText('B8060');
    // 结束这一次（客人没点）：回锁着的选桌页
    await page.getByTestId('emenu-tag').click();
    await page.getByTestId('emenu-end-ok').click();
    await expect(page.getByTestId('emenu-desk-locked')).toBeVisible();

    // ④ 自助位置的 Z1：开台框里没有手牌那一格，只填人数（快捷键 4）；开的是自助桌（不带手牌）
    await unlock();
    await page.getByTestId('emenu-desk-table-Z1').click();
    await expect(page.getByTestId('emenu-desk-open-buffet')).toContainText('不用填手牌');
    await expect(page.getByTestId('emenu-desk-open-tag')).toHaveCount(0);
    const asked = guestQueries.length;
    await page.getByTestId('emenu-desk-open-guests-4').click();
    await page.getByTestId('emenu-desk-open-ok').click();
    // 开好了、平板还在取核对桌号的时刻（门店系统慢）：框开着、键灰着，不交给客人，也点不了别的桌（#703 审查 P1：
    // 原来框先关、选桌页先放开，服务员能接着开别的桌，晚到的这一份回来把会话换回 Z1、单记错桌）
    // 等平板真去取了（开台已回话、交接开始）再看：框还开着、键灰着
    await expect.poll(() => seenAsked).toBe(1);
    expect(opens).toHaveLength(3);
    await expect(page.getByTestId('emenu-desk-open-ok')).toBeVisible();
    await expect(page.getByTestId('emenu-desk-open-ok')).toBeDisabled();
    await expect(page.getByTestId('emenu-start')).toHaveCount(0);
    await expect(page.getByTestId('emenu-desk-open')).toContainText('自助位置');
    releaseSeen();
    await expect(page.getByTestId('emenu-start')).toBeVisible();
    expect(opens).toHaveLength(3);
    expect(guestQueries).toHaveLength(asked);
    expect(opens[2]).toMatchObject({ table: 'Z1', body: { menuId: 7, visitId: 0, tagCode: '', guests: 4 } });
    // 点进菜单、下一单：与接着点自助桌一样带着开好台以后核对桌号的那一刻（#332），清台换了一拨晚到的单不记到下一拨上
    await page.getByTestId('emenu-start').click();
    await expect(page.getByTestId('emenu-header')).toBeVisible();
    await page.getByTestId('emenu-add-1').first().click();
    await page.getByTestId('emenu-order-open').click();
    await page.getByTestId('emenu-submit').click();
    await page.getByTestId('emenu-confirm-go').click();
    await expect(page.getByTestId('emenu-success')).toBeVisible();
    expect(orders).toHaveLength(1);
    expect(orders[0]).toMatchObject({ tableName: 'Z1', visitId: 0, tagCode: '', guests: 4, menuId: 7, seenAt: SEEN.checkedAt, tableRevision: SEEN.tableRevision });
  } finally {
    await ctx.close();
  }
});
