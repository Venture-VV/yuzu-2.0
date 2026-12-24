// 前台体验与开发任务 2026-12-15（店主，编号 01–12）里要在页面上看的几条：
//   01 收款登记到一半按 Esc：登记的钱先问一句、不丢；退回账单以后底下写着留着多少，再按 F12 带回来；
//   02 一走一留：结清汇总、确认按钮、完成页写的都是这一笔一共收的（离场的 + 买单不离场的），分行写清；
//   07 F4 减免：问金额时写清「基数 + 服务费 − 抹零 = 现在应收」，敲了金额先算出减免后的应收；
//   09 结完按「下一位」：同组剩下的两张都列出来、都不勾（CRMZ1），不带上一位的金额；
//   10 客诉台账按标签筛着按 F9：先问打当前筛选还是全部标签，默认当前筛选、打印页条数和台账一样；选全部标签先写明现在几条、将打几条；
//   TY13 普通换牌、账还没取回来：对着账办的键当场说正在取哪张的账，不补办；
//   TY14 放下以后再打开同一张、别处刚收了押金：新的核对没到先不写旧应收、不能记收款，到了带上押金抵扣。
// 08（交易号 4–32 位）在 frontline-cashier.spec.ts，11（外出时长）在 cashier-away-f2.spec.ts，12（发卡台快捷键）在 frontline-frontdesk.spec.ts；
// 03、04、05、06 的计算与接口在 tests/frontdesk-ux-unit.test.ts、tests/bookings.test.ts、tests/frontdesk-checkout-split.test.ts。
// 会收钱、改数据，只在门店电脑尺寸跑一次；自己发牌，用完都结掉。
import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { CheckoutPreview } from '../src/shared/checkout';
import { checkoutRoundOff, checkoutServiceFee, withServiceFees } from '../src/shared/frontdesk-billing';
import { formatYuan } from '../src/shared/money';
import { waivedOf } from '../src/shared/tag-deposit';
import { passPortal } from './portal';
import { ensureShift } from './shift';

/** 人手敲字的间隔：快于 50 毫秒的一串会被认成读卡器（同 frontline-cashier.spec.ts 的 HAND_DELAY） */
const HAND_DELAY = 90;

async function login(page: Page) {
  await page.goto('/login');
  await page.fill('#username', 'linlan');
  await page.fill('#password', 'yuzu2026');
  await page.getByRole('button', { name: '登录' }).click();
  await passPortal(page);
}

/** 空闲的男宾普通柜：从空牌的八分之一处挑（别的用例从八分之三、中间、八分之五、四分之三挑，不撞） */
async function freeTags(page: Page, n: number) {
  const board = (await (await page.request.get('/api/frontdesk/board')).json()) as {
    tags: { code: string; zone: string; kind: string; active: boolean; locked: boolean; serviceStatus: string; visit: unknown }[];
  };
  const free = board.tags
    .filter((t) => t.zone === 'male' && t.kind === 'normal' && t.active && !t.locked && t.serviceStatus === 'normal' && !t.visit)
    .map((t) => t.code)
    .sort();
  const at = Math.floor(free.length / 8);
  return free.slice(at, at + n);
}

/** 一次发几张：这几张是同行 */
async function checkin(page: Page, tags: string[]) {
  const r = await page.request.post('/api/frontdesk/checkins', { data: { clientKey: randomUUID(), guests: tags.map((tagCode) => ({ tagCode, zone: 'male', guestLabel: 'E2E 体验1215' })) } });
  expect(r.status(), await r.text()).toBe(201);
  return ((await r.json()) as { visits: { id: number; tagCode: string }[] }).visits;
}

const statusOf = async (page: Page, id: number) => ((await (await page.request.get(`/api/frontdesk/visits/${id}`)).json()) as { status: string }).status;

