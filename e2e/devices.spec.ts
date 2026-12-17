// 硬件连接（飞书需求 RQ-001，v0.7.21，docs/HARDWARE.md）：门店主导航「设备」与后台「设备」。
// 模拟网口打印机与模拟桥在测试进程里开（本机端口），应用连过去：
//   · 测试打印真的到模拟打印机；拔线（关端口）10 秒内页面变离线，插回自动恢复；
//   · 本机终端：连模拟桥，读卡、扫码、模拟键盘输入进记录；选了终端后替桥上报，读卡器在线、拔掉后离线、桥断开离线；
//   · 后台：按采购清单导入、登记、修改、停用；按表格导入（店主 2026-12-16）。
// 写数据的只在门店电脑尺寸执行；平板尺寸只核对设备页不横向溢出。

import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { startMockBridge } from '../src/server/devices/mock-bridge';
import { buildWorkbook } from '../src/server/lib/xlsx';
import { startMockPrinter } from '../src/server/devices/mock-printer';
import type { BridgeReport } from '../src/shared/devices';
import { swipe } from './card-reader';
import { clickNav } from './nav';
import { passPortal } from './portal';

const PASSWORD = 'yuzu2026';
const run = Date.now().toString(36).toUpperCase().slice(-5);

async function login(page: Page, username = 'linlan') {
  await page.goto('/login');
  await page.fill('#username', username);
  await page.fill('#password', PASSWORD);
  await page.getByRole('button', { name: '登录' }).click();
  await passPortal(page);
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible({ timeout: 30_000 });
}

async function postJson<T = Record<string, unknown>>(request: APIRequestContext, url: string, data: unknown): Promise<T> {
  const r = await request.post(url, { data });
  expect(r.ok(), `${url} → ${r.status()} ${await r.text()}`).toBe(true);
  return (await r.json()) as T;
}

/** 打印方式（8.0.7，店主 2026-11-10 默认「本机打印」）：测网口小票机前改成「服务器直连网口小票机」，测完改回 */
async function setPrintMode(request: APIRequestContext, printMode: 'local' | 'network') {
  const r = await request.put('/api/settings', { data: { printMode } });
  expect(r.ok(), `打印方式 → ${r.status()} ${await r.text()}`).toBe(true);
}

/** 停用测试登记的设备：不让应用之后一直去连已经关掉的模拟端口 */
async function disable(request: APIRequestContext, code: string) {
  const list = (await (await request.get('/api/devices')).json()) as { id: number; code: string; version: number; enabled: boolean }[];
  const d = list.find((x) => x.code === code);
  if (d?.enabled) await request.post(`/api/devices/${d.id}/enabled`, { data: { enabled: false, expectedVersion: d.version } });
}

