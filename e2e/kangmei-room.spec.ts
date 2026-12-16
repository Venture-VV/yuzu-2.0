// 店主 2026-12-15（docs/CRM_ROOM_FLOW.md 第 57 节，RF95–RF99）：康美部账号（店主在 iPad 上碰到「没有找到手牌」，原因是权限、不是设备）——
//   ① 侧栏只有康美养生、项目安排（餐饮、休闲娱乐不显示），餐饮的地址照旧进得去；
//   ② 店主 2026-12-16（第 58 节）：康美养生里就地开这一单，不跳项目安排——选中空房敲手牌，这一单就在右边打开、房间是这间（没有 VIP 队列）；
//      Esc 退掉；再点这间房的「开房」问手牌，项目 → #工号点钟 → 回车出单（照项目安排一位出），开单员记这个康美部账号；
//   ③ 有客人的房间点「点单」：到点单页，桌号默认这间房；点水吧的饮品下单，记成这间房的点单，回到康美养生，卡片的点单数加一；
//   ④ 店主 2026-12-16（第 60 节）：钟做完了，康美部在康美养生点「退房」——预览只写手牌与房费（没有账上多少），确认以后房间转待清；
//   ⑤ 同日（第 61 节）：康美部自己点「清洁完成」（先待查的再点「查房完成」），房间回到空闲。
// 店主（接口）准备专用的技师房（三层 Q398，SPA）、项目、技师、水吧饮品，发一张牌、派一个钟把客人放进这间房；新建一个康美部员工账号（每次一个新手机号）。
// 依赖演示数据（店主 linlan，密码 yuzu2026；仅独立演示库）。会写数据，只在门店电脑跑一次；走完撤掉钟、点单与来访，房间收拾成空闲。
import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import type { DiningAdmin } from '../src/shared/dining';
import type { BoardTag } from '../src/shared/frontdesk';
import type { RoomCenterBoard } from '../src/shared/room-center';
import type { SpaceLedger } from '../src/shared/spaces';
import { ensureDish } from './dish-fixture';
import { clickNav, navItem } from './nav';
import { afterPasswordChange, passPortal } from './portal';

const PASSWORD = 'yuzu2026';
const ROOM = 'Q398';
const ITEM = { name: 'E2E康美部开房足疗', category: 'E2E 康美部', price: 8800, durationMinutes: 60, technicianRequired: true };
const TECH = { techNo: 'R98', name: 'E2E 康美部技师' };
/** 名字里的「康美部柠檬」只对得上它 */
const DRINK = { name: 'E2E康美部柠檬水', category: '手作饮料', price: 1600 };

async function login(page: Page, username: string, password = PASSWORD) {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await passPortal(page);
}

async function getJson<T>(page: Page, url: string): Promise<T> {
  const res = await page.request.get(url);
  expect(res.ok(), `${url} → ${res.status()}`).toBe(true);
  return (await res.json()) as T;
}

