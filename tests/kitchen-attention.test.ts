// 后厨出单机「注意项」（店主 2026-12-15《后厨&吧台功能优化需求》第 1、3 条，docs/KITCHEN_ATTENTION.md 第 4 节，PENDING_DECISIONS KA4、KA5）：
// 异常怎么归类、一台出单机一条、没打出来的单归到哪台、本机打印、按钮上的数就是条数。纯函数，不要数据库。
import { expect } from 'vitest';
import { test } from './steps';
import {
  KITCHEN_ATTENTION_KINDS,
  KITCHEN_ATTENTION_LABELS,
  kitchenAttentionItems,
  printerAttentionKind,
  type KitchenPrintAlerts,
  type KitchenPrinterIssue,
  type KitchenTicketAlert,
} from '@shared/kitchen-print';
import { DEVICE_ERROR_CODES, type DeviceErrorCode } from '@shared/devices';

const printer = (deviceId: number, over: Partial<KitchenPrinterIssue> = {}): KitchenPrinterIssue => ({
  deviceId,
  deviceCode: `HC-DY-0${deviceId}`,
  name: `后厨 · ${deviceId} 号打印机`,
  status: 'offline',
  code: 'DEVICE_OFFLINE',
  label: '设备离线',
  stations: [`0${deviceId}档口`],
  since: `2026-12-15T07:0${deviceId}:00.000Z`,
  ...over,
});

let nextTicket = 1;
const ticket = (printerId: number | null, over: Partial<KitchenTicketAlert> = {}): KitchenTicketAlert => ({
  ticketId: nextTicket++,
  orderNo: 'CD20261215-0001',
  stationId: 1,
  stationName: '01中厨',
  where: '桌 A08',
  dishes: 1,
  portions: 2,
  createdAt: '2026-12-15T07:30:00.000Z',
  state: 'failed',
  code: null,
  detail: '没打出来',
  deviceId: printerId,
  deviceName: printerId === null ? null : `后厨 · ${printerId} 号打印机`,
  prints: 1,
  printerId,
  printerCode: printerId === null ? null : `HC-DY-0${printerId}`,
  printerName: printerId === null ? null : `后厨 · ${printerId} 号打印机`,
  ...over,
});

const alerts = (over: Partial<KitchenPrintAlerts> = {}): KitchenPrintAlerts => ({ localMode: false, printers: [], tickets: [], targets: [], ...over });

test('注意项：打印机状态归到哪一种异常', async ({ step }) => {
  await step('需求里举的离线、连接失败、缺纸都对得上；停用优先于原因码', () => {
    expect(printerAttentionKind({ status: 'offline', code: 'DEVICE_OFFLINE' })).toBe('offline');
    expect(printerAttentionKind({ status: 'offline', code: 'BRIDGE_OFFLINE' })).toBe('offline');
    expect(printerAttentionKind({ status: 'offline', code: null })).toBe('offline');
    for (const code of ['DEVICE_TIMEOUT', 'DEVICE_REFUSED', 'DEVICE_UNREACHABLE', 'BRIDGE_PROTOCOL'] as const) {
      expect(printerAttentionKind({ status: 'offline', code })).toBe('connect');
    }
    expect(printerAttentionKind({ status: 'error', code: 'DEVICE_PAPER_OUT' })).toBe('paper');
    expect(printerAttentionKind({ status: 'error', code: 'DEVICE_COVER_OPEN' })).toBe('cover');
    expect(printerAttentionKind({ status: 'error', code: 'DEVICE_FAULT' })).toBe('fault');
    expect(printerAttentionKind({ status: 'error', code: null })).toBe('fault');
    expect(printerAttentionKind({ status: 'unknown', code: 'DEVICE_NOT_CONFIGURED' })).toBe('not_configured');
    expect(printerAttentionKind({ status: 'disabled', code: 'DEVICE_PAPER_OUT' })).toBe('disabled');
  });
  await step('每个原因码都归得进去、每一种都有中文名', () => {
    for (const code of DEVICE_ERROR_CODES as readonly DeviceErrorCode[]) {
      for (const status of ['offline', 'error', 'unknown'] as const) expect(KITCHEN_ATTENTION_KINDS).toContain(printerAttentionKind({ status, code }));
    }
    for (const k of KITCHEN_ATTENTION_KINDS) expect(KITCHEN_ATTENTION_LABELS[k]).toMatch(/\S/);
  });
});