/** 收尾：还开着的照核对收现金结掉（预付照押金处理；服务费、自动抹零照收款区的算法） */
async function settle(page: Page, ids: number[]) {
  for (const id of ids) {
    if ((await statusOf(page, id)) !== 'open') continue;
    const p = (await (await page.request.get(`/api/frontdesk/checkout-preview?ids=${id}`)).json()) as CheckoutPreview;
    const due = p.totalAmount - (p.lineDiscountAmount ?? 0);
    const pays = [{ method: 'cash', amount: due }];
    const fee = checkoutServiceFee(p.serviceFee, pays);
    const round = checkoutRoundOff(due + fee.amount, pays, withServiceFees(p.roundOff, fee.byVisit), waivedOf(p.deposits)).amount;
    const r = await page.request.post('/api/frontdesk/checkouts', {
      data: {
        clientKey: randomUUID(),
        visitIds: [id],
        expectedTotal: p.totalAmount + fee.amount,
        expectedLineDiscount: p.lineDiscountAmount,
        payments: [{ method: 'cash', amount: due + fee.amount - round }],
      },
    });
    expect(r.status(), await r.text()).toBe(200);
  }
}

/** 里面最后一个「¥7,088.00」→ 708800 分 */
async function cents(el: Locator): Promise<number> {
  const all = [...((await el.textContent()) ?? '').matchAll(/¥\s*([\d,]+\.\d{2})/g)];
  return Math.round(Number(all[all.length - 1]?.[1]?.replace(/,/g, '') ?? NaN) * 100);
}

async function openTag(page: Page, tag: string) {
  await page.keyboard.type(tag, { delay: HAND_DELAY });
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('bill-tag')).toHaveText(tag);
}

