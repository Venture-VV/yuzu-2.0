// iPad 不自动弹键盘（店主 2026-12-15「在 iPad 上其实不需要点击时就自动弹出输入键盘，只需要自己点击输入栏再出现这个键盘，
// 不需要每填写完下一个就显示这个键盘」；lib/keysMode.ts 的 autoFocusField、autoFocusOn，docs/DEVICES.md）：
//   ① iPad（本机存储 yuzu.keys = off，同 iPad 自动认出来的样子）：康美养生打开以后光标不在底部输入框；项目安排点开「选项目」「选房间」，
//      搜索框不自动聚焦（等过了窗口聚焦的那一下也不在）；人点搜索框才进；关掉窗口光标不回到输入框；
//      窗口里写着 data-autofocus 的输入框（餐饮后台「新建房型」）也不放进去；
//   ② 电脑（yuzu.keys = on）照旧：康美养生打开光标就在底部输入框，点开「选项目」、新建房型，搜索框、名称框自动聚焦（接着敲、扫码枪直接进框）。
// 拦的是：iPad 上一打开页面、每点开一个窗口就弹出软键盘盖住半个屏幕；改了以后电脑上反而要先点一下输入框才能敲。
// 店主 2026-12-16（docs/CRM_ROOM_FLOW.md 第 58 节）：项目安排的排法也分两种——iPad 一张卡一位、卡里左右两列（#601 的预览）；
// 电脑照旧一列一位（272 宽）、横着排，键盘说明照旧写着。拦的是 iPad 的排法又跑到电脑上。
// 依赖演示数据（seed-demo、seed-frontdesk-demo：店主 linlan，密码 yuzu2026；技师功能开着）。只看不写。
import { expect, test, type Page } from '@playwright/test';
import { passPortal } from './portal';

const PASSWORD = 'yuzu2026';

async function login(page: Page, keys: 'on' | 'off') {
  await page.addInitScript((v) => window.localStorage.setItem('yuzu.keys', v), keys);
  await page.goto('/login');
  await page.fill('#username', 'linlan');
  await page.fill('#password', PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });
}

/** 光标在不在能敲字的框里（iPad 上在就弹软键盘） */
const typing = (page: Page) =>
  page.evaluate(() => {
    const a = document.activeElement;
    return (a instanceof HTMLInputElement && !['button', 'checkbox', 'radio'].includes(a.type)) || a instanceof HTMLTextAreaElement;
  });

/**
 * 窗口、页面都是打开以后在 effect 里排一个 30 毫秒的计时器才放光标：等过这一下再看（不然还没到放的时候，「不在」看不出什么）。
 * 不用固定等待（R27，机器慢了等不够就会把真放了光标的漏过去）：在页面里先等两帧（effect 都跑过、放光标的计时器都排上了），
 * 再排一个 60 毫秒的——计时器照到期先后跑，它一定排在放光标那一下之后，与机器快慢无关
 */
const settle = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60)))));

