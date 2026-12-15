// 后厨出单机「注意项」（店主 2026-12-15《后厨&吧台功能优化需求》第 1、3 条，docs/KITCHEN_ATTENTION.md）：
//   · 页面上的样子：拦下看板 GET /api/kitchen，把 print 换成固定的几种（没有异常 / 两台出单机有问题、一张单没打出来），
//     只读，每个尺寸都跑：厨房出品、后厨总览右上角都有按钮，没有异常是普通样式、不写数；有异常变红写「注意项(2)」；
//     点开四列（档口、设备编号、异常类型、发生时间），没打出来的单在弹窗里；页面顶上不再有出单机横幅；Esc 关掉焦点回按钮。
//   · 整条链路：门店电脑尺寸真建一台没配好的出单机挂到专用档口，注意项里出现它的设备编号；测完拿下打印机、档口停用、设备停用。
// 集成：tests/kitchen-print.test.ts；归类、条数：tests/kitchen-attention.test.ts。

import { randomUUID } from 'node:crypto';
import { diningTest } from './dining-setup';
import { expect, type Page } from '@playwright/test';
import type { KitchenPrintAlerts } from '../src/shared/kitchen-print';
import { passPortal } from './portal';

const PASSWORD = 'yuzu2026';
const test = diningTest();
const STATION = 'E2E注意项档';
const DEVICE = 'E2E-ZYX-01';

async function login(page: Page) {
  await page.goto('/login');
  await page.fill('#username', 'linlan');
  await page.fill('#password', PASSWORD);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });
}

const NONE: KitchenPrintAlerts = { localMode: false, printers: [], tickets: [], targets: [] };
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const SOME: KitchenPrintAlerts = {
  localMode: false,
  printers: [
    { deviceId: 9001, deviceCode: 'E2E-DY-01', name: '后厨 · 蒸档打印机', status: 'error', code: 'DEVICE_PAPER_OUT', label: '缺纸', stations: ['03蒸档'], since: minutesAgo(6) },
    {
      deviceId: 9002,
      deviceCode: 'E2E-DY-02',
      name: '后厨 · 西餐打印机',
      status: 'offline',
      code: 'DEVICE_OFFLINE',
      label: '设备离线',
      stations: ['13西餐', '传菜口 · 13西餐'],
      since: minutesAgo(42),
    },
  ],
  tickets: [
    {
      ticketId: 9101,
      orderNo: 'E2E-0001',
      stationId: null,
      stationName: '03蒸档',
      where: '桌 E2E08',
      dishes: 1,
      portions: 2,
      createdAt: minutesAgo(3),
      state: 'waiting',
      code: 'DEVICE_PAPER_OUT',
      detail: '等打印机恢复（缺纸） · 后厨 · 蒸档打印机',
      deviceId: 9001,
      deviceName: '后厨 · 蒸档打印机',
      prints: 1,
      printerId: 9001,
      printerCode: 'E2E-DY-01',
      printerName: '后厨 · 蒸档打印机',
    },
  ],
  targets: [],
};

/** 看板照常取，只把 print 换掉（每 5 / 10 秒一次的刷新也一样） */
async function fakePrint(page: Page, print: KitchenPrintAlerts) {
  await page.unroute(/\/api\/kitchen(\?.*)?$/);
  await page.route(/\/api\/kitchen(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await route.fulfill({ response: res, json: { ...body, print } });
  });
}

const PAGES = [
  ['厨房出品', '/crm/dining/kitchen', 'kitchen-desk'],
  ['后厨总览', '/crm/dining/overview', 'kitchen-overview'],
] as const;

