// 按勾选结账、几张团员一起离场（店主 2026-12-12 CX78–CX82，docs/CASHIER_REVAMP.md 第 12.7 节）：
// 只勾了两张团员（主手牌没勾）时结账区写这两张本人应付合计、转给主手牌多少；按 F12 和普通买单一样直接收款（CX89，不再问一句），
// 只收本人应付、一次收齐，两张一起离场，结账区写牌收回了；再打开主手牌：已离场的两张自动算进这次结账（勾着、写「牌已收回，可再发」「这次一起结」）。会收钱、改数据，只在门店电脑尺寸跑一次，用完整团结掉。
// CX100（店主 2026-12-18）：团员自己付的那部分收港元——敲客人给的港元，按后台汇率折、找人民币，核对以后离场；主手牌最后一起结时自动带上「预付抵扣（现金）」、只收剩下的。
// 数据库一半在 tests/cashier-leave-by-ticks.test.ts、tests/team-leave-tenders-cx100.test.ts。
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { hkdDue, hkdWorth } from '../src/shared/cashier-v8230';
import type { CheckoutPreview } from '../src/shared/checkout';
import { checkoutServiceFee } from '../src/shared/frontdesk-billing';
import type { GroupPackage, GroupPackageOptions, TeamLeavePlan } from '../src/shared/group-reception';
import { formatYuan } from '../src/shared/money';
import { passPortal } from './portal';
import { ensureShift } from './shift';

async function login(page: Page) {
  await page.goto('/login');
  await page.fill('#username', 'linlan');
  await page.fill('#password', 'yuzu2026');
  await page.getByRole('button', { name: '登录' }).click();
  await passPortal(page);
}

/** 三张空闲的男宾普通柜：从空牌的八分之五处挑（套餐用例从四分之三、收银台的从中间挑，不撞） */
async function freeTags(page: Page) {
  const board = (await (await page.request.get('/api/frontdesk/board')).json()) as {
    tags: { code: string; zone: string; kind: string; active: boolean; locked: boolean; serviceStatus: string; visit: unknown }[];
  };
  const free = board.tags
    .filter((t) => t.zone === 'male' && t.kind === 'normal' && t.active && !t.locked && t.serviceStatus === 'normal' && !t.visit)
    .map((t) => t.code)
    .sort();
  const at = Math.floor((free.length * 5) / 8);
  return free.slice(at, at + 3);
}

async function leavePlan(page: Page, ids: number[]) {
  const r = await page.request.get(`/api/frontdesk/team-leave-plan?ids=${ids.join(',')}`);
  expect(r.status(), await r.text()).toBe(200);
  return ((await r.json()) as { plan: TeamLeavePlan }).plan;
}