async function send<T = unknown>(page: Page, method: 'post' | 'put', url: string, data?: unknown): Promise<T> {
  const res = await page.request[method](url, data === undefined ? {} : { data });
  expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

const boardOf = (page: Page) => getJson<RoomCenterBoard>(page, '/api/room-center');
const cardOf = async (page: Page, spaceId: number) => (await boardOf(page)).rooms.find((r) => r.spaceId === spaceId && r.kind !== 'hotel')!;

/** 专用项目（没有就建、停用了就启用） */
async function ensureItem(page: Page, def: { name: string }): Promise<number> {
  const list = async () => (await getJson<{ items: { id: number; name: string; active: boolean }[] }>(page, '/api/catalog?all=1')).items;
  const old = (await list()).find((i) => i.name === def.name);
  if (!old) await send(page, 'post', '/api/items', def);
  else if (!old.active) await send(page, 'put', `/api/items/${old.id}`, { ...def, active: true });
  return (await list()).find((i) => i.name === def.name)!.id;
}

/** 店主准备：专用技师房、项目、技师（上牌）、水吧饮品；上次中断留下的钟收掉、房间收拾成空闲 */
async function prepare(owner: Page) {
  let ledger = await getJson<SpaceLedger>(owner, '/api/admin/spaces');
  if (!ledger.spaces.some((s) => s.code === ROOM)) {
    const csv = ['楼层,区域字母,编码,业态,容量(人),建议显示名,面积,编码图原始标注,备注', `L3,Q,${ROOM},SPA,1,E2E 康美部开房,,E2E 康美部开房,E2E`].join('\r\n');
    await send(owner, 'post', '/api/admin/spaces/imports', { kind: 'spaces', fileName: 'e2e-kangmei-room.csv', csv, encoding: 'UTF-8', clientKey: randomUUID() });
    ledger = await getJson<SpaceLedger>(owner, '/api/admin/spaces');
  }
  const spaceId = ledger.spaces.find((s) => s.code === ROOM)!.id;
  const itemId = await ensureItem(owner, ITEM);
  type AdminTech = { id: number; techNo: string; name: string; gender: string; grade: string; kind: string; active: boolean };
  const admin = await getJson<{ rules: { enabled: boolean }; technicians: AdminTech[] }>(owner, '/api/admin/technicians');
  if (!admin.rules.enabled) await send(owner, 'put', '/api/admin/technicians/rules', { enabled: true });
  const old = admin.technicians.find((x) => x.techNo === TECH.techNo);
  if (!old) await send(owner, 'post', '/api/admin/technicians', { ...TECH, gender: 'female', grade: 'professional' });
  else if (!old.active) await send(owner, 'put', `/api/admin/technicians/${old.id}`, { name: old.name, gender: old.gender, grade: old.grade, kind: old.kind, active: true });
  const clock = await getJson<{ technicians: { id: number; techNo: string; state: string }[] }>(owner, '/api/clockroom');
  const tech = clock.technicians.find((c) => c.techNo === TECH.techNo)!;
  if (tech.state !== 'on') await send(owner, 'post', `/api/clockroom/technicians/${tech.id}/state`, { action: 'sign_in' });
  // 水吧饮品：挂到水吧档口（水吧的菜默认能在房间里点）
  let dining = await getJson<DiningAdmin>(owner, '/api/admin/dining');
  if (!dining.rules.enabled) await send(owner, 'put', '/api/admin/dining/rules', { enabled: true });
  let station = dining.stations.find((s) => s.name.includes('水吧'));
  if (!station) {
    dining = await send<DiningAdmin>(owner, 'post', '/api/admin/dining/stations', { name: '水吧' });
    station = dining.stations.find((s) => s.name === '水吧')!;
  }
  // 菜品 SKU 表第 3 批 3e 删了旧的挂档口接口（PUT /api/admin/dining/items）：饮品在菜品管理里建好、挂水吧（e2e/dish-fixture.ts）
  const drinkId = await ensureDish(owner.request, { ...DRINK, slot: 'water:手作饮料', stationId: station.id });
  await clearRoom(owner, spaceId);
  return { spaceId, itemId, techId: tech.id, drinkId };
}

/** 收掉这间房里的钟（还没上的作废、上了的下钟），待清的清洁完成、待查的查房完成 */
async function clearRoom(owner: Page, spaceId: number) {
  let r = await cardOf(owner, spaceId);
  for (const s of r.guests.flatMap((g) => g.sessions)) {
    if (s.status === 'serving') await send(owner, 'post', `/api/clockroom/sessions/${s.id}/finish`);
    if (s.status === 'waiting') await send(owner, 'post', `/api/clockroom/sessions/${s.id}/void`, { reason: 'E2E：收掉' });
  }
  r = await cardOf(owner, spaceId);
  if (r.status === 'dirty') await send(owner, 'post', `/api/room-center/rooms/${spaceId}/cleaned`, { clientKey: randomUUID(), expectedVersion: r.version });
  r = await cardOf(owner, spaceId);
  if (r.status === 'inspect') await send(owner, 'post', `/api/room-center/rooms/${spaceId}/inspected`, { clientKey: randomUUID(), expectedVersion: r.version });
}

/** 店主把这间房的钟做完：要到房核对的先核对，没上的上钟，再下钟（康美部没有钟房派钟，F5 不归它） */
async function finishRoom(owner: Page, spaceId: number, tag: string) {
  const sessions = async () => (await cardOf(owner, spaceId)).guests.flatMap((g) => g.sessions);
  for (const s of await sessions()) {
    if (s.status === 'waiting' && s.needsTagCheck) await send(owner, 'post', `/api/clockroom/sessions/${s.id}/arrive`, { tagCode: tag });
    if ((await sessions()).find((x) => x.id === s.id)?.status === 'waiting') await send(owner, 'post', `/api/clockroom/sessions/${s.id}/start`);
    await send(owner, 'post', `/api/clockroom/sessions/${s.id}/finish`);
  }
}

/** 发一张男宾牌（不结账） */
async function checkin(owner: Page, label: string) {
  const board = await getJson<{ tags: BoardTag[] }>(owner, '/api/frontdesk/board');
  const tag = board.tags.filter((t) => t.zone === 'male' && t.kind === 'normal' && t.active && !t.locked && !t.visit).reverse()[0]!;
  await send(owner, 'post', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode: tag.code, zone: 'male', guestLabel: label }] });
  return tag.code;
}