test.describe('注意项', () => {
  test('厨房出品、后厨总览：没有异常是普通按钮；有异常变红写条数，点开四列与没打出来的单；页面顶上不再有出单机横幅', async ({ page }) => {
    await login(page);
    const me = (await (await page.request.get('/api/auth/me')).json()) as { dining?: boolean };
    expect(me.dining).toBe(true);
    for (const [name, url, root] of PAGES) {
      await test.step(`${name}：没有异常`, async () => {
        await fakePrint(page, NONE);
        await page.goto(url);
        await expect(page.getByTestId(root)).toBeVisible();
        const btn = page.getByTestId('kitchen-attention');
        await expect(btn).toBeVisible();
        await expect(btn).toHaveAttribute('data-count', '0');
        await expect(btn).toHaveText('注意项');
        await expect(btn).toHaveAccessibleName('注意项：出单机都正常');
        await expect(btn).not.toHaveClass(/bg-clay/);
        await btn.click();
        await expect(page.getByTestId('kitchen-attention-dialog')).toContainText('后厨出单机都正常');
        await page.keyboard.press('Escape');
        await expect(page.getByTestId('kitchen-attention-dialog')).toHaveCount(0);
        await expect(btn).toBeFocused();
      });
      await test.step(`${name}：两台出单机有问题、一张单没打出来`, async () => {
        await fakePrint(page, SOME);
        await page.goto(url);
        const btn = page.getByTestId('kitchen-attention');
        await expect(btn).toHaveAttribute('data-count', '2');
        await expect(btn).toHaveText('注意项(2)');
        await expect(btn).toHaveAccessibleName('注意项：2 条出单机异常');
        await expect(btn).toHaveClass(/bg-clay/);
        // 原来铺在页面顶上的横幅收进了按钮
        for (const id of ['kitchen-print-banner', 'kitchen-printer-issue-9001', 'kitchen-print-tickets']) await expect(page.getByTestId(id)).toHaveCount(0);
        // 整页不横着滚
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
        await btn.click();
        const dlg = page.getByTestId('kitchen-attention-dialog');
        await expect(page.getByRole('dialog', { name: '注意项 · 2 条出单机异常' })).toBeVisible();
        const list = page.getByTestId('kitchen-attention-list');
        for (const h of ['档口', '设备编号', '异常类型', '发生时间']) await expect(list.getByRole('columnheader', { name: h })).toBeVisible();
        const paper = page.getByTestId('kitchen-attention-row-d9001');
        await expect(paper).toContainText('03蒸档');
        await expect(paper).toContainText('E2E-DY-01');
        await expect(paper).toContainText('后厨 · 蒸档打印机');
        await expect(paper).toContainText('缺纸');
        await expect(paper).toContainText('1 张单没打出来');
        await expect(paper).toContainText('（6 分钟前）');
        const off = page.getByTestId('kitchen-attention-row-d9002');
        await expect(off).toContainText('13西餐、传菜口 · 13西餐');
        await expect(off).toContainText('E2E-DY-02');
        await expect(off).toContainText('离线');
        await expect(off).toContainText('（42 分钟前）');
        // 没打出来的单照旧在：补打、不用打了
        const tk = dlg.getByTestId('kitchen-print-tickets');
        await expect(tk).toContainText('1 张厨房单没打出来');
        await expect(tk.getByTestId('kitchen-print-ticket-9101')).toContainText('桌 E2E08');
        await expect(tk.getByTestId('kitchen-print-reprint')).toBeVisible();
        await expect(tk.getByTestId('kitchen-print-dismiss')).toBeVisible();
        await page.getByRole('button', { name: '关闭', exact: true }).last().click();
        await expect(dlg).toHaveCount(0);
      });
    }
  });

  test('整条链路：没配好的出单机挂到档口，注意项里出现它的设备编号；拿下以后就没了', async ({ page }, info) => {
    test.skip(info.project.name !== '门店电脑', '写数据的只在门店电脑尺寸执行一次');
    test.setTimeout(90_000);
    await login(page);
    const me = (await (await page.request.get('/api/auth/me')).json()) as { dining?: boolean };
    expect(me.dining).toBe(true);
    type Admin = { stations: { id: number; name: string; active: boolean }[] };
    type Dev = { id: number; code: string; version: number; enabled: boolean };
    const send = async <T = unknown>(method: 'post' | 'put', url: string, data: unknown): Promise<T> => {
      const res = await page.request[method](url, { data });
      expect(res.ok(), `${url} → ${res.status()} ${await res.text()}`).toBe(true);
      return (await res.json()) as T;
    };
    const devices = async () => (await (await page.request.get('/api/devices')).json()) as Dev[];
    let stationId: number | null = null;
    try {
      // 一台没填 IP 与端口的小票打印机（上次停用的找回来）
      let dev = (await devices()).find((d) => d.code === DEVICE);
      if (!dev) await send('post', '/api/devices', { clientKey: randomUUID(), code: DEVICE, name: 'E2E 注意项打印机', kind: 'printer', area: '后厨', connection: 'network' });
      else if (!dev.enabled) await send('post', `/api/devices/${dev.id}/enabled`, { enabled: true, expectedVersion: dev.version });
      dev = (await devices()).find((d) => d.code === DEVICE)!;
      const admin = (await (await page.request.get('/api/admin/dining')).json()) as Admin;
      const st = admin.stations.find((s) => s.name === STATION);
      const after = st
        ? await send<Admin>('put', `/api/admin/dining/stations/${st.id}`, { name: STATION, sortOrder: 98, active: true, printerDeviceId: dev.id })
        : await send<Admin>('post', '/api/admin/dining/stations', { name: STATION, sortOrder: 98, printerDeviceId: dev.id });
      stationId = after.stations.find((s) => s.name === STATION)!.id;

      await page.goto('/crm/dining/kitchen');
      const btn = page.getByTestId('kitchen-attention');
      await expect(btn).toHaveText(/注意项\(\d+\)/, { timeout: 15_000 });
      await btn.click();
      const row = page.getByTestId(`kitchen-attention-row-d${dev.id}`);
      await expect(row).toContainText(STATION);
      await expect(row).toContainText(DEVICE);
      await expect(row).toContainText('E2E 注意项打印机');
      await expect(row.getByTestId(/^kitchen-attention-kind-(not_configured|offline)$/)).toBeVisible();
      await page.keyboard.press('Escape');

      // 拿下以后：下一次刷新这一条就没了
      await send('put', `/api/admin/dining/stations/${stationId}`, { name: STATION, sortOrder: 98, active: true, printerDeviceId: null });
      await page.reload();
      await page.getByTestId('kitchen-attention').click();
      await expect(page.getByTestId('kitchen-attention-dialog')).toBeVisible();
      await expect(page.getByTestId(`kitchen-attention-row-d${dev.id}`)).toHaveCount(0);
    } finally {
      if (stationId) await page.request.put(`/api/admin/dining/stations/${stationId}`, { data: { name: STATION, sortOrder: 98, active: false, printerDeviceId: null } });
      const d = (await devices().catch(() => [] as Dev[])).find((x) => x.code === DEVICE);
      if (d?.enabled) await page.request.post(`/api/devices/${d.id}/enabled`, { data: { enabled: false, expectedVersion: d.version } });
    }
  });
});