test.describe('iPad 不自动弹键盘（店主 2026-12-15）', () => {
  test('iPad：康美养生、项目安排的选项目、选房间都不自动放光标；点了搜索框才进；关窗不回输入框', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== '门店电脑', '只看光标在哪，与尺寸无关，跑一次');
    await login(page, 'off');

    await page.goto('/crm/room-center');
    await expect(page.getByTestId('room-desk')).toBeVisible();
    await settle(page);
    expect(await typing(page), '康美养生打开以后光标不在底部输入框').toBe(false);

    await page.goto('/crm/room-arrange');
    await expect(page.getByTestId('arrange-columns')).toBeVisible();
    await settle(page);
    expect(await typing(page), '项目安排打开以后光标不在手牌框').toBe(false);
    // iPad 的排法：一张卡一位，卡够宽、里面左右两列（技师与手牌同一行），键盘说明不写
    await expect(page.getByTestId('room-arrange')).toHaveAttribute('data-layout', 'cards');
    const card = (await page.getByTestId('arrange-col-1').boundingBox())!;
    expect(card.width, 'iPad 的卡够宽，里面分左右两列').toBeGreaterThan(440);
    const [tagBox, techBox] = [(await page.getByTestId('arrange-tag-1').boundingBox())!, (await page.getByTestId('arrange-tech-1').boundingBox())!];
    expect(Math.abs(tagBox.y - techBox.y), '手牌、技师在卡里左右两列的同一行').toBeLessThan(4);
    await expect(page.getByTestId('arrange-hints')).toHaveCount(0);

    await page.getByTestId('arrange-item-1').click();
    const itemSearch = page.getByTestId('arrange-item-search');
    await expect(itemSearch).toBeVisible();
    await settle(page);
    await expect(itemSearch).not.toBeFocused();
    expect(await typing(page)).toBe(false);
    // 人点搜索框：这时才进（iPad 这时才弹键盘）
    await itemSearch.click();
    await expect(itemSearch).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(itemSearch).toBeHidden();
    await settle(page);
    expect(await typing(page), '关掉窗口光标不回到输入框').toBe(false);

    await page.getByTestId('arrange-room-1').click();
    const roomSearch = page.getByTestId('arrange-room-search');
    await expect(roomSearch).toBeVisible();
    await settle(page);
    await expect(roomSearch).not.toBeFocused();
    expect(await typing(page)).toBe(false);

    // 窗口里写着 data-autofocus 的输入框（components/Overlay.tsx，各处的新建、改名窗口都这么写）：iPad 上不放进去，只把焦点放在窗口上；只开不存
    await page.keyboard.press('Escape');
    await page.goto('/admin/dining/tables');
    await page.getByTestId('room-type-new').click();
    const typeName = page.getByTestId('room-type-name');
    await expect(typeName).toBeVisible();
    await settle(page);
    await expect(typeName).not.toBeFocused();
    expect(await typing(page), '新建房型的窗口打开以后光标不在名称框').toBe(false);
  });

  test('电脑照旧：康美养生打开光标在底部输入框，选项目的搜索框自动聚焦', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== '门店电脑', '只看光标在哪，与尺寸无关，跑一次');
    await login(page, 'on');

    await page.goto('/crm/room-center');
    await expect(page.getByTestId('room-desk')).toBeVisible();
    await expect.poll(() => typing(page)).toBe(true);

    await page.goto('/crm/room-arrange');
    await expect(page.getByTestId('arrange-columns')).toBeVisible();
    // 电脑照旧（店主 2026-12-16）：一列一位、272 宽、横着排，列里手牌在技师上面；键盘说明写着
    await expect(page.getByTestId('room-arrange')).toHaveAttribute('data-layout', 'columns');
    const [one, two] = [(await page.getByTestId('arrange-col-1').boundingBox())!, (await page.getByTestId('arrange-col-2').boundingBox())!];
    expect(Math.round(one.width)).toBe(272);
    expect(two.x, '第 2 位排在第 1 位右边').toBeGreaterThan(one.x + one.width);
    expect(Math.abs(two.y - one.y)).toBeLessThan(2);
    const [tagBox, techBox] = [(await page.getByTestId('arrange-tag-1').boundingBox())!, (await page.getByTestId('arrange-tech-1').boundingBox())!];
    expect(techBox.y, '一列里手牌在上、技师在下').toBeGreaterThan(tagBox.y + tagBox.height);
    await expect(page.getByTestId('arrange-hints')).toBeVisible();
    // 底栏照 #601（店主 12-16「下面这里不用改我的啊」）：钉在窗口最下面；本批开单员与一次性出单同一行、一样高，不再是带标题的竖排框
    const viewport = page.viewportSize()!;
    const bar = (await page.getByTestId('arrange-bar').boundingBox())!;
    expect(Math.round(bar.y + bar.height), '底栏钉在窗口最下面').toBe(viewport.height);
    await expect(page.getByTestId('arrange-bar-submit')).toContainText('本批开单员');
    const [sellerBox, submitBox] = [(await page.getByTestId('arrange-seller').boundingBox())!, (await page.getByTestId('arrange-submit').boundingBox())!];
    expect(Math.abs(sellerBox.y + sellerBox.height / 2 - (submitBox.y + submitBox.height / 2)), '开单员框与出单按钮同一行').toBeLessThan(2);
    expect(Math.abs(sellerBox.height - submitBox.height), '开单员框与出单按钮一样高').toBeLessThan(2);
    await page.getByTestId('arrange-item-1').click();
    await expect(page.getByTestId('arrange-item-search')).toBeFocused();

    await page.keyboard.press('Escape');
    await page.goto('/admin/dining/tables');
    await page.getByTestId('room-type-new').click();
    await expect(page.getByTestId('room-type-name')).toBeFocused();
  });
});