test('02、09：一走一留——结清汇总、确认按钮、完成页都写一共收的；下一位列出剩下两张、都不勾', async ({ page }, info) => {
  test.skip(info.project.name !== '门店电脑', '会收钱、改数据：只在门店电脑尺寸跑一次');
  await page.setViewportSize({ width: 1280, height: 720 });
  await login(page);
  await ensureShift(page);
  const tags = await freeTags(page, 3);
  expect(tags).toHaveLength(3);
  const [a, b, c] = tags as [string, string, string];
  const visits = await checkin(page, [a, b, c]);
  try {
    await page.goto('/crm/cashier');
    await expect(page.getByTestId('cashier-desk')).toBeVisible();
    await openTag(page, a);
    const due = page.getByTestId('checkout-due');
    await expect(due).toBeVisible();
    const leave = await cents(due);
    expect(leave).toBeGreaterThan(0);

    // 乙买单不离场，丙不管：大字 = 甲离场的 + 乙此刻的全额
    await page.getByTestId(`team-tag-${b}`).click();
    // 等乙的账取回来、左栏这一行成了当前行再按：还在取的那一下按键先不办、只提示（TY13，见最后面那条用例）
    // （同 frontline-cashier-stay.spec.ts；首条用例赶上同组明细取得慢时，紧跟着按的 ⇧空格 落空过一次）
    await expect(page.getByTestId(`team-tag-${b}`)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Shift+Space');
    await expect(page.getByTestId('team-count')).toHaveAttribute('data-stay', '1');
    await expect.poll(() => cents(due)).toBeGreaterThan(leave);
    const total = await cents(due);

    await page.keyboard.press('F12');
    await expect(page.getByTestId('pay-dock')).toBeVisible();
    await page.getByTestId('pay-methods').locator('[data-pay="cash"]').click();
    await page.keyboard.press('Enter');
    const summary = page.getByTestId('settle-summary');
    await expect(summary).toHaveAttribute('data-ripe', 'true');
    // 结清汇总：一共收多少，离场的、买单不离场的、本次不结的各一行；确认按钮写的是一共收的，不是只有离场的那一半
    await expect(page.getByTestId('settle-collect')).toContainText(formatYuan(total));
    await expect(page.getByTestId('settle-split-leave')).toContainText(`${a} 离场结清`);
    await expect(page.getByTestId('settle-split-leave')).toContainText(formatYuan(leave));
    await expect(page.getByTestId('settle-split-stay')).toContainText(`${b} 买单不离场 · 留场预付`);
    await expect(page.getByTestId('settle-split-stay')).toContainText(formatYuan(total - leave));
    await expect(page.getByTestId('settle-split-skip')).toContainText(`${c} 本次不结`);
    await expect(page.getByTestId('pay-go')).toContainText(formatYuan(total));

    await page.keyboard.press('Enter');
    const done = page.getByTestId('pay-done');
    await expect(done).toBeVisible();
    // 完成页：同一个合计、同样的分行
    await expect(done).toContainText(formatYuan(total));
    await expect(page.getByTestId('done-split-leave')).toContainText(`${a} 离场结清`);
    await expect(page.getByTestId('done-split-stay')).toContainText(`${b} 买单不离场 · 留场预付`);
    await expect(page.getByTestId('done-split-skip')).toContainText(`${c} 本次不结`);
    expect(await statusOf(page, visits[0]!.id)).not.toBe('open');
    expect(await statusOf(page, visits[1]!.id)).toBe('open');

    // 09、CRMZ1：下一位——剩下的乙、丙都列出来、都不勾，由收银员自己选；不带甲的金额，没勾不能进收款
    await page.keyboard.press('Enter');
    await expect(done).toHaveCount(0);
    await expect(page.getByTestId(`team-check-${b}`)).toBeVisible();
    await expect(page.getByTestId(`team-check-${b}`)).not.toBeChecked();
    await expect(page.getByTestId(`team-check-${c}`)).not.toBeChecked();
    await expect(page.getByTestId(`team-check-${a}`)).toHaveCount(0);
    await expect(page.getByTestId('checkout-area')).not.toContainText(`手牌 ${a}`);
    // 下一位的账取回来了（左栏有一行是当前行）再按 F12：没取回来时按了也进不了收款，那样后面这一句等于没验
    await expect(page.locator('[data-testid^="team-tag-"][aria-pressed="true"]')).toHaveCount(1);
    await page.keyboard.press('F12');
    await expect(page.getByTestId('pay-dock')).toHaveCount(0);
  } finally {
    await settle(
      page,
      visits.map((v) => v.id),
    );
  }
});

test('01、07：登记到一半按 Esc 先问、退回账单留着、F12 带回来；F4 减免写清基数与减免后的应收', async ({ page }, info) => {
  test.skip(info.project.name !== '门店电脑', '会改数据：只在门店电脑尺寸跑一次');
  await page.setViewportSize({ width: 1280, height: 720 });
  await login(page);
  await ensureShift(page);
  const [tag] = await freeTags(page, 1);
  expect(tag).toBeTruthy();
  const visits = await checkin(page, [tag!]);
  try {
    await page.goto('/crm/cashier');
    await expect(page.getByTestId('cashier-desk')).toBeVisible();
    await openTag(page, tag!);
    await expect(page.getByTestId('checkout-due')).toBeVisible();
    const dueNow = await cents(page.getByTestId('checkout-due'));
    expect(dueNow).toBeGreaterThan(200);

    // 07：F4 问金额——那一句写清现在应收怎么来的，和屏上的大字是同一个数；敲了金额先算出减免后的应收。Esc 不记
    await page.keyboard.press('F4');
    const ask = page.getByTestId('ask-panel');
    await expect(ask).toContainText('减多少钱？基数');
    await expect(ask).toContainText(`= 现在应收 ${formatYuan(dueNow)}`);
    await expect(page.getByTestId('ask-live')).toContainText('敲金额，这里先算出减免后的应收');
    await page.keyboard.type('1', { delay: HAND_DELAY });
    await expect(page.getByTestId('ask-live')).toContainText('减 ¥1.00 以后：基数');
    await expect(page.getByTestId('ask-live')).toContainText('= 减免后应收');
    await expect(page.getByTestId('ask-live')).toContainText('比现在少收');
    await page.keyboard.press('Escape');
    await expect(ask).toHaveCount(0);
    expect(await cents(page.getByTestId('checkout-due'))).toBe(dueNow);

    // 01：收款区先登记现金 ¥1，还差着就按 Esc——先问一句，登记的不丢
    await page.keyboard.press('F12');
    const dock = page.getByTestId('pay-dock');
    await expect(dock).toBeVisible();
    await page.keyboard.type('1', { delay: HAND_DELAY });
    await page.keyboard.press('Enter');
    await expect(dock).toContainText('¥1.00');
    await page.keyboard.press('Escape');
    await expect(ask).toContainText('已登记');
    await expect(ask).toContainText('¥1.00');
    await expect(ask).toContainText('接着收');
    await expect(ask).toContainText('退回账单');
    // 第 2 项「退回账单」：收款区收起，底下写着留着的这一笔
    await page.keyboard.press('2');
    await expect(dock).toHaveCount(0);
    await expect(page.getByTestId('pay-held')).toContainText('¥1.00');
    // 再按 F12：登记的那一笔带回来，不用重输
    await page.keyboard.press('F12');
    await expect(dock).toBeVisible();
    await expect(dock).toContainText('¥1.00');
    await expect(page.getByTestId('pay-held')).toHaveCount(0);
    // 第 3 项「放弃」才清掉
    await page.keyboard.press('Escape');
    await expect(ask).toContainText('已登记');
    await page.keyboard.press('3');
    await expect(dock).toHaveCount(0);
    await expect(page.getByTestId('pay-held')).toHaveCount(0);
    expect(await statusOf(page, visits[0]!.id)).toBe('open');
  } finally {
    await settle(
      page,
      visits.map((v) => v.id),
    );
  }
});

test('10：客诉台账按标签筛着按 F9——先问打哪些，默认当前筛选；全部标签先写明现在几条、将打印几条', async ({ page, context }, info) => {
  test.skip(info.project.name !== '门店电脑', '会改数据：只在门店电脑尺寸跑一次');
  await page.setViewportSize({ width: 1280, height: 720 });
  // 打印页带 auto=1 会自己打印、关窗：这里只看内容
  await context.addInitScript(() => {
    window.print = () => {};
    window.close = () => {};
  });
  await login(page);
  await ensureShift(page);
  const [tag] = await freeTags(page, 1);
  expect(tag).toBeTruthy();
  const visits = await checkin(page, [tag!]);
  const mark = `E2E体验10-${Date.now() % 100000}`;
  try {
    // 发卡台 F3 快记：同一张牌记一条客诉、一条特殊关照
    await page.goto('/crm/frontdesk');
    await expect(page.getByTestId('issue-desk')).toBeVisible();
    await expect(page.locator('[data-testid^="area-male-"]').first()).toBeVisible();
    for (const [pick, note] of [
      ['1', `${mark} 嫌水温低`],
      ['2', `${mark} 老人同行`],
    ] as const) {
      await page.keyboard.press('F3');
      await expect(page.getByTestId('ask-panel')).toContainText('哪张手牌');
      await page.keyboard.type(tag!, { delay: HAND_DELAY });
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('ask-panel')).not.toContainText('哪张手牌');
      await page.keyboard.press(pick);
      // 等到问「写清楚是什么事」、光标进了那个输入框再敲（紧跟着敲会落在上一问里）
      await expect(page.getByTestId('ask-panel')).toContainText('回车记下');
      const box = page.locator('input:focus');
      await expect(box).toBeVisible();
      await box.fill(note);
      await box.press('Enter');
      await expect(page.getByTestId('ask-panel')).toHaveCount(0);
    }

    await page.goto('/crm/complaints');
    await expect(page.getByTestId('complaints-table')).toBeVisible();
    await expect(page.getByTestId('complaints-table')).toContainText(`${mark} 老人同行`);
    await page.getByTestId('complaints-tag-客诉').click();
    await expect(page.getByTestId('complaints-table')).toContainText(`${mark} 嫌水温低`);
    await expect(page.getByTestId('complaints-table')).not.toContainText(`${mark} 老人同行`);
    const shown = await page.locator('[data-testid^="complaint-status-"]').count();
    expect(shown).toBeGreaterThan(0);

    // F9：不直接开打印窗口，先问；第 1 项是当前筛选、写着台账上的条数
    const ask = page.getByTestId('complaints-ask');
    await page.keyboard.press('F9');
    await expect(ask).toContainText('打印台账');
    await expect(ask).toContainText(`现在按标签「客诉」筛出 ${shown} 条。打哪些？`);
    await expect(ask).toContainText(`当前筛选 · ${shown} 条`);
    const all = Number(/全部标签 · (\d+) 条/.exec((await ask.textContent()) ?? '')?.[1]);
    expect(all).toBeGreaterThan(shown);
    const pop1 = context.waitForEvent('page');
    await page.keyboard.press('1');
    const p1 = await pop1;
    await expect(p1.getByTestId('print-complaints')).toContainText(`标签「客诉」 · 共 ${shown} 条`);
    await expect(p1.getByTestId('print-complaints')).toContainText(`${mark} 嫌水温低`);
    await expect(p1.getByTestId('print-complaints')).not.toContainText(`${mark} 老人同行`);
    expect(new URL(p1.url()).searchParams.get('tag')).toBe('客诉');
    await p1.close();
    await expect(page.getByTestId('complaints-recent')).toContainText('和台账上列着的一样');

    // 选全部标签：再确认一次，写明现在筛出几条、将打印几条；确认了才开窗口，打的是全部
    await page.keyboard.press('F9');
    await expect(ask).toContainText('打哪些？');
    await page.keyboard.press('2');
    await expect(ask).toContainText(`现在筛出的是 ${shown} 条，全部标签将打印 ${all} 条。确定打 ${all} 条？`);
    const pop2 = context.waitForEvent('page');
    await page.keyboard.press('Enter');
    const p2 = await pop2;
    await expect(p2.getByTestId('print-complaints')).toContainText(`共 ${all} 条`);
    await expect(p2.getByTestId('print-complaints')).toContainText(`${mark} 老人同行`);
    expect(new URL(p2.url()).searchParams.get('tag')).toBeNull();
    await p2.close();
    // 台账上两条都还在（打印不动记录）
    await page.getByTestId('complaints-tag-特殊关照').click();
    await expect(page.getByTestId('complaints-table')).toContainText(`${mark} 老人同行`);
  } finally {
    await settle(
      page,
      visits.map((v) => v.id),
    );
  }
});