test('只勾两张团员：结账区写本人应付合计与转给主手牌，F12 一次收齐两张一起离场；再打开主手牌，离场的两张自动带上', async ({ page }, info) => {
  test.skip(info.project.name !== '门店电脑', '会收钱、改数据：只在门店电脑尺寸跑一次');
  await page.setViewportSize({ width: 1280, height: 720 });
  await login(page);
  await ensureShift(page);
  const opts = (await (await page.request.get('/api/group-packages/options')).json()) as GroupPackageOptions;
  const ticket = opts.ticketTypes[0]!;
  const item = opts.items.find((i) => (i.prices ?? []).length === 1 && i.price >= 3000)!;
  // 套餐只含门票：门票挂主，加的项目团员自己付
  const code = `L${randomUUID().slice(0, 6)}`;
  const saved = await page.request.post('/api/group-packages', {
    data: { code, name: '门票挂主', defaultPayMode: 'partial_self', lines: [{ kind: 'ticket', refId: ticket.id, qty: 1 }] },
  });
  expect(saved.status(), await saved.text()).toBe(200);
  const pkg = ((await saved.json()) as GroupPackage[]).find((p) => p.code === code)!;
  const today = ((await (await page.request.get('/api/group-bookings')).json()) as { date: string }).date;
  const booking = await page.request.post('/api/group-bookings', {
    data: { clientKey: randomUUID(), businessDate: today, teamName: `一起走${code}`, leaderName: '负责人', expectedCount: 3, packageId: pkg.id, payMode: 'partial_self' },
  });
  expect(booking.status(), await booking.text()).toBe(200);
  const tags = await freeTags(page);
  expect(tags).toHaveLength(3);
  const [masterTag, aTag, bTag] = tags as [string, string, string];
  const checkin = await page.request.post('/api/frontdesk/checkins', {
    data: { clientKey: randomUUID(), guests: tags.map((tagCode) => ({ tagCode, zone: 'male' })), groupBookingId: ((await booking.json()) as { id: number }).id },
  });
  expect(checkin.status(), await checkin.text()).toBe(201);
  const visits = ((await checkin.json()) as { visits: { id: number; tagCode: string }[] }).visits;
  const idOf = (t: string) => visits.find((v) => v.tagCode === t)!.id;
  for (const t of [aTag, bTag]) {
    const charge = await page.request.post(`/api/frontdesk/visits/${idOf(t)}/charges`, { data: { clientKey: randomUUID(), lines: [{ itemId: item.id, quantity: 1 }], expectedTotal: item.price } });
    expect(charge.status(), await charge.text()).toBe(200);
  }

  await page.goto('/crm/cashier');
  await expect(page.getByTestId('cashier-desk')).toBeVisible();
  await page.keyboard.type(aTag, { delay: 60 });
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('bill-tag')).toHaveText(aTag);
  await page.getByTestId(`team-check-${bTag}`).check();
  await expect(page.getByTestId(`team-check-${masterTag}`)).not.toBeChecked();

  // CX82：结账区大字是这次收的，下面写两张本人应付合计与转给主手牌；小票每张一行
  const plan = await leavePlan(page, [idOf(aTag), idOf(bTag)]);
  expect(plan.splits.map((s) => s.tagCode)).toEqual([aTag, bTag]);
  expect(plan.needPrepay).toBeGreaterThanOrEqual(2 * item.price);
  const split = page.getByTestId('checkout-leave-split');
  await expect(split).toContainText(`本人应付 ${formatYuan(plan.selfAmount)}`);
  await expect(split).toContainText(`转给主手牌 ${masterTag} ${formatYuan(plan.masterAmount)}`);
  await expect(page.getByTestId('checkout-due')).toContainText(formatYuan(plan.needPrepay));
  for (const t of [aTag, bTag]) await expect(page.getByTestId(`receipt-leave-${t}`)).toBeVisible();
  // CX89：大按钮和普通买单一样写「结账」（收多少看大字）
  await expect(page.getByTestId('checkout-start')).toContainText('结账');
  await expect(page.getByTestId('checkout-start')).not.toContainText('先走');

  // CX89：F12 直接进收款（不问），只收两张本人应付的合计；会员卡、挂账这一版灰着（港元 CX100 起能收）；人民币现金收齐、核对一下再结清
  await page.keyboard.press('F12');
  await expect(page.getByTestId('pay-dock')).toBeVisible();
  await expect(page.getByTestId('ask-panel')).toHaveCount(0);
  await expect(page.getByTestId('checkout-due')).toHaveText(formatYuan(plan.needPrepay));
  await expect(page.getByTestId('pay-leave-note')).toContainText(`只收 ${aTag}、${bTag} 自己付的`);
  await expect(page.getByTestId('pay-leave-note')).toContainText(`转给主手牌 ${masterTag}`);
  for (const m of ['wallet', 'account']) {
    const off = page.locator(`[data-testid="pay-methods"] [data-pay="${m}"]`);
    await expect(off).toBeDisabled();
    await expect(off).toHaveAttribute('title', /会员卡、挂账下一版加上/);
  }
  await expect(page.locator('[data-testid="pay-methods"] [data-pay="hkd"]')).toBeEnabled();
  await page.locator('[data-testid="pay-methods"] [data-pay="cash"]').click();
  await page.getByTestId('cashier-search').focus();
  await page.keyboard.press('Enter');
  const summary = page.getByTestId('settle-summary');
  await expect(summary).toContainText('自己付的');
  await expect(summary).toContainText(formatYuan(plan.needPrepay));
  await expect(summary).toHaveAttribute('data-ripe', 'true');
  // 结清按钮写的也是这次收的，不是整张单的应收
  await expect(page.getByTestId('pay-go')).toContainText(`结清 ${formatYuan(plan.needPrepay)}`);
  await page.keyboard.press('Enter');
  const done = page.getByTestId('pay-done');
  await expect(done).toHaveAttribute('data-route', 'leave');
  await expect(done).toContainText(formatYuan(plan.needPrepay));
  await expect(done).toContainText(`手牌 ${aTag}、${bTag} 已收回，可以发给下一位客人`);
  await expect(done).toContainText(`转给主手牌 ${masterTag}`);
  for (const t of [aTag, bTag]) {
    const s = (await (await page.request.get(`/api/frontdesk/visits/${idOf(t)}/team-split`)).json()) as { split: { leftAt: string | null } };
    expect(s.split.leftAt, t).not.toBeNull();
  }

  // 回车下一位（同普通买单收完）
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('pay-done')).toHaveCount(0);

  // CX79：打开主手牌——已离场的两张自动算进这次结账，点它们不能取消
  await page.keyboard.type(masterTag, { delay: 60 });
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('bill-tag')).toHaveText(masterTag);
  await expect(page.locator('[data-testid^="mate-left-"]').filter({ hasText: '这次一起结' })).toHaveCount(2);
  await expect(page.locator('[data-testid^="mate-released-"]').filter({ hasText: '牌已收回' })).toHaveCount(2);
  await expect(page.getByTestId('checkout-leave-split')).toHaveCount(0);
  await expect(page.getByTestId('checkout-start')).toHaveAttribute('data-route', 'pay');
  // 收尾：主手牌带上离场的两张一起结（照核对收现金），不留在店的牌给别的用例
  const ids = visits.map((v) => v.id);
  const p = (await (await page.request.get(`/api/frontdesk/checkout-preview?ids=${ids.join(',')}`)).json()) as CheckoutPreview;
  const due = p.totalAmount - (p.lineDiscountAmount ?? 0);
  const fee = p.serviceFee ? checkoutServiceFee(p.serviceFee, [{ method: 'cash', amount: due }]).amount : 0;
  const settled = await page.request.post('/api/frontdesk/checkouts', {
    data: { clientKey: randomUUID(), visitIds: ids, expectedTotal: p.totalAmount + fee, expectedLineDiscount: p.lineDiscountAmount, payments: [{ method: 'cash', amount: due + fee }] },
  });
  expect(settled.status(), await settled.text()).toBe(200);
  const off = await page.request.put(`/api/group-packages/${pkg.id}`, {
    data: { code, name: pkg.name, defaultPayMode: pkg.defaultPayMode, lines: [{ kind: 'ticket', refId: ticket.id, qty: 1 }], note: pkg.note, active: false },
  });
  expect(off.status()).toBe(200);
});

