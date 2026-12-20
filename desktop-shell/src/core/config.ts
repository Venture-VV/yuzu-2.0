// 外壳设置的字段、默认值与校验（docs/STORE_APPS.md 第 4 节）。不碰 electron 与文件，Node 里的用例直接测；读写文件在 ../config.ts。
import type { CardFormat } from '@shared/card-frames';
import { DEFAULT_BRIDGE_PORT } from '@shared/devices';
import { normalizeOrigin } from '../../../src/server/devices/local-bridge';

export interface ShellConfig {
  /** 门店系统的源（https://门店域名）；空 = 还没设 */
  server: string;
  /** 核对时确认过的实例（prod、test…）；之后每次打开都要对得上 */
  instance: string;
  /** 本机设备服务报给页面的终端名（1–32 个字母、数字、-、_） */
  terminal: string;
  /** 读卡器设备键（与后台「设备」登记的一致） */
  readerKey: string;
  /** 读卡器的串口（COM3 之类）；空 = 自动找常见 USB 转串口芯片 */
  serialPath: string;
  baud: number;
  cardFormat: CardFormat;
  bridgePort: number;
  /** 打印中转：「端口=打印机名;端口=打印机名」；空 = 不开 */
  relayMap: string;
  /** 打印中转只收这些服务器 IP（逗号或分号隔开）；空 = 都收 */
  relayAllow: string;
  autostart: boolean;
  autoUpdate: boolean;
  fullscreen: boolean;
}

export const BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200] as const;
export const CARD_FORMATS: readonly CardFormat[] = ['auto', 'text', 'hex'];

const KEY_RE = /^[A-Za-z0-9_-]{1,32}$/;
const IPV4_RE = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

export const isPort = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 65535;

