// 查房员（店主 2026-12-14，docs/CRM_ROOM_FLOW.md 第 49 节）浏览器验收，可重复跑；改数据，只在门店电脑跑：
//   页头「查房员」打开窗口，列本店康美部的员工与今天查了几间，勾上保存就是今天的查房员；
//   待清的房间输 qs 只在查房员里选、选项写着今天查完几间；派了以后卡片写「某某 查房中」，上面一条写今天的查房员。
//   不靠别的用例留下的数据：康美部的账号（E2E 查房员）没有就建，专用的技师房 Q389 没有就导入；跑完清洁完成、把这位从今天的名单里撤掉。
// 依赖演示数据（seed-demo、seed-frontdesk-demo：店主 linlan，密码 yuzu2026；仅独立演示库）。
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { RoomCenterBoard } from '../src/shared/room-center';
import type { InspectorBoard } from '../src/shared/room-center-1211';
import type { SpaceLedger } from '../src/shared/spaces';
import { expectFits } from './fits';
import { passPortal } from './portal';

const PASSWORD = 'yuzu2026';
const DESK_URL = '/crm/room-center';
/** 这条用例专用的技师房（三层；别的用例用 Q371–Q373、Q381–Q384、Q387、Q396） */
const ROOM = 'Q389';
const KM = 'e2e-inspector';
const KM_NAME = 'E2E 查房员';
const HAND_DELAY = 90;

async function login(page: Page, username: string) {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });
}

async function command(page: Page, text: string) {
  await page.getByTestId('room-input').focus();
  await page.keyboard.type(text, { delay: HAND_DELAY });
  await page.keyboard.press('Enter');
}