test('TY13：同组点另一张、账还没取回来——⇧空格、空格、回车、F12 当场说正在取哪张的账；取到了不补办，再按才算', async ({ page }, info) => {
  test.skip(info.project.name !== '门店电脑', '会收钱、改数据：只在门店电脑尺寸跑一次');
  await page.setViewportSize({ width: 1280, height: 720 });
  await login(page);
  await ensureShift(page);
  const tags = await freeTags(page, 2);
  expect(tags).toHaveLength(2);
  const [a, b] = tags as [string, string];
  const visits = await checkin(page, [a, b]);
  const vb = visits.find((v) => v.tagCode === b)!;
  let release = () => {};
  try {
    await page.goto('/crm/cashier');
    await expect(page.getByTestId('cashier-desk')).toBeVisible();
    // 乙自己那份、同组批量那份都拖住：批量那份先到会顶上（queries.ts 的 fromBatch），那就不是「还没取回来」了
    const held = new Promise<void>((r) => (release = r));
    await page.route(
      (url) => url.pathname === `/api/frontdesk/visits/${vb.id}` || url.pathname === '/api/frontdesk/visits/batch',
      async (route) => {
        await held;
        await route.continue();
      },
    );
    await openTag(page, a);
    await expect(page.getByTestId('checkout-due')).toBeVisible();
    await page.getByTestId(`team-tag-${b}`).click();
    await expect(page.getByTestId('bill-tag')).toHaveCount(0);
    // 修之前：前三个键一点反应没有，F12 说「先敲牌号打开一张手牌」
    const keys = ['Shift+Space', 'Space', 'Enter', 'F12'];
    for (const [i, key] of keys.entries()) {
      await page.keyboard.press(key);
      await expect(page.getByText(`正在取手牌 ${b} 的账`), key).toHaveCount(i + 1);
    }
    await expect(page.getByText('先敲牌号打开一张手牌')).toHaveCount(0);
    await expect(page.getByTestId('pay-dock')).toHaveCount(0);
    await expect(page.getByTestId('checkout-fetching')).toContainText('正在取账');

    // 取到了：刚才按的四下都不补办；再按 ⇧空格 才标上买单不离场，F12 照常进收款
    release();
    await expect(page.getByTestId(`team-tag-${b}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('team-count')).toHaveAttribute('data-stay', '0');
    await expect(page.getByTestId('pay-dock')).toHaveCount(0);
    await page.keyboard.press('Shift+Space');
    await expect(page.getByTestId('team-count')).toHaveAttribute('data-stay', '1');
    await page.keyboard.press('F12');
    await expect(page.getByTestId('pay-dock')).toBeVisible();
    await page.keyboard.press('Escape');
  } finally {
    release();
    await settle(
      page,
      visits.map((v) => v.id),
    );
  }
});

test('TY14：放下再打开同一张、别处刚收了押金——新的核对没到先不写旧应收、不能记收款；到了带上押金抵扣', async ({ page }, info) => {
  test.skip(info.project.name !== '门店电脑', '会收钱、改数据：只在门店电脑尺寸跑一次');
  await page.setViewportSize({ width: 1280, height: 720 });
  await login(page);
  await ensureShift(page);
  const [tag] = await freeTags(page, 1);
  expect(tag).toBeTruthy();
  const [v] = await checkin(page, [tag!]);
  const isPreview = (url: URL) => url.pathname === '/api/frontdesk/checkout-preview' && url.searchParams.get('ids') === String(v!.id);
  let release = () => {};
  let gotAt = 0;
  page.on('response', (r) => {
    if (isPreview(new URL(r.url()))) gotAt = Date.now();
  });
  try {
    await page.goto('/crm/cashier');
    await expect(page.getByTestId('cashier-desk')).toBeVisible();
    await openTag(page, tag!);
    const due = page.getByTestId('checkout-due');
    await expect(due).toBeVisible();
    // 放下这一组（Esc 两次），别的电脑给他收 ¥50 押金
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('bill-tag')).toHaveCount(0);
    const d = await page.request.post(`/api/frontdesk/visits/${v!.id}/deposits`, {
      data: { clientKey: randomUUID(), method: 'cash', amount: 5000, reason: 'E2E 押金', kind: 'deposit', ref: '' },
    });
    expect(d.status(), await d.text()).toBeLessThan(300);
    // 页面取过的 5 秒内不重取（App.tsx 的 staleTime）：等上一次取回来过了 5 秒，再打开才会先拿旧的、同时去取新的
    expect(gotAt).toBeGreaterThan(0);
    await expect.poll(() => Date.now() - gotAt, { timeout: 15_000 }).toBeGreaterThan(5_200);
    const held = new Promise<void>((r) => (release = r));
    await page.route(isPreview, async (route) => {
      await held;
      await route.continue();
    });
    await openTag(page, tag!);
    // 修之前：先写着放下以前的应收，F12 照那一份进收款——不带押金抵扣，新的到了也不补
    await expect(due).toHaveCount(0);
    await page.keyboard.press('F12');
    const dock = page.getByTestId('pay-dock');
    await expect(dock).toBeVisible();
    await expect(due).toContainText('正在取账');
    await page.keyboard.press('Enter');
    await expect(dock).toContainText('应收还没取到');
    release();
    await expect(dock).toContainText('押金抵扣');
    await expect(due).toContainText('¥');
    await page.keyboard.press('Escape');
  } finally {
    release();
    const now = (await (await page.request.get(`/api/frontdesk/visits/${v!.id}`)).json()) as { deposits: { id: number; status: string }[] };
    for (const x of now.deposits.filter((d) => d.status === 'held')) await page.request.post(`/api/frontdesk/deposits/${x.id}/refund`, { data: { clientKey: randomUUID() } });
    await settle(page, [v!.id]);
  }
});