/** 由电脑名推一个终端名：前台-1 → PC-1（只留字母、数字、-、_），什么都不剩就叫 PC */
export function defaultTerminal(hostName: string): string {
  const name = `PC-${hostName}`
    .replace(/[^A-Za-z0-9_-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/[-_]+$/, '')
    .toUpperCase();
  return (name.length > 3 ? name : 'PC').slice(0, 32);
}

export function defaults(hostName: string, defaultServer = ''): ShellConfig {
  return {
    server: normalizeOrigin(defaultServer) ?? '',
    instance: '',
    terminal: defaultTerminal(hostName),
    readerKey: 'rc300',
    serialPath: '',
    baud: 9600,
    cardFormat: 'auto',
    bridgePort: DEFAULT_BRIDGE_PORT,
    relayMap: '',
    relayAllow: '',
    autostart: true,
    autoUpdate: true,
    fullscreen: false,
  };
}

/** 从文件读出来的任意内容整理成设置：坏掉、缺的、不合规的字段用默认值（不抛错，外壳总能起来进设置页） */
export function normalizeConfig(raw: unknown, base: ShellConfig): ShellConfig {
  const r = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const str = (k: keyof ShellConfig) => (typeof r[k] === 'string' ? (r[k] as string).trim() : undefined);
  const bool = (k: keyof ShellConfig, fallback: boolean) => (typeof r[k] === 'boolean' ? (r[k] as boolean) : fallback);
  const server = str('server') === undefined ? base.server : (normalizeOrigin(str('server')!) ?? '');
  const terminal = str('terminal');
  const readerKey = str('readerKey');
  const relayMap = str('relayMap') ?? '';
  const relayAllow = str('relayAllow') ?? '';
  return {
    server,
    // 地址没了，确认过的实例也作废
    instance: server ? (str('instance') ?? '') : '',
    terminal: terminal && KEY_RE.test(terminal) ? terminal : base.terminal,
    readerKey: readerKey && KEY_RE.test(readerKey) ? readerKey : base.readerKey,
    serialPath: str('serialPath') ?? '',
    baud: typeof r.baud === 'number' && (BAUD_RATES as readonly number[]).includes(r.baud) ? r.baud : base.baud,
    cardFormat: CARD_FORMATS.includes(r.cardFormat as CardFormat) ? (r.cardFormat as CardFormat) : base.cardFormat,
    bridgePort: isPort(r.bridgePort) ? r.bridgePort : base.bridgePort,
    relayMap: relayMapError(relayMap) ? '' : relayMap,
    relayAllow: relayAllowError(relayAllow) ? '' : relayAllow,
    autostart: bool('autostart', base.autostart),
    autoUpdate: bool('autoUpdate', base.autoUpdate),
    fullscreen: bool('fullscreen', base.fullscreen),
  };
}

/** 「9101=EPSON TM-T83III Receipt;9102=Deli GE231」写法对不对（与 usb-print-relay.ps1 的 -Map 一致）；对返回 null，不对返回原因 */
export function relayMapError(map: string): string | null {
  if (!map.trim()) return null;
  const ports = new Set<number>();
  for (const pair of map.split(';')) {
    if (!pair.trim()) continue;
    const i = pair.indexOf('=');
    const portText = pair.slice(0, i).trim();
    const port = Number(portText);
    if (i < 1 || !/^\d+$/.test(portText) || !isPort(port) || !pair.slice(i + 1).trim()) return `这一段不对：${pair.trim()}（写法是「端口=打印机名」，几台用分号隔开）`;
    if (ports.has(port)) return `端口 ${port} 写了两次`;
    ports.add(port);
  }
  return null;
}

/** 允许来源：IPv4，逗号、分号或空格隔开（与 usb-print-relay.ps1 的 -AllowFrom 一致）；空 = 都收 */
export function relayAllowError(allow: string): string | null {
  for (const ip of allow.split(/[;,\s]+/)) {
    if (ip.trim() && !IPV4_RE.test(ip.trim())) return `「${ip.trim()}」不是 IP 地址（填服务器的局域网或 Tailscale IP，几个用逗号隔开）`;
  }
  return null;
}

/** 设置页提交的内容逐项核对；对返回整理好的设置，不对返回 { field: 原因 }。地址与实例不在这里改（要先核对，见 instance.ts） */
export function validateSettings(input: Record<string, unknown>, current: ShellConfig): { ok: true; config: ShellConfig } | { ok: false; errors: Partial<Record<keyof ShellConfig, string>> } {
  const errors: Partial<Record<keyof ShellConfig, string>> = {};
  const text = (k: keyof ShellConfig) => (typeof input[k] === 'string' ? (input[k] as string).trim() : '');
  const terminal = text('terminal');
  if (!KEY_RE.test(terminal)) errors.terminal = '终端名填 1–32 个字母、数字、- 或 _';
  const readerKey = text('readerKey');
  if (!KEY_RE.test(readerKey)) errors.readerKey = '读卡器设备键填 1–32 个字母、数字、- 或 _（与后台「设备」登记的一致）';
  const serialPath = text('serialPath');
  if (serialPath && !/^(COM\d{1,3}|\/dev\/[A-Za-z0-9._/-]+)$/i.test(serialPath)) errors.serialPath = '串口写成 COM3 这样；不填就自动找';
  const baud = Number(input.baud);
  if (!(BAUD_RATES as readonly number[]).includes(baud)) errors.baud = `波特率选 ${BAUD_RATES.join('、')} 之一`;
  const cardFormat = input.cardFormat as CardFormat;
  if (!CARD_FORMATS.includes(cardFormat)) errors.cardFormat = '读卡格式选自动、文本或十六进制';
  const bridgePort = Number(input.bridgePort);
  if (!isPort(bridgePort) || bridgePort < 1024) errors.bridgePort = '本机设备服务端口填 1024–65535';
  const relayMap = text('relayMap');
  const mapErr = relayMapError(relayMap);
  if (mapErr) errors.relayMap = mapErr;
  else if (relayMap) {
    for (const pair of relayMap.split(';')) {
      if (pair.trim() && Number(pair.split('=')[0]) === bridgePort) errors.relayMap = `打印中转的端口不能和本机设备服务的 ${bridgePort} 一样`;
    }
  }
  const relayAllow = text('relayAllow');
  const allowErr = relayAllowError(relayAllow);
  if (allowErr) errors.relayAllow = allowErr;
  const flag = (k: keyof ShellConfig) => input[k] === true;
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    config: {
      ...current,
      terminal,
      readerKey,
      serialPath: serialPath.toUpperCase().startsWith('COM') ? serialPath.toUpperCase() : serialPath,
      baud,
      cardFormat,
      bridgePort,
      relayMap,
      relayAllow,
      autostart: flag('autostart'),
      autoUpdate: flag('autoUpdate'),
      fullscreen: flag('fullscreen'),
    },
  };
}