/** 退掉挂的、撤销这次来访 */
async function releaseGuest(owner: Page, tag: string) {
  const visit = (await getJson<{ tags: BoardTag[] }>(owner, '/api/frontdesk/board')).tags.find((t) => t.code === tag)?.visit?.id;
  if (!visit) return;
  const v = await getJson<{ status: string; lines: { id: number; status: string }[] }>(owner, `/api/frontdesk/visits/${visit}`);
  if (v.status !== 'open') return;
  for (const l of v.lines.filter((x) => x.status === 'active')) await send(owner, 'post', `/api/frontdesk/lines/${l.id}/void`, { reason: 'E2E 收尾' });
  await send(owner, 'post', `/api/frontdesk/visits/${visit}/cancel`, { reason: 'E2E 收尾' });
}

/** 店主建一个康美部员工账号，用临时密码登录、改好密码，停在门店里 */
async function kangmeiPage(owner: Page, browser: Browser) {
  const phone = `1${String(Date.now()).slice(-10)}`;
  const { temporaryPassword } = await send<{ temporaryPassword: string }>(owner, 'post', '/api/staff', { phone, displayName: 'E2E 康美小美', position: 'kangmei.staff' });
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await login(page, phone, temporaryPassword);
  await page.fill('#cur', temporaryPassword);
  await page.fill('#new', 'Kangmei2026');
  await page.fill('#confirm', 'Kangmei2026');
  await page.getByRole('button', { name: '保存新密码' }).click();
  await afterPasswordChange(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });
  return { page, ctx };
}

async function typeEnter(page: Page, text: string) {
  await page.keyboard.type(text, { delay: 90 });
  await page.keyboard.press('Enter');
}