async function json<T>(page: Page, method: 'get' | 'post', url: string, data?: unknown): Promise<T> {
  const res = method === 'get' ? await page.request.get(url) : await page.request.post(url, { data });
  expect(res.ok(), `${method} ${url} → ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** 专用的技师房：空间台账里没有就导入，返回空间编号 */
async function ensureRoom(page: Page): Promise<number> {
  let spaces = (await json<SpaceLedger>(page, 'get', '/api/admin/spaces')).spaces;
  if (!spaces.some((s) => s.code === ROOM)) {
    const csv = ['楼层,区域字母,编码,业态,容量(人),建议显示名,面积,编码图原始标注,备注', `L3,Q,${ROOM},SPA,2,E2E 查房员,,E2E 查房员,E2E`].join('\r\n');
    await json(page, 'post', '/api/admin/spaces/imports', { kind: 'spaces', fileName: 'e2e-room-inspectors.csv', csv, encoding: 'UTF-8', clientKey: randomUUID() });
    spaces = (await json<SpaceLedger>(page, 'get', '/api/admin/spaces')).spaces;
  }
  return spaces.find((s) => s.code === ROOM)!.id;
}

/** 康美部的账号：没有就建（不用登录，只当查房员） */
async function ensureKangmei(page: Page): Promise<number> {
  const find = async () => (await json<{ id: number; username: string }[]>(page, 'get', `/api/staff?q=${KM}`)).find((s) => s.username === KM);
  if (!(await find())) await json(page, 'post', '/api/staff', { username: KM, displayName: KM_NAME, position: 'kangmei.staff' });
  return (await find())!.id;
}

const card = async (page: Page, spaceId: number) => (await json<RoomCenterBoard>(page, 'get', '/api/room-center')).rooms.find((r) => r.spaceId === spaceId && r.kind !== 'hotel')!;
const roomAct = async (page: Page, spaceId: number, action: string) =>
  json(page, 'post', `/api/room-center/rooms/${spaceId}/${action}`, { clientKey: randomUUID(), expectedVersion: (await card(page, spaceId)).version });

/** 这间弄成待清、没人在查（上一次跑剩下的先清洁完成） */
async function freshDirty(page: Page, spaceId: number) {
  if ((await card(page, spaceId)).status === 'dirty') await roomAct(page, spaceId, 'cleaned');
  expect((await card(page, spaceId)).status, `${ROOM} 要是空闲的才能转待清`).toBe('free');
  await roomAct(page, spaceId, 'dirty');
}

/** 今天的查房员里去掉 / 加上这一位 */
async function setMine(page: Page, staffId: number, on: boolean) {
  const b = await json<InspectorBoard>(page, 'get', '/api/room-center/inspectors');
  const seen = b.staff.filter((s) => s.inspector).map((s) => s.id);
  const staffIds = seen.filter((id) => id !== staffId).concat(on ? [staffId] : []);
  await json(page, 'post', '/api/room-center/inspectors', { clientKey: randomUUID(), staffIds, seen });
}

test.describe('前端线 · 房态 · 查房员（店主 2026-12-14）', () => {
  test('页头「查房」（写着待派几间）弹窗里设今天的查房员；qs 只在查房员里选、写着今天查了几间；派了卡片写「查房中」', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== '门店电脑', '要建账号、导入专用房间、改房态，只在门店电脑尺寸跑一次');
    await login(page, 'linlan');
    const spaceId = await ensureRoom(page);
    const staffId = await ensureKangmei(page);
    await setMine(page, staffId, false);
    await freshDirty(page, spaceId);
    try {
      await page.goto(DESK_URL);
      await expect(page.getByTestId('room-desk')).toBeVisible();

      // 本机存储谁都能改（R15）：别人的、格式不对的「结果待确认」记录不认，不变「再试一次」
      await page.evaluate(([k, id]) => localStorage.setItem(k, JSON.stringify({ clientKey: crypto.randomUUID(), staffId: 999999, storeId: 1, date: '2026-12-14', staffIds: [id], seen: [] })), [
        'yuzu.roomInspectors.pending.v1',
        staffId,
      ] as const);

      // 店主 2026-12-14：还没派的待清房不在页面上常驻一行，页头「查房」上写待派几间，点开弹窗看
      await expect(page.getByTestId('room-clean-bar')).toHaveCount(0);
      await expect(page.getByTestId('room-inspectors-head')).toContainText('待派');

      // 页头「查房」：最上面是还没派的待清房（有这间）与一键分配，下面列本店康美部的员工，勾上保存
      await page.getByTestId('room-inspectors-head').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByTestId('inspectors-dialog')).toBeVisible();
      await expect(dialog.getByTestId('insp-waiting')).toContainText(ROOM);
      const row = dialog.getByTestId(`insp-row-${staffId}`);
      await expect(row).toContainText(KM_NAME);
      await expect(row).toContainText('今天查完');
      await expect(dialog.getByTestId(`insp-check-${staffId}`)).not.toBeChecked();
      await expect(dialog.getByTestId(`insp-check-${staffId}`)).toBeEnabled();
      await dialog.getByTestId(`insp-check-${staffId}`).check();
      await expect(dialog.getByTestId('insp-save')).toContainText('保存');
      // 勾了还没保存：一键分配先不让点（按库里存着的名单分）
      await expect(dialog.getByTestId('room-clean-auto')).toBeDisabled();
      await expect(dialog.getByTestId('insp-waiting')).toContainText('先保存查房员');
      await expectFits(page);
      // 回应丢了（服务端已经设好、页面没收到）：窗口不关，勾选锁住、按钮变「再试一次」；刷新页面回来照样在（R14，存在本机）
      let lost = 0;
      await page.route('**/api/room-center/inspectors', async (route) => {
        if (route.request().method() !== 'POST' || lost) return route.fallback();
        lost += 1;
        await route.fetch();
        await route.abort('connectionreset');
      });
      await dialog.getByTestId('insp-save').click();
      await expect(dialog.getByTestId('insp-save')).toContainText('再试一次');
      await expect(dialog.getByTestId(`insp-check-${staffId}`)).toBeDisabled();
      await page.reload();
      await expect(page.getByTestId('room-desk')).toBeVisible();
      await page.getByTestId('room-inspectors-head').click();
      await expect(dialog.getByTestId('insp-save')).toContainText('再试一次');
      await expect(dialog.getByTestId(`insp-check-${staffId}`)).toBeChecked();
      await expect(dialog.getByTestId(`insp-check-${staffId}`)).toBeDisabled();
      // 再试一次：同一个编号原样重提，服务端只返回、不再设
      const replay = page.waitForResponse((r) => r.url().endsWith('/api/room-center/inspectors') && r.request().method() === 'POST');
      await dialog.getByTestId('insp-save').click();
      expect(await (await replay).json()).toMatchObject({ replayed: true });
      await expect(page.locator('[role="dialog"]')).toHaveCount(0);
      expect(lost).toBe(1);

      // 再打开「查房」：这位是今天的查房员、写着今天几间，这间还在待派里，一键分配能点了（这里不点，不动演示库里别的待清房）
      await page.getByTestId('room-inspectors-head').click();
      await expect(dialog.getByTestId(`insp-row-${staffId}`)).toContainText('今天的查房员');
      await expect(dialog.getByTestId('insp-waiting')).toContainText(ROOM);
      await expect(dialog.getByTestId('room-clean-auto')).toBeEnabled();
      await page.keyboard.press('Escape');
      await expect(page.locator('[role="dialog"]')).toHaveCount(0);

      // 选中这间输 qs：只在查房员里选，选项写今天查了几间
      await page.getByTestId(`room-${ROOM}`).click();
      await expect(page.getByTestId('room-detail').locator('h2')).toContainText(ROOM);
      await command(page, 'qs');
      const ask = page.getByTestId('ask-panel');
      await expect(ask).toContainText('指派查房');
      const pick = ask.getByRole('button').filter({ hasText: KM_NAME });
      await expect(pick).toContainText('今天查完');
      await pick.click();
      await expect(page.getByTestId(`room-${ROOM}`)).toContainText(`${KM_NAME} 查房中`);
      expect((await card(page, spaceId)).cleanTask).toMatchObject({ assigneeId: staffId, mode: 'manual' });
    } finally {
      // 收尾：清洁完成（记进这位今天查完的），从今天的查房员里撤掉
      if ((await card(page, spaceId)).status === 'dirty') await roomAct(page, spaceId, 'cleaned');
      await setMine(page, staffId, false);
    }
  });
});