// Codex 审查 #490：全部挂主的团员自己一分不付——按 F12 进收款区写 ¥0，回车两下就结（不用登记一笔 ¥0 的现金），写「不用收钱」、牌收回
test('全部挂主的团员：只勾他按 F12，应收 ¥0，回车直接结、牌收回', async ({ page }, info) => {
  test.skip(info.project.name !== '门店电脑', '会改数据：只在门店电脑尺寸跑一次');
  await page.setViewportSize({ width: 1280, height: 720 });
  await login(page);
  await ensureShift(page);
  const opts = (await (await page.request.get('/api/group-packages/options')).json()) as GroupPackageOptions;
  const ticket = opts.ticketTypes[0]!;
  const item = opts.items.find((i) => (i.prices ?? []).length === 1 && i.price >= 3000)!;
  const code = `Z${randomUUID().slice(0, 6)}`;
  const saved = await page.request.post('/api/group-packages', {
    data: { code, name: '全部挂主', defaultPayMode: 'all_master', lines: [{ kind: 'ticket', refId: ticket.id, qty: 1 }] },
  });
  expect(saved.status(), await saved.text()).toBe(200);
  const pkg = ((await saved.json()) as GroupPackage[]).find((p) => p.code === code)!;
  const today = ((await (await page.request.get('/api/group-bookings')).json()) as { date: string }).date;
  const booking = await page.request.post('/api/group-bookings', {
    data: { clientKey: randomUUID(), businessDate: today, teamName: `挂主${code}`, leaderName: '负责人', expectedCount: 3, packageId: pkg.id, payMode: 'all_master' },
  });
  expect(booking.status(), await booking.text()).toBe(200);
  const tags = await freeTags(page);
  expect(tags).toHaveLength(3);
  const [, aTag] = tags as [string, string, string];
  const checkin = await page.request.post('/api/frontdesk/checkins', {
    data: { clientKey: randomUUID(), guests: tags.map((tagCode) => ({ tagCode, zone: 'male' })), groupBookingId: ((await booking.json()) as { id: number }).id },
  });
  expect(checkin.status(), await checkin.text()).toBe(201);
  const visits = ((await checkin.json()) as { visits: { id: number; tagCode: string }[] }).visits;
  const idOf = (t: string) => visits.find((v) => v.tagCode === t)!.id;
  const charge = await page.request.post(`/api/frontdesk/visits/${idOf(aTag)}/charges`, { data: { clientKey: randomUUID(), lines: [{ itemId: item.id, quantity: 1 }], expectedTotal: item.price } });
  expect(charge.status(), await charge.text()).toBe(200);
  const plan = await leavePlan(page, [idOf(aTag)]);
  expect(plan.needPrepay).toBe(0);

  await page.goto('/crm/cashier');
  await expect(page.getByTestId('cashier-desk')).toBeVisible();
  await page.keyboard.type(aTag, { delay: 60 });
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('bill-tag')).toHaveText(aTag);
  await expect(page.getByTestId('checkout-leave-split')).toBeVisible();
  await page.keyboard.press('F12');
  await expect(page.getByTestId('pay-dock')).toBeVisible();
  await expect(page.getByTestId('checkout-due')).toHaveText(formatYuan(0));
  await expect(page.getByTestId('pay-go')).toContainText('确认结账');
  await page.getByTestId('cashier-search').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settle-summary')).toHaveAttribute('data-ripe', 'true');
  await page.keyboard.press('Enter');
  const done = page.getByTestId('pay-done');
  await expect(done).toHaveAttribute('data-route', 'leave');
  await expect(done).toContainText('不用收钱');
  await expect(done).toContainText(`手牌 ${aTag} 已收回，可以发给下一位客人`);
  await page.keyboard.press('Enter');
  await expect(done).toHaveCount(0);

  // 收尾：整团结掉（已走的那张一起），不留在店的牌给别的用例
  const ids = visits.map((v) => v.id);
  const p = (await (await page.request.get(`/api/frontdesk/checkout-preview?ids=${ids.join(',')}`)).json()) as CheckoutPreview;
  const due = p.totalAmount - (p.lineDiscountAmount ?? 0);
  const fee = p.serviceFee ? checkoutServiceFee(p.serviceFee, [{ method: 'cash', amount: due }]).amount : 0;
  const settled = await page.request.post('/api/frontdesk/checkouts', {
    data: { clientKey: randomUUID(), visitIds: ids, expectedTotal: p.totalAmount + fee, expectedLineDiscount: p.lineDiscountAmount, payments: [{ method: 'cash', amount: due + fee }] },
  });
  expect(settled.status(), await settled.text()).toBe(200);
  const off = await page.request.put(`/api/group-packages/${pkg.id}`, {
    data: { code, name: pkg.name, defaultPayMode: pkg.defaultPayMode, lines: [{ kind: 'ticket', refId: ticket.id, qty: 1 }], note: pkg.note, active: false },
  });
  expect(off.status()).toBe(200);
});