test.describe('康美部开房、在房间里点单（店主 2026-12-15）', () => {
  test.setTimeout(180_000);

  test('侧栏只有康美养生、项目安排；在康美养生敲手牌、点空房「开房」就地开单；房间里「点单」到点单页，桌号是这间房，水吧下单记进这间房；下了钟自己退房、清洁完成', async ({
    page: owner,
    browser,
  }, info) => {
    test.skip(info.project.name !== '门店电脑', '会建账号、派钟、点单，只在门店电脑跑一次');
    await login(owner, 'linlan');
    const { spaceId, drinkId } = await prepare(owner);
    const tag = await checkin(owner, 'E2E 康美部开房');
    const km = await kangmeiPage(owner, browser);
    const page = km.page;
    try {
      // ① 侧栏：康美养生、项目安排在；餐饮、休闲娱乐不在；餐饮的地址照旧进得去
      await expect(navItem(page, '康美养生')).toHaveCount(1, { timeout: 30_000 });
      await expect(navItem(page, '项目安排')).toHaveCount(1);
      await expect(navItem(page, '餐饮')).toHaveCount(0);
      await expect(navItem(page, '休闲娱乐')).toHaveCount(0);
      await page.goto('/crm/dining/order');
      await expect(page.getByTestId('order-desk')).toBeVisible({ timeout: 30_000 });

      // ② 侧栏点康美养生，选中空房敲手牌：这一单就在这一页打开（店主 2026-12-16：不跳项目安排），房间是这间；没有 VIP 队列
      await clickNav(page, '康美养生');
      await expect(page).toHaveURL(/\/crm\/room-center/);
      await page.getByTestId(`room-${ROOM}`).click();
      await typeEnter(page, tag);
      const order = page.getByTestId('room-order');
      await expect(order).toContainText(tag, { timeout: 30_000 });
      await expect(page).toHaveURL(/\/crm\/room-center/);
      await expect(page.getByTestId('room-order-房间')).toContainText(ROOM);
      await expect(page.getByTestId('room-order-VIP')).toHaveCount(0);
      await expect(page.getByTestId('room-order-acts')).not.toContainText('VIP');
      // Esc 退掉（还没定项目）；再点这间房的「开房」：问手牌（iPad 上不用刷卡器也能开），这一单照样就地打开
      await page.keyboard.press('Escape');
      await expect(order).toHaveCount(0);
      await page.getByTestId('room-open-tag').click();
      await expect(page.getByTestId('room-ask')).toContainText('刷手牌或敲牌号');
      await typeEnter(page, tag);
      await expect(page.getByTestId('room-order-房间')).toContainText(ROOM, { timeout: 30_000 });
      // 项目 → #工号点钟 → 回车出单：照项目安排一位出，挂账、派钟照常，开单员没填记这个康美部账号
      await typeEnter(page, ITEM.name.replace('E2E', ''));
      await expect(page.getByTestId('room-order-项目')).toContainText(ITEM.name);
      await typeEnter(page, `#${TECH.techNo}`);
      await expect(page.getByTestId('room-order-技师')).toContainText(`${TECH.techNo} 号`);
      await expect(page.getByTestId('room-order-技师')).toContainText('点钟');
      await expect(page.getByTestId('room-go')).toContainText(`派钟 · 通知 ${TECH.techNo} 号到 ${ROOM}`);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('room-recent')).toContainText('已派钟', { timeout: 30_000 });
      await expect(page).toHaveURL(/\/crm\/room-center/);
      await expect.poll(async () => (await cardOf(owner, spaceId)).guests[0]?.tagCode).toBe(tag);
      expect((await cardOf(owner, spaceId)).guests[0]).toMatchObject({ tagCode: tag, sellerName: 'E2E 康美小美' });
      const before = (await cardOf(owner, spaceId)).orders?.count ?? 0;

      // ③ 房间里「点单」：到点单页，桌号是这间房；只列能在房间点的
      await page.goto('/crm/room-center');
      await page.getByTestId(`room-${ROOM}`).click();
      await page.getByTestId('room-act-dd').click();
      await expect(page.getByTestId('order-desk')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('order-target')).toContainText(`房 ${ROOM}`);
      await expect(page.getByTestId('order-target')).toContainText(tag);
      await page.keyboard.type('康美部柠檬', { delay: 40 });
      await expect(page.getByTestId(`dish-${drinkId}`)).toBeVisible();
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('cart-0')).toContainText(DRINK.name);
      await expect(page.getByTestId('order-go')).toContainText(`记到房 ${ROOM}（手牌 ${tag}）`);
      await page.getByTestId('order-go').click();
      await expect(page.getByText(`已下单 1 道，记到房 ${ROOM}（手牌 ${tag}）`)).toBeVisible({ timeout: 30_000 });
      // 回到康美养生；这间房的点单多了一单
      await expect(page).toHaveURL(/\/crm\/room-center/, { timeout: 30_000 });
      await expect.poll(async () => (await cardOf(owner, spaceId)).orders?.count ?? 0).toBe(before + 1);
      await expect(page.locator('[role="dialog"]')).toHaveCount(0);

      // ④ 店主 2026-12-16（第 60 节）：钟做完了，康美部自己退房——预览只写手牌与房费，不写账上多少；确认以后房间转待清
      await finishRoom(owner, spaceId, tag);
      await page.goto('/crm/room-center');
      await page.getByTestId(`room-${ROOM}`).click();
      await page.getByTestId('room-act-F6').click();
      const ask = page.getByTestId('room-ask');
      await expect(ask).toContainText(`退房 · ${ROOM}`, { timeout: 30_000 });
      await expect(ask).toContainText(`手牌 ${tag}`);
      await expect(ask).toContainText('前厅收银台');
      await expect(ask).not.toContainText('账上');
      await expect(ask).not.toContainText('免房费（已达过夜标准）并退房');
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('room-recent')).toContainText('退房，转待清', { timeout: 30_000 });
      await expect.poll(async () => (await cardOf(owner, spaceId)).status).toBe('dirty');

      // ⑤ 店主 2026-12-16（第 61 节「关于房间的行为都要拥有这些操作权限」）：康美部自己点「清洁完成」（后台开着先待查的再点「查房完成」），房间回到空闲
      const step = (await boardOf(owner)).inspectStep !== false;
      await expect(page.getByTestId('room-primary')).toContainText('清洁完成', { timeout: 30_000 });
      await page.getByTestId('room-primary').click();
      if (step) {
        await expect(page.getByTestId('room-detail-status')).toHaveText('待查', { timeout: 30_000 });
        await expect(page.getByTestId('room-primary')).toContainText('查房完成');
        await page.getByTestId('room-primary').click();
      }
      await expect(page.getByTestId('room-detail-status')).toHaveText('空闲', { timeout: 30_000 });
      await expect.poll(async () => (await cardOf(owner, spaceId)).status).toBe('free');
    } finally {
      await km.ctx.close();
      await clearRoom(owner, spaceId);
      await releaseGuest(owner, tag);
    }
  });
});