test('注意项清单', async ({ step }) => {
  await step('还没取到、没有异常的都是空清单（按钮不红、不写数）', () => {
    expect(kitchenAttentionItems(undefined)).toEqual([]);
    expect(kitchenAttentionItems(alerts())).toEqual([]);
  });
  await step('一台出单机一条：档口、设备编号、异常类型、发生时间都带上，按服务端给的先后', () => {
    const shared = printer(3, { status: 'error', code: 'DEVICE_PAPER_OUT', label: '缺纸', stations: ['03蒸档', '传菜口 · 03蒸档'] });
    const items = kitchenAttentionItems(alerts({ printers: [printer(1, { status: 'unknown', code: 'DEVICE_NOT_CONFIGURED', label: '还没配好' }), shared] }));
    expect(items.map((i) => [i.key, i.kind, i.deviceCode, i.stations])).toEqual([
      ['d1', 'not_configured', 'HC-DY-01', ['01档口']],
      ['d3', 'paper', 'HC-DY-03', ['03蒸档', '传菜口 · 03蒸档']],
    ]);
    expect(items[1]).toMatchObject({ deviceName: '后厨 · 3 号打印机', since: shared.since, detail: '缺纸', tickets: 0 });
  });
  await step('出单机有问题时，它上面没打出来的单记在这一条里，不另记「打印失败」', () => {
    const items = kitchenAttentionItems(alerts({ printers: [printer(2)], tickets: [ticket(2, { state: 'waiting' }), ticket(2, { state: 'unsent', deviceId: null })] }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ key: 'd2', kind: 'offline', tickets: 2, detail: '设备离线；2 张单没打出来' });
  });
  await step('出单机没报问题、单却没打出来的：按出单机另记一条「打印失败」，时间取最早下单的；没有出单机的放最后', () => {
    const items = kitchenAttentionItems(
      alerts({
        printers: [printer(1)],
        tickets: [
          ticket(null, { state: 'unsent', stationName: '13西餐', printerCode: null, printerName: null, createdAt: '2026-12-15T07:40:00.000Z' }),
          ticket(5, { state: 'failed', stationName: '05面点', createdAt: '2026-12-15T07:35:00.000Z' }),
          ticket(5, { state: 'canceled', stationName: '05面点 · 分单', createdAt: '2026-12-15T07:20:00.000Z' }),
        ],
      }),
    );
    expect(items.map((i) => i.key)).toEqual(['d1', 't5', 'none']);
    expect(items[1]).toMatchObject({
      kind: 'print_failed',
      deviceId: 5,
      deviceCode: 'HC-DY-05',
      deviceName: '后厨 · 5 号打印机',
      stations: ['05面点', '05面点 · 分单'],
      since: '2026-12-15T07:20:00.000Z',
      tickets: 2,
      detail: '2 张单没打出来、被取消了',
    });
    expect(items[2]).toMatchObject({ kind: 'no_printer', deviceCode: null, stations: ['13西餐'], detail: '1 张单还没交给打印机', tickets: 1 });
  });
  await step('本机打印整店一条，排在最前；按钮上的数就是条数', () => {
    const items = kitchenAttentionItems(alerts({ localMode: true, printers: [printer(1), printer(2, { status: 'disabled', code: null, label: '已停用' })] }));
    expect(items.map((i) => [i.key, i.kind])).toEqual([
      ['local', 'local_mode'],
      ['d1', 'offline'],
      ['d2', 'disabled'],
    ]);
    expect(items[0]).toMatchObject({ stations: ['全部档口'], deviceCode: null, since: null });
    expect(items).toHaveLength(3);
  });
});