// CX100（店主 2026-12-18「港元：汇率与找零照普通结账」）：团员结账收港元，再打开主手牌一起结
test('团员结账收港元：敲客人给的港元，找零写人民币，牌收回；主手牌一起结时自动抵、只收剩下的', async ({ page }, info) => {
  test.skip(info.project.name !== '门店电脑', '会收钱、改数据：只在门店电脑尺寸跑一次');
  await page.setViewportSize({ width: 1280, height: 720 });
  await login(page);
  await ensureShift(page);
  const before = ((await (await page.request.get('/api/frontdesk/rules')).json()) as { hkdRatePpm: number | null }).hkdRatePpm;
  const RATE = 920_000;
  expect((await page.request.put('/api/frontdesk/rules', { data: { hkdRatePpm: RATE } })).status()).toBe(200);
  try {
    const opts = (await (await page.request.get('/api/group-packages/options')).json()) as GroupPackageOptions;
    const ticket = opts.ticketTypes[0]!;
    const item = opts.items.find((i) => (i.prices ?? []).length === 1 && i.price >= 3000)!;
    const code = `H${randomUUID().slice(0, 6)}`;
    const saved = await page.request.post('/api/group-packages', { data: { code, name: '门票挂主', defaultPayMode: 'partial_self', lines: [{ kind: 'ticket', refId: ticket.id, qty: 1 }] } });
    expect(saved.status(), await saved.text()).toBe(200);
    const pkg = ((await saved.json()) as GroupPackage[]).find((p) => p.code === code)!;
    const today = ((await (await page.request.get('/api/group-bookings')).json()) as { date: string }).date;
    const booking = await page.request.post('/api/group-bookings', {
      data: { clientKey: randomUUID(), businessDate: today, teamName: `港元${code}`, leaderName: '负责人', expectedCount: 2, packageId: pkg.id, payMode: 'partial_self' },
    });
    expect(booking.status(), await booking.text()).toBe(200);
    const [masterTag, aTag] = (await freeTags(page)) as [string, string, string];
    const checkin = await page.request.post('/api/frontdesk/checkins', {
      data: { clientKey: randomUUID(), guests: [masterTag, aTag].map((tagCode) => ({ tagCode, zone: 'male' })), groupBookingId: ((await booking.json()) as { id: number }).id },
    });
    expect(checkin.status(), await checkin.text()).toBe(201);
    const visits = ((await checkin.json()) as { visits: { id: number; tagCode: string }[] }).visits;
    const idOf = (t: string) => visits.find((v) => v.tagCode === t)!.id;
    const charge = await page.request.post(`/api/frontdesk/visits/${idOf(aTag)}/charges`, { data: { clientKey: randomUUID(), lines: [{ itemId: item.id, quantity: 1 }], expectedTotal: item.price } });
    expect(charge.status(), await charge.text()).toBe(200);
    const plan = await leavePlan(page, [idOf(aTag)]);
    const due = plan.collect ?? plan.needPrepay;
    // 客人给整十的港元：折下来比应收多一点，找人民币
    const given = Math.ceil(hkdDue(due, RATE) / 1000) * 1000;
    const change = hkdWorth(given, RATE) - due;
    const drawer = async () => ((await (await page.request.get('/api/shifts/current')).json()) as { shift: { summary: { hkd?: { count: number } } } }).shift.summary.hkd?.count ?? 0;
    const hkdBefore = await drawer();

    await page.goto('/crm/cashier');
    await expect(page.getByTestId('cashier-desk')).toBeVisible();
    await page.keyboard.type(aTag, { delay: 60 });
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('bill-tag')).toHaveText(aTag);
    await expect(page.getByTestId('checkout-leave-split')).toBeVisible();
    await page.keyboard.press('F12');
    await expect(page.getByTestId('pay-dock')).toBeVisible();
    await expect(page.getByTestId('checkout-due')).toHaveText(formatYuan(due));
    await page.locator('[data-testid="pay-methods"] [data-pay="hkd"]').click();
    const box = page.getByTestId('cashier-search');
    await box.focus();
    await page.keyboard.type(String(given / 100));
    await page.keyboard.press('Enter');
    const summary = page.getByTestId('settle-summary');
    await expect(summary).toContainText('港元');
    await expect(summary).toContainText(formatYuan(change));
    await expect(summary).toHaveAttribute('data-ripe', 'true');
    await page.keyboard.press('Enter');
    const done = page.getByTestId('pay-done');
    await expect(done).toHaveAttribute('data-route', 'leave');
    await expect(done).toContainText(formatYuan(due));
    if (change > 0) await expect(done).toContainText(`找零 ${formatYuan(change)}`);
    await expect(done).toContainText(`手牌 ${aTag} 已收回，可以发给下一位客人`);
    expect((await drawer()) - hkdBefore).toBe(1);
    await page.keyboard.press('Enter');
    await expect(done).toHaveCount(0);

    // 主手牌最后一起结：团员付过的那笔自动带上，写「预付抵扣（现金）」；剩下的收人民币现金，结清
    await page.keyboard.type(masterTag, { delay: 60 });
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('bill-tag')).toHaveText(masterTag);
    await expect(page.locator('[data-testid^="mate-left-"]').filter({ hasText: '这次一起结' })).toHaveCount(1);
    await page.keyboard.press('F12');
    await expect(page.getByTestId('pay-got')).toContainText('预付抵扣（现金）');
    await expect(page.getByTestId('pay-got')).toContainText(formatYuan(due));
    await page.locator('[data-testid="pay-methods"] [data-pay="cash"]').click();
    await box.focus();
    await page.keyboard.press('Enter');
    await expect(summary).toContainText('预付抵扣（现金）');
    await expect(summary).toHaveAttribute('data-ripe', 'true');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('pay-done-tag').or(page.getByTestId('pay-done-amount')).first()).toBeVisible();
    expect((await drawer()) - hkdBefore).toBe(1);
    const off = await page.request.put(`/api/group-packages/${pkg.id}`, {
      data: { code, name: pkg.name, defaultPayMode: pkg.defaultPayMode, lines: [{ kind: 'ticket', refId: ticket.id, qty: 1 }], note: pkg.note, active: false },
    });
    expect(off.status()).toBe(200);
  } finally {
    // 汇率改回原来的，不影响别的用例
    expect((await page.request.put('/api/frontdesk/rules', { data: { hkdRatePpm: before } })).status()).toBe(200);
  }
});