test.describe('设备', () => {
  test('测试打印到模拟打印机；拔线 10 秒内变离线，插回自动恢复', async ({ page }, info) => {
    test.skip(info.project.name !== '门店电脑', '写数据的只在门店电脑尺寸执行一次');
    const printer = await startMockPrinter();
    const code = `PRN-E2E-${run}`;
    try {
      // 设备概览每两秒轮询。打开页面前注册一次，只改变查单结果，避免轮询途中开关浏览器拦截。
      let lookup: 'normal' | 'dropOnce' | 'reject' = 'normal';
      const retryUrls: string[] = [];
      await page.route('**/api/devices/jobs/*', (route) => {
        if (lookup === 'reject') {
          return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'INTERNAL', message: '模拟：查询失败' } }) });
        }
        if (lookup === 'dropOnce') {
          retryUrls.push(route.request().url());
          lookup = 'normal';
          return route.abort();
        }
        if (retryUrls.length === 1) retryUrls.push(route.request().url());
        return route.fallback();
      });
      await login(page);
      await setPrintMode(page.request, 'network');
      await postJson(page.request, '/api/devices', {
        clientKey: randomUUID(),
        code,
        name: `测试小票机 ${run}`,
        kind: 'printer',
        area: '收银',
        connection: 'network',
        host: printer.host,
        port: printer.port,
      });
      await clickNav(page, '设备');
      const row = page.getByTestId(`device-${code}`);
      await expect(row).toHaveAttribute('data-status', 'online', { timeout: 10_000 });

      await row.getByTestId(`device-${code}-test`).click();
      await expect(page.getByText(`测试小票机 ${run}：已打出测试页`)).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => printer.texts().some((t) => t.includes('打印测试页') && t.includes(code))).toBe(true);

      // 任务建好之后查结果失败（Codex 自动审查 8a20a54）：断网的接着查、查到照常提示打出；
      // 服务端拒绝了查询的给出任务编号，不说没发出（本机的待确认记录在任务建好时已经删了）
      const pages = () => printer.texts().filter((t) => t.includes('打印测试页')).length;
      await expect(page.getByText(`测试小票机 ${run}：已打出测试页`)).toHaveCount(0, { timeout: 10_000 });
      lookup = 'dropOnce';
      await row.getByTestId(`device-${code}-test`).click();
      await expect(page.getByText(`测试小票机 ${run}：已打出测试页`)).toBeVisible({ timeout: 15_000 });
      await expect.poll(pages).toBe(2);
      expect(retryUrls).toHaveLength(2);
      expect(retryUrls[1]).toBe(retryUrls[0]);
      lookup = 'reject';
      await row.getByTestId(`device-${code}-test`).click();
      await expect(page.getByText(`测试小票机 ${run}：已提交，查不到结果`)).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(/打印任务 #\d+（模拟：查询失败）/)).toBeVisible();
      await expect(page.getByText('测试打印没发出')).toHaveCount(0);
      lookup = 'normal';
      await expect.poll(pages).toBe(3);

      // 拔线：10 秒内变离线（心跳 2 秒、5 秒没联系上记离线、页面 2 秒刷新）
      await printer.stop();
      const unplugged = Date.now();
      await expect(row).toHaveAttribute('data-status', 'offline', { timeout: 10_000 });
      expect(Date.now() - unplugged).toBeLessThan(10_000);
      await expect(page.getByTestId(`device-${code}-reason`)).toBeVisible();
      // 插回：自动恢复在线
      await printer.start();
      await expect(row).toHaveAttribute('data-status', 'online', { timeout: 10_000 });
    } finally {
      await disable(page.request, code);
      await setPrintMode(page.request, 'local');
      await printer.close();
    }
  });

  test('本机终端：模拟桥读卡、扫码、模拟键盘；选了终端后替桥上报，读卡器拔掉、桥断开都记离线', async ({ page }, info) => {
    test.skip(info.project.name !== '门店电脑', '写数据的只在门店电脑尺寸执行一次');
    const terminal = `TRM-E2E-${run}`;
    const other = `TRM-E2E-${run}B`;
    const reader = `RDR-E2E-${run}`;
    // 卡号每次跑都不同：库里留着上一次跑的读卡事件时，按卡号查事件不会混进别的读卡器（main 定时测试 v0.7.29 报的重跑失败）
    const stamp = String(Date.now()).slice(-6);
    const [cardA, cardB, cardC] = [`0012${stamp}`, `0055${stamp}`, `0011${stamp}`];
    const bridge = await startMockBridge({ terminal });
    try {
      let blockReports = false;
      let blockedCard = false;
      await page.route('**/api/devices/bridge-report', (route) => {
        if (!blockReports) return route.fallback();
        const body = route.request().postDataJSON() as BridgeReport;
        if (body.terminal === terminal && body.events.some((event) => event.type === 'card' && event.value === cardC)) blockedCard = true;
        return route.abort();
      });
      await login(page);
      await postJson(page.request, '/api/devices', { clientKey: randomUUID(), code: terminal, name: `测试终端 ${run}`, kind: 'terminal', area: '收银', connection: 'none' });
      await postJson(page.request, '/api/devices', {
        clientKey: randomUUID(),
        code: reader,
        name: `测试读卡器 ${run}`,
        kind: 'card_reader',
        area: '收银',
        connection: 'bridge',
        hostDeviceCode: terminal,
        bridgeKey: 'rc300',
      });
      await page.goto('/crm/devices');
      const panel = page.getByTestId('terminal-panel');
      await panel.getByTestId('terminal-bridge-url').fill(bridge.url);
      await panel.getByTestId('terminal-bridge-connect').click();
      await expect(panel.getByTestId('terminal-bridge-state')).toContainText('设备服务已连上');
      await expect(panel.getByTestId('terminal-device-rc300')).toHaveAttribute('data-status', 'online');
      await panel.getByTestId('terminal-select').selectOption(terminal);

      bridge.sendCard(cardA);
      await expect(panel.getByTestId('terminal-events')).toContainText(cardA);
      bridge.sendScan('6901234567890');
      await expect(panel.getByTestId('terminal-events')).toContainText('6901234567890');
      // 模拟键盘：焦点不在输入框时，很快打完再回车认作一次扫码。按键带上读卡器的时间戳发（e2e/card-reader.ts）：
      // keyboard.type 的间隔在 CI 一台机器跑两条通道时偶尔超过 50ms（WEDGE_MAX_GAP_MS），认不出来（#226 的 CI，docs/REVIEW.md 第 8 节台账）
      await page.getByRole('heading', { name: '本机终端' }).click();
      await swipe(page, '4006001234567');
      await expect(panel.getByTestId('terminal-events')).toContainText('4006001234567');

      // 替桥上报：终端与读卡器在线；读卡事件记到服务端
      await expect(page.getByTestId(`device-${terminal}`)).toHaveAttribute('data-status', 'online', { timeout: 10_000 });
      await expect(page.getByTestId(`device-${reader}`)).toHaveAttribute('data-status', 'online', { timeout: 10_000 });
      await expect
        .poll(async () =>
          ((await (await page.request.get('/api/devices/events?type=card&limit=50')).json()) as { deviceCode: string; data: { value: string } }[]).some(
            (e) => e.deviceCode === reader && e.data.value === cardA,
          ),
        )
        .toBe(true);

      // 读卡器拔掉：离线
      bridge.setDevice('rc300', 'offline', 'DEVICE_OFFLINE');
      await expect(page.getByTestId(`device-${reader}`)).toHaveAttribute('data-status', 'offline', { timeout: 10_000 });
      bridge.setDevice('rc300', 'online');
      await expect(page.getByTestId(`device-${reader}`)).toHaveAttribute('data-status', 'online', { timeout: 10_000 });

      // 同一台电脑开着两个门店页面（Codex 自动审查 8a20a54）：桥把同一次读卡发给两个页面，两个页面都上报，服务端只记一次
      const cardEvents = async (value: string) =>
        ((await (await page.request.get('/api/devices/events?type=card&limit=50')).json()) as { deviceCode: string; data: { value: string } }[]).filter((e) => e.data.value === value);
      const second = await page.context().newPage();
      try {
        await second.goto('/crm/devices');
        const panel2 = second.getByTestId('terminal-panel');
        await expect(panel2.getByTestId('terminal-bridge-state')).toContainText('设备服务已连上');
        await expect.poll(() => bridge.clients()).toBe(2);
        // 两个页面选的都是这台终端、都在上报（第二个页面打开时从本机读到）：不是的话下面的读卡只显示、不上报。
        // 这几行是为了下次再失败时看得出断在哪一环（Codex 2026-11-13 在 8.0.15 上遇到一次：两个页面都显示了读卡、服务端没记到，原因没查明）
        await expect(panel.getByTestId('terminal-select')).toHaveValue(terminal);
        await expect(panel2.getByTestId('terminal-select')).toHaveValue(terminal);
        await expect(panel.getByTestId('terminal-report')).toContainText('已上报');
        await expect(panel2.getByTestId('terminal-report')).toContainText('已上报');
        bridge.sendCard(cardB);
        await expect(panel.getByTestId('terminal-events')).toContainText(cardB);
        await expect(panel2.getByTestId('terminal-events')).toContainText(cardB);
        await expect.poll(async () => (await cardEvents(cardB)).length, { timeout: 10_000 }).toBe(1);
        // 两个页面都又报过两轮（每 2 秒一次）：仍然只有一条
        await second.waitForTimeout(4_500);
        expect((await cardEvents(cardB)).map((e) => e.deviceCode)).toEqual([reader]);
      } finally {
        await second.close();
      }

      // 换「这台终端是」：之前收到、还没报出去的读卡不改记到新选的那台（Codex 自动审查 8a20a54）
      await postJson(page.request, '/api/devices', { clientKey: randomUUID(), code: other, name: `测试终端 B ${run}`, kind: 'terminal', area: '收银', connection: 'none' });
      blockReports = true;
      bridge.sendCard(cardC);
      await expect(panel.getByTestId('terminal-events')).toContainText(cardC);
      await expect.poll(() => blockedCard).toBe(true);
      await panel.getByTestId('terminal-select').selectOption(other);
      blockReports = false;
      await expect(page.getByTestId(`device-${other}`)).toHaveAttribute('data-status', 'online', { timeout: 10_000 });
      expect(await cardEvents(cardC)).toEqual([]);
      await panel.getByTestId('terminal-select').selectOption(terminal);
      await expect(page.getByTestId(`device-${reader}`)).toHaveAttribute('data-status', 'online', { timeout: 10_000 });

      // 设备服务断开：读卡器记离线（终端还开着页面，终端在线）
      await bridge.close();
      await expect(panel.getByTestId('terminal-bridge-state')).toContainText('设备服务没连上');
      await expect(page.getByTestId(`device-${reader}`)).toHaveAttribute('data-status', 'offline', { timeout: 10_000 });
      await expect(page.getByTestId(`device-${reader}-reason`)).toContainText('终端的设备服务没连上');
      await panel.getByTestId('terminal-select').selectOption('');
    } finally {
      await disable(page.request, reader);
      await disable(page.request, terminal);
      await disable(page.request, other);
      await bridge.close().catch(() => {});
    }
  });

  test('后台「设备」：按采购清单导入；登记、修改、停用', async ({ page }, info) => {
    test.skip(info.project.name !== '门店电脑', '写数据的只在门店电脑尺寸执行一次');
    await login(page);
    // 8.0.17：后台「设备」分成三个页签——设备登记表、打印任务与设备事件、按采购清单导入
    await page.goto('/admin/devices/import');
    const importCard = page.getByTestId('device-import');
    await expect(importCard).toBeVisible();
    if (await importCard.getByTestId('device-import-run').isVisible()) {
      await importCard.getByTestId('device-import-run').click();
      await expect(page.getByText(/已按采购清单登记 \d+ 台/)).toBeVisible();
    }
    await expect(importCard).toContainText('清单里的设备都登记了');
    await page.getByTestId('subnav-list').click();
    await expect(page).toHaveURL(/\/admin\/devices$/);
    await expect(page.getByTestId('device-row-RDR-JD-01')).toBeVisible();

    const code = `PRN-UI-${run}`;
    await page.getByTestId('device-new').click();
    const dialog = page.getByRole('dialog', { name: '登记设备' });
    await dialog.getByTestId('device-code').fill(code);
    await dialog.getByTestId('device-name').fill(`后台登记 ${run}`);
    await dialog.getByTestId('device-area').selectOption('后厨');
    await dialog.getByTestId('device-host').fill('127.0.0.1');
    await dialog.getByTestId('device-port').fill('9');
    await dialog.getByTestId('device-save').click();
    await expect(page.getByText(`已登记「后台登记 ${run}」（${code}）`)).toBeVisible();
    const row = page.getByTestId(`device-row-${code}`);
    await expect(row).toContainText('后厨');
    await expect(row).toContainText('127.0.0.1:9');

    await row.getByTestId(`device-edit-${code}`).click();
    const edit = page.getByRole('dialog', { name: `修改设备 ${code}` });
    await expect(edit.getByTestId('device-code')).toBeDisabled();
    await edit.getByTestId('device-name').fill(`后台登记 ${run}（改）`);
    await edit.getByTestId('device-save').click();
    await expect(row).toContainText(`后台登记 ${run}（改）`);

    await row.getByTestId(`device-edit-${code}`).click();
    await page
      .getByRole('dialog', { name: `修改设备 ${code}` })
      .getByTestId('device-toggle')
      .click();
    await expect(row).toHaveCount(0);
    await page.getByTestId('device-status-filter').selectOption('disabled');
    await expect(row).toContainText('已停用');
  });

  test('后台「设备」：按表格导入（选区域、登记、再导一次不重复）', async ({ page }, info) => {
    test.skip(info.project.name !== '门店电脑', '写数据的只在门店电脑尺寸执行一次');
    await login(page);
    // 店主 2026-12-16：门店的《电子设备统计表》，一个部门一张表；部门名认不出区域，要选；型号带本次编号，不撞以前登记的
    const dept = `工程${run}`;
    const head = ['序号', '设备名称', '设备类别', '品牌', '型号', '台数', '用途', '使用部门', '存放位置', '备注'];
    const xlsx = buildWorkbook([
      {
        name: dept,
        widths: head.map(() => 12),
        rows: [
          { cells: ['电子设备统计表'] },
          { cells: head },
          { cells: [1, '扫码枪', '', '某牌', `E2E-${run}`, 2, '扫码', dept, '库房', ''] },
          { cells: [2, '电视', '电视', '某牌', 'TV-1', 3, '', dept, '', ''] },
          { cells: ['合计', '', '', '', '', 5] },
        ],
      },
    ]);
    await page.goto('/admin/devices/import');
    await page.getByTestId('device-sheet-open').click();
    const dialog = page.getByRole('dialog', { name: '按表格导入设备' });
    await expect(dialog.getByTestId('device-sheet-apply')).toBeDisabled();
    await expect(dialog.getByTestId('device-sheet-why-not')).toHaveText('先选文件、预览');
    await dialog.getByTestId('device-scope').selectOption('connected');
    await dialog.getByTestId('device-sheet-file').setInputFiles({ name: `设备统计-${run}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx });
    await dialog.getByTestId('device-sheet-preview').click();
    await expect(dialog.getByTestId('device-sheet-state')).toHaveText('1 处要先改好');
    await expect(dialog.getByTestId('device-sheet-issues')).toContainText(`部门「${dept}」认不出登记到哪个区域`);
    await expect(dialog.getByTestId('device-sheet-why-not')).toHaveText('有问题要先改好（见上面）');
    await expect(dialog.getByTestId('device-sheet-rows')).toContainText('系统不连这类设备');

    await dialog.getByTestId(`device-sheet-area-${dept}`).selectOption('后厨');
    await expect(dialog.getByTestId('device-sheet-state')).toHaveText('可以导入');
    await expect(dialog.getByTestId('device-sheet-rows')).toContainText(/编号 SCN-HC-\d+、SCN-HC-\d+/);
    await dialog.getByTestId('device-sheet-apply').click();
    await expect(page.getByText('已按表格登记 2 台设备')).toBeVisible();
    await expect(dialog).toBeHidden();

    await page.getByTestId('subnav-list').click();
    await expect(page.getByTestId('device-table')).toContainText(`${dept} · 扫码枪 1`);
    await expect(page.getByTestId('device-table')).toContainText(`${dept} · 扫码枪 2`);
    await expect(page.getByTestId('device-table')).not.toContainText(`${dept} · 电视`);

    // 同一份表再导一次：都已经登记了，导入键灰着并写明为什么
    await page.goto('/admin/devices/import');
    await page.getByTestId('device-sheet-open').click();
    await dialog.getByTestId('device-scope').selectOption('connected');
    await dialog.getByTestId('device-sheet-file').setInputFiles({ name: `设备统计-${run}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsx });
    await dialog.getByTestId('device-sheet-preview').click();
    await dialog.getByTestId(`device-sheet-area-${dept}`).selectOption('后厨');
    await expect(dialog.getByTestId('device-sheet-state')).toHaveText('都已经登记了');
    await expect(dialog.getByTestId('device-sheet-apply')).toBeDisabled();
    await expect(dialog.getByTestId('device-sheet-why-not')).toHaveText('表里系统要连的设备都已经登记了');
  });

  test('全表按台登记，编号查找、改归属、删除恢复和手动增补', async ({ page }, info) => {
    test.skip(info.project.name !== '门店电脑', '写数据的只在门店电脑尺寸执行一次');
    await login(page);
    const dept = `前厅${run}`;
    const model = `T-${run}`;
    const file = {
      name: '全表.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`设备名称,台数,使用部门,型号,存放位置,用途,备注\n电视,3,${dept},${model},大厅,轮播,\n电视,1,${dept},${model},二厅,,未到货`),
    };
    await page.goto('/admin/devices/import');
    await page.getByTestId('device-sheet-open').click();
    await expect(page.getByTestId('device-scope')).toHaveValue('all');
    await page.getByTestId('device-sheet-file').setInputFiles(file);
    await page.getByTestId('device-sheet-preview').click();
    await expect(page.getByTestId('device-sheet-result')).toContainText('表内 4 台 · 待确认 1 台');
    await page.getByTestId('device-sheet-apply').click();
    await expect(page).toHaveURL(/\/admin\/devices$/);
    await page.getByTestId('device-department-filter').selectOption(dept);
    const rows = page.getByTestId('device-table').locator('tbody tr');
    await expect(rows).toHaveCount(4);
    const ids = await rows.evaluateAll((list) => list.map((el) => el.getAttribute('data-testid')!.slice('device-row-'.length)));
    expect(new Set(ids).size).toBe(4);
    const code = ids[0]!;
    await expect(rows.last()).toContainText('未到货');
    for (const [width, height] of [
      [1920, 1080],
      [1355, 903],
      [360, 800],
      [1280, 720],
    ] as const) {
      await page.setViewportSize({ width, height });
      await expect(page.getByTestId(`device-edit-${code}`)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    }
    await page.getByTestId('device-department-filter').selectOption('');
    await page.getByTestId('device-search').fill(code);
    await expect(rows).toHaveCount(1);
    await page.getByTestId(`device-edit-${code}`).click();
    await expect(page.getByTestId('device-source')).toContainText('第 1 台 / 共 3 台');
    await page.getByTestId('device-department').fill('新部门');
    await page.getByTestId('device-location').fill('机房');
    await page.getByTestId('device-save').click();
    await expect(rows.first()).toContainText('新部门');
    await page.reload();
    await page.getByTestId('device-search').fill(model);
    await expect(rows).toHaveCount(4);
    await expect(page.getByTestId(`device-row-${code}`)).toContainText('机房');
    await expect(page.getByTestId(`device-row-${ids[1]}`)).toContainText('大厅');
    await page.getByTestId(`device-remove-${code}`).click();
    await page.getByTestId('device-confirm-change').click();
    await expect(rows).toHaveCount(3);
    await page.getByRole('button', { name: /已删除的设备/ }).click();
    await page.getByTestId(`device-restore-${code}`).click();
    await page.getByTestId('device-confirm-change').click();
    await expect(rows).toHaveCount(4);
    await page.getByTestId('device-new').click();
    await page.getByTestId('device-kind').selectOption('only');
    await page.getByTestId('device-code').fill(`EQ-M-${run}`);
    await page.getByTestId('device-name').fill('会议投影');
    await page.getByTestId('device-department').fill(dept);
    await page.getByTestId('device-save').click();
    await expect(page.getByTestId(`device-row-EQ-M-${run}`)).toContainText(dept);
  });

  test('设备页各尺寸不横向溢出', async ({ page }) => {
    await login(page);
    await page.goto('/crm/devices');
    await expect(page.getByTestId('devices-page')).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
