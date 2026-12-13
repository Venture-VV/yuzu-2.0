// 记录查询的入口（店主 2026-12-13，docs/CRM_ROOM_FLOW.md 第 48 节）浏览器验收。只看不改，可重复跑，门店电脑与平板都跑：
//   ① 房态页页头常驻「记录查询」：点开是盖在房态页上的窗口（全店查：四种记录、营业日起止、房号、手牌、操作人、导出），地址不变；
//      窗口里敲的字进窗口的框、不进房态页底部的输入框；Esc 关掉还在房态页；
//   ② 没选中房间时输 cx：同一个全店查询的窗口（以前是跳到 /crm/room-records）；
//   ③ 选中一间房点「房态记录」：不跳页，窗口只看这一间——标题旁「只看 <房间>」，请求带 kind=all 与这间的空间编号；
//      页签 全部 / 排房 / 下单 / 提醒 / 清扫，今天 / 近 7 天 / 近 31 天；「查全部房间的记录」换到全店查询；关掉以后选中的还是那间房；
//      选中房间时输 cx 也是只看这一间；
//   ④ /crm/room-records 这一页的地址照旧能打开（标题改叫「记录查询」）。
// 依赖演示数据（seed-demo、seed-frontdesk-demo：店主 linlan，密码 yuzu2026；仅独立演示库）。
import { expect, test, type Page } from '@playwright/test';
import type { RoomCenterBoard } from '../src/shared/room-center';
import { expectFits } from './fits';
import { passPortal } from './portal';

const PASSWORD = 'yuzu2026';
const DESK_URL = '/crm/room-center';
/** 人手敲字的间隔（毫秒）：比读卡器慢，房态页不当成刷卡 */
const HAND_DELAY = 90;

async function login(page: Page, username: string) {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });
}

/** 在房态页底部的输入框里敲命令 */
async function command(page: Page, text: string) {
  await page.getByTestId('room-input').focus();
  await page.keyboard.type(text, { delay: HAND_DELAY });
  await page.keyboard.press('Enter');
}

const stillOnDesk = (page: Page) => expect(page).toHaveURL(new RegExp(`${DESK_URL}(\\?|$)`));

async function closed(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.locator('[role="dialog"]')).toHaveCount(0);
  await expect(page.getByTestId('room-desk')).toBeVisible();
  await stillOnDesk(page);
}

test.describe('前端线 · 房态 · 记录查询的入口（店主 2026-12-13）', () => {
  test('页头「记录查询」开全店查询的窗口；选中房间点「房态记录」只看这一间；都不跳页，Esc 关掉还在房态页', async ({ page }) => {
    await login(page, 'linlan');
    await page.goto(DESK_URL);
    await expect(page.getByTestId('room-desk')).toBeVisible();
    const dialog = page.getByRole('dialog');
    const title = dialog.getByTestId('rr-dialog-title');

    // ① 页头的入口：不用先选房间
    await page.getByTestId('room-records-open').click();
    await expect(title).toHaveText('记录查询');
    await expect(dialog.getByTestId('room-records')).toBeVisible();
    for (const id of ['rr-from', 'rr-to', 'rr-room', 'rr-tag', 'rr-operator', 'rr-search', 'rr-export']) await expect(dialog.getByTestId(id), id).toBeVisible();
    await expect(dialog.locator('[data-testid^="rr-table"]')).toBeVisible();
    await expect(dialog.getByTestId('rr-only-room')).toHaveCount(0);
    await stillOnDesk(page);
    // 窗口开着时敲的字进窗口的框，不进房态页底部的输入框
    await dialog.getByTestId('rr-room').click();
    await page.keyboard.type('zzq', { delay: HAND_DELAY });
    await expect(dialog.getByTestId('rr-room')).toHaveValue('zzq');
    await expect(page.getByTestId('room-input')).toHaveValue('');
    await page.keyboard.press('Enter');
    await expect(dialog.getByTestId('rr-table-empty')).toBeVisible();
    await expectFits(page);
    await closed(page);

    // ② 没选中房间输 cx：全店查询的窗口
    await expect(page.getByTestId('room-idle')).toBeVisible();
    await command(page, 'cx');
    await expect(title).toHaveText('记录查询');
    await expect(dialog.getByTestId('room-records')).toBeVisible();
    await closed(page);

    // ③ 选中一间挂了空间台账的技师房 / 床位，点「房态记录」
    const board = (await (await page.request.get('/api/room-center')).json()) as RoomCenterBoard;
    let room: RoomCenterBoard['rooms'][number] | undefined;
    for (const r of board.rooms) {
      if (r.spaceId === null || r.hotel) continue;
      if (await page.getByTestId(`room-${r.code}`).count()) {
        room = r;
        break;
      }
    }
    expect(room, '演示库里要有一间挂了空间台账的技师房或床位').toBeTruthy();
    const { code, spaceId } = room!;
    const ofThisRoom = (url: string) => url.includes('/api/room-center/records/list') && url.includes('kind=all') && new URL(url).searchParams.get('space') === String(spaceId);
    await page.getByTestId(`room-${code}`).click();
    await expect(page.getByTestId('room-detail').locator('h2')).toContainText(code);
    const asked = page.waitForRequest((q) => ofThisRoom(q.url()));
    await page
      .getByTestId('room-acts')
      .getByRole('button', { name: /房态记录/ })
      .click();
    await asked;
    await expect(title).toContainText('房态记录');
    await expect(dialog.getByTestId('rr-only-room')).toContainText(`只看 ${code}`);
    await expect(dialog.getByTestId('room-records-one')).toBeVisible();
    await expect(dialog.getByTestId('room-records')).toHaveCount(0);
    for (const k of ['all', 'arrange', 'order', 'remind', 'clean']) await expect(dialog.getByTestId(`rr-kind-${k}`), k).toBeVisible();
    await expect(dialog.getByTestId('rr-days-1')).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.locator('[data-testid^="rr-table"]')).toBeVisible();
    // 近 7 天：再按这一间查一次
    const week = page.waitForRequest((q) => ofThisRoom(q.url()));
    await dialog.getByTestId('rr-days-7').click();
    await week;
    await expect(dialog.getByTestId('rr-days-7')).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByTestId('rr-days-1')).toHaveAttribute('aria-pressed', 'false');
    await expect(dialog.getByTestId('rr-days-31')).toBeVisible();
    await stillOnDesk(page);
    await expectFits(page);
    // 「查全部房间的记录」：换到全店查询
    await dialog.getByTestId('rr-all-rooms').click();
    await expect(title).toHaveText('记录查询');
    await expect(dialog.getByTestId('room-records')).toBeVisible();
    await expect(dialog.getByTestId('rr-only-room')).toHaveCount(0);
    await closed(page);
    // 关掉以后选中的还是那间房；输 cx 也是只看这一间，点「只看 …」换到全店
    await expect(page.getByTestId('room-detail').locator('h2')).toContainText(code);
    await command(page, 'cx');
    await expect(dialog.getByTestId('rr-only-room')).toContainText(`只看 ${code}`);
    await dialog.getByTestId('rr-only-room').click();
    await expect(title).toHaveText('记录查询');
    await closed(page);

    // ④ 原来的地址照旧能打开
    await page.goto('/crm/room-records');
    await expect(page.getByRole('heading', { name: '记录查询' })).toBeVisible();
    await expect(page.getByTestId('room-records')).toBeVisible();
    await expectFits(page);
  });
});
