// Windows 外壳（desktop-shell，docs/STORE_APPS.md 第 4 节）里不依赖 electron 的部分：设置的读取与校验、实例核对、
// 页面放行规则、打印中转的 PowerShell 命令、自动更新的时机。外壳本身（窗口、串口、托盘更新）要在 Windows 实机上测。
import { describe, expect, it } from 'vitest';
import { defaults, defaultTerminal, normalizeConfig, relayAllowError, relayMapError, validateSettings } from '../desktop-shell/src/core/config';
import { checkInstance, describePing, instanceLabel, parsePing } from '../desktop-shell/src/core/instance';
import { allowPermission, allowPermissionCheck, classifyPopup, classifyUrl, userAgentWith } from '../desktop-shell/src/core/policy';
import { decodeCommand, listPrintersCommand, psQuote, relayCommand } from '../desktop-shell/src/core/relay-command';
import {
  IDLE_BEFORE_INSTALL_S,
  installBlocker,
  needsDraftProbe,
  PAGE_DRAFT_PROBE,
  pageBlocker,
  readyToAskPages,
  shouldInstall,
  updateFeedUrl,
  updateMode,
  updaterRequestAllowed,
} from '../desktop-shell/src/core/update-timing';

const SERVER = 'https://store.example';

describe('外壳设置', () => {
  const base = defaults('前台-1', '');

  it('默认值：终端名由电脑名推出，读卡器 rc300、9600、端口 17890，开机自启与自动更新默认开', () => {
    expect(defaultTerminal('front-desk 1')).toBe('PC-FRONT-DESK1');
    expect(defaultTerminal('前台')).toBe('PC');
    expect(base).toMatchObject({ server: '', instance: '', terminal: 'PC-1', readerKey: 'rc300', baud: 9600, bridgePort: 17890, autostart: true, autoUpdate: true, fullscreen: false });
    expect(defaults('x', 'HTTPS://Store.Example/login').server).toBe(SERVER);
  });

  it('文件坏了、字段缺了或不合规：用默认值，外壳照样能起来', () => {
    expect(normalizeConfig(null, base)).toEqual(base);
    expect(normalizeConfig('乱码', base)).toEqual(base);
    expect(normalizeConfig({ baud: 12345, bridgePort: 70000, cardFormat: 'binary', terminal: '有 空格', relayMap: '9101', relayAllow: 'abc' }, base)).toEqual(base);
    const ok = normalizeConfig({ server: 'https://store.example/', instance: 'prod', terminal: 'PC-QT-01', baud: 115200, cardFormat: 'hex', relayMap: '9101=EPSON', autostart: false }, base);
    expect(ok).toMatchObject({ server: SERVER, instance: 'prod', terminal: 'PC-QT-01', baud: 115200, cardFormat: 'hex', relayMap: '9101=EPSON', autostart: false });
  });

  it('地址坏了，确认过的实例跟着作废（不能拿旧的实例放行新地址）', () => {
    expect(normalizeConfig({ server: 'ftp://x', instance: 'prod' }, base)).toMatchObject({ server: '', instance: '' });
  });

  it('打印中转映射与允许来源的写法与 usb-print-relay.ps1 一致', () => {
    expect(relayMapError('')).toBeNull();
    expect(relayMapError('9101=EPSON TM-T83III Receipt;9102=Deli GE231;')).toBeNull();
    expect(relayMapError('9101')).toContain('端口=打印机名');
    expect(relayMapError('=EPSON')).toContain('端口=打印机名');
    expect(relayMapError('70000=EPSON')).toContain('端口=打印机名');
    expect(relayMapError('91a=EPSON')).toContain('端口=打印机名');
    expect(relayMapError('9101=A;9101=B')).toContain('写了两次');
    expect(relayAllowError('')).toBeNull();
    expect(relayAllowError('100.64.0.1, 192.168.1.20;10.0.0.2 10.0.0.3')).toBeNull();
    expect(relayAllowError('store.example')).toContain('不是 IP');
    expect(relayAllowError('256.1.1.1')).toContain('不是 IP');
  });

  it('设置页提交：逐项核对，地址与实例不从这里改', () => {
    const current = { ...base, server: SERVER, instance: 'prod' };
    const input = {
      terminal: 'PC-QT-01',
      readerKey: 'rc300',
      serialPath: 'com3',
      baud: 9600,
      cardFormat: 'auto',
      bridgePort: 17890,
      relayMap: '9101=EPSON',
      relayAllow: '',
      autostart: true,
      autoUpdate: false,
      fullscreen: true,
      server: 'https://evil.example',
      instance: 'test',
    };
    const r = validateSettings(input, current);
    expect(r.ok && r.config).toEqual({ ...current, terminal: 'PC-QT-01', serialPath: 'COM3', relayMap: '9101=EPSON', autoUpdate: false, fullscreen: true });
    const bad = validateSettings({ ...input, terminal: '', readerKey: 'a b', serialPath: 'C:\\x', baud: 1000, cardFormat: 'x', bridgePort: 80, relayMap: '9101', relayAllow: 'x' }, current);
    expect(bad.ok ? [] : Object.keys(bad.errors).sort()).toEqual(['baud', 'bridgePort', 'cardFormat', 'readerKey', 'relayAllow', 'relayMap', 'serialPath', 'terminal']);
    const clash = validateSettings({ ...input, relayMap: '17890=EPSON' }, current);
    expect(clash.ok ? '' : clash.errors.relayMap).toContain('17890');
  });
});

describe('实例核对', () => {
  const ping = { instance: 'test', version: '8.5.131', commit: 'abcdef1234567', timezone: 'Asia/Shanghai' };

  it('读 /api/ping：不是柚子门店系统、没有实例标识的不认', () => {
    expect(parsePing(200, { ok: true, version: '8.5.131', commit: 'abc', instance: 'prod', client: null, time: '', timezone: 'Asia/Shanghai' })).toEqual({
      ok: true,
      ping: { instance: 'prod', version: '8.5.131', commit: 'abc', timezone: 'Asia/Shanghai' },
    });
    expect(parsePing(404, null)).toMatchObject({ ok: false });
    expect(parsePing(200, '<html>')).toMatchObject({ ok: false });
    expect(parsePing(200, { ok: true, instance: '' })).toMatchObject({ ok: false, reason: expect.stringContaining('实例标识') });
  });

  it('实例名照主线 INSTANCE_LABELS；不是正式服的确认时提醒不作数', () => {
    expect(['prod', 'shadow', 'test', 'demo', 'dev', 'trial', 'unset'].map(instanceLabel)).toEqual(['正式服', '影子运行·不作数', '测试服·不作数', '演示·不作数', '开发环境', '试用', '未设置实例标识']);
    expect(instanceLabel('staging')).toBe('staging');
    expect(describePing(SERVER, ping)).toMatchObject({ label: '测试服·不作数', version: 'v8.5.131 · abcdef1', warn: expect.stringContaining('不作数') });
    expect(describePing(SERVER, { ...ping, instance: 'prod' }).warn).toBe('');
  });

  it('打开前核对：没确认过先去设置，对得上才进，对不上拦住', () => {
    expect(checkInstance(SERVER, '', ping)).toEqual({ kind: 'unconfirmed' });
    expect(checkInstance(SERVER, 'test', ping)).toEqual({ kind: 'ok' });
    const v = checkInstance(SERVER, 'prod', ping);
    expect(v.kind).toBe('mismatch');
    expect(v.kind === 'mismatch' && v.message).toContain('「正式服」（prod）');
    expect(v.kind === 'mismatch' && v.message).toContain('「测试服·不作数」（test）');
  });
});

describe('页面放行规则', () => {
  it('同源在外壳里开，别的 http(s) 交系统浏览器，其余不开', () => {
    expect(classifyUrl(`${SERVER}/print/cup-labels/1?auto=1`, SERVER)).toBe('inside');
    expect(classifyUrl('https://STORE.example:443/x', SERVER)).toBe('inside');
    expect(classifyUrl('https://store.example:8443/', SERVER)).toBe('external');
    expect(classifyUrl('http://store.example/', SERVER)).toBe('external');
    expect(classifyUrl('https://example.com/', SERVER)).toBe('external');
    expect(classifyUrl('file:///C:/Windows/win.ini', SERVER)).toBe('block');
    expect(classifyUrl('javascript:alert(1)', SERVER)).toBe('block');
    expect(classifyUrl('ms-settings:privacy', SERVER)).toBe('block');
    expect(classifyUrl(`${SERVER}/`, '')).toBe('external');
  });

  // 店主 2026-12-21 现场：收银台 F9 打单并锁单先占的空白打印窗口被外壳拦下，打不出预结单
  it('新窗口：门店页面开的空白窗口在外壳里开；外壳自己的页面、别的网站开的空白窗口不放；带地址的同 classifyUrl', () => {
    const desk = `${SERVER}/frontline/cashier`;
    expect(classifyPopup('about:blank', desk, SERVER)).toBe('inside');
    expect(classifyPopup('', desk, SERVER)).toBe('inside');
    expect(classifyPopup('about:blank', 'file:///C:/Program%20Files/YuzuStore/resources/app/dist/setup.html', SERVER)).toBe('block');
    expect(classifyPopup('about:blank', 'https://example.com/', SERVER)).toBe('block');
    expect(classifyPopup('about:blank', 'about:blank', SERVER)).toBe('block');
    expect(classifyPopup('about:blank', desk, '')).toBe('block');
    expect(classifyPopup('about:srcdoc', desk, SERVER)).toBe('block');
    expect(classifyPopup(`${SERVER}/print/wait`, desk, SERVER)).toBe('inside');
    expect(classifyPopup('https://example.com/', desk, SERVER)).toBe('external');
    expect(classifyPopup('javascript:alert(1)', desk, SERVER)).toBe('block');
  });

  it('权限只放门店系统源的摄像头；麦克风、定位、通知与别的网站一律拒', () => {
    expect(allowPermission('media', `${SERVER}/canteen-terminal`, SERVER, ['video'])).toBe(true);
    expect(allowPermission('media', `${SERVER}/`, SERVER, ['audio'])).toBe(false);
    expect(allowPermission('media', `${SERVER}/`, SERVER, ['video', 'audio'])).toBe(false);
    expect(allowPermission('media', `${SERVER}/`, SERVER, [])).toBe(false);
    expect(allowPermission('media', 'https://evil.example/', SERVER, ['video'])).toBe(false);
    expect(allowPermission('media', `${SERVER}/`, '', ['video'])).toBe(false);
    for (const p of ['geolocation', 'notifications', 'clipboard-read', 'serial', 'usb', 'hid', 'midi', 'openExternal', 'display-capture']) expect(allowPermission(p, `${SERVER}/`, SERVER)).toBe(false);
    expect(allowPermissionCheck('media', SERVER, SERVER, 'video')).toBe(true);
    expect(allowPermissionCheck('media', SERVER, SERVER, 'audio')).toBe(false);
    expect(allowPermissionCheck('media', 'https://evil.example', SERVER, 'video')).toBe(false);
    expect(allowPermissionCheck('geolocation', SERVER, SERVER)).toBe(false);
  });

  it('UA 后缀 YuzuStore/版本，换版不叠加', () => {
    const base = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36';
    expect(userAgentWith(base, '1.0.0')).toBe(`${base} YuzuStore/1.0.0`);
    expect(userAgentWith(userAgentWith(base, '1.0.0'), '1.0.1')).toBe(`${base} YuzuStore/1.0.1`);
  });
});

describe('打印中转的 PowerShell 命令', () => {
  it('打印机名带空格、单引号也原样传给 -Map；有允许来源才带 -AllowFrom', () => {
    const args = relayCommand('C:\\Program Files\\柚子门店\\resources\\usb-print-relay.ps1', "9101=EPSON TM-T83III Receipt;9102=Bob's Deli", ' 100.64.0.1 ');
    expect(args.slice(0, 5)).toEqual(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand']);
    const script = decodeCommand(args);
    expect(script).toContain('[Console]::OutputEncoding = [System.Text.Encoding]::UTF8;');
    expect(script).toContain("& 'C:\\Program Files\\柚子门店\\resources\\usb-print-relay.ps1' -Map '9101=EPSON TM-T83III Receipt;9102=Bob''s Deli' -AllowFrom '100.64.0.1'");
    expect(decodeCommand(relayCommand('r.ps1', '9101=A', ''))).not.toContain('-AllowFrom');
    expect(psQuote("a'b")).toBe("'a''b'");
  });

  it('列打印机：有 Get-Printer 用它，老系统退到 WMI', () => {
    const script = decodeCommand(listPrintersCommand());
    expect(script).toContain('Get-Printer');
    expect(script).toContain('Win32_Printer');
  });
});

describe('外壳自动更新的时机', () => {
  const ready = { downloaded: '1.0.1', autoUpdate: true, installing: false, idleSeconds: IDLE_BEFORE_INSTALL_S };
  const clean = { ...ready, pageBlocker: null };

  it('下好了、开着自动更新、电脑 10 分钟没人动、页面确认没有没提交的内容才装；正在用、关了自动更新、已经在装都不装', () => {
    expect(shouldInstall(clean)).toBe(true);
    expect(shouldInstall({ ...clean, idleSeconds: IDLE_BEFORE_INSTALL_S - 1 })).toBe(false);
    expect(shouldInstall({ ...clean, downloaded: null })).toBe(false);
    expect(shouldInstall({ ...clean, autoUpdate: false })).toBe(false);
    expect(shouldInstall({ ...clean, installing: true })).toBe(false);
    expect(readyToAskPages(ready)).toBe(true);
    expect(readyToAskPages({ ...ready, idleSeconds: 0 })).toBe(false);
    expect(IDLE_BEFORE_INSTALL_S).toBe(600);
  });

  it('电脑空闲 10 分钟但页面上有没提交的内容或读不到页面状态：不装（PR #903 审查 P1）', () => {
    expect(shouldInstall({ ...ready, pageBlocker: '页面上有留着内容的输入框' })).toBe(false);
    expect(shouldInstall({ ...ready, pageBlocker: '读不到页面状态' })).toBe(false);
  });

  it('更新源是门店系统的 /apps/windows/', () => {
    expect(updateFeedUrl(SERVER)).toBe(`${SERVER}/apps/windows/`);
    expect(updateFeedUrl(`${SERVER}/`)).toBe(`${SERVER}/apps/windows/`);
  });
});

describe('外壳自动更新只认 https 门店系统（安装包没签名，PR #903 审查安全 P1）', () => {
  it('https 门店系统：自动查、下、装，更新目录同源', () => {
    expect(updateMode(SERVER)).toEqual({ kind: 'auto', feedUrl: `${SERVER}/apps/windows/` });
    expect(updateMode('HTTPS://Store.Example:8443')).toEqual({ kind: 'auto', feedUrl: 'https://store.example:8443/apps/windows/' });
  });

  it('http:// 局域网地址、没设、写错：整个关掉，并说明到下载页手动装', () => {
    const lan = updateMode('http://192.168.1.10:3000');
    expect(lan.kind).toBe('off');
    expect(lan.kind === 'off' && lan.reason).toContain('下载页手动下载安装');
    expect(updateMode('http://store.example').kind).toBe('off');
    expect(updateMode('').kind).toBe('off');
    expect(updateMode('不是地址').kind).toBe('off');
    expect(updateMode('ftp://store.example').kind).toBe('off');
  });

  it('更新器的请求（含跳转与 latest.yml 里写的安装包地址）只放门店系统同一个 https 源', () => {
    expect(updaterRequestAllowed(`${SERVER}/apps/windows/latest.yml`, SERVER)).toBe(true);
    expect(updaterRequestAllowed(`${SERVER}/apps/windows/yuzu-store-setup-1.0.1.exe`, SERVER)).toBe(true);
    expect(updaterRequestAllowed('https://STORE.example:443/apps/windows/x.exe', SERVER)).toBe(true);
    expect(updaterRequestAllowed('http://store.example/apps/windows/latest.yml', SERVER)).toBe(false);
    expect(updaterRequestAllowed('https://evil.example/apps/windows/x.exe', SERVER)).toBe(false);
    expect(updaterRequestAllowed('https://store.example:8443/apps/windows/x.exe', SERVER)).toBe(false);
    expect(updaterRequestAllowed('http://192.168.1.10:3000/apps/windows/latest.yml', 'http://192.168.1.10:3000')).toBe(false);
    expect(updaterRequestAllowed(`${SERVER}/apps/windows/latest.yml`, '')).toBe(false);
  });
});

describe('自动安装前问页面有没有没提交的内容', () => {
  const quiet = { dialogOpen: false, editingField: false, filledFields: 0, held: false };
  const store = (result: unknown) => ({ url: `${SERVER}/frontdesk`, result });

  it('门店页面要问；外壳自己的页面与别的地址不问', () => {
    expect(needsDraftProbe(`${SERVER}/frontdesk`, SERVER)).toBe(true);
    expect(needsDraftProbe('file:///C:/app/dist/notice.html?kind=offline', SERVER)).toBe(false);
    expect(needsDraftProbe('https://evil.example/', SERVER)).toBe(false);
    expect(needsDraftProbe(`${SERVER}/`, '')).toBe(false);
  });

  it('照页面空闲刷新的几条：打开的窗口、光标在输入框、留着内容的输入框、[data-hold-refresh] 都拦着', () => {
    expect(pageBlocker(store(quiet), SERVER)).toBeNull();
    expect(pageBlocker(store({ ...quiet, dialogOpen: true }), SERVER)).toContain('打开的窗口');
    expect(pageBlocker(store({ ...quiet, editingField: true }), SERVER)).toContain('输入框');
    expect(pageBlocker(store({ ...quiet, filledFields: 1 }), SERVER)).toContain('留着内容');
    expect(pageBlocker(store({ ...quiet, held: true }), SERVER)).toContain('先别刷新');
  });

  it('读不到（出错、超时、回的不对）按拦着算', () => {
    expect(pageBlocker(store(undefined), SERVER)).toBe('读不到页面状态');
    expect(pageBlocker(store(null), SERVER)).toBe('读不到页面状态');
    expect(pageBlocker(store({ ...quiet, filledFields: -1 }), SERVER)).toBe('读不到页面状态');
    expect(pageBlocker(store({ dialogOpen: 'no' }), SERVER)).toBe('读不到页面状态');
  });

  it('外壳的离线 / 拦截页可以装；设置窗口开着、别的地址的窗口不装；任一窗口拦着就不装', () => {
    expect(pageBlocker({ url: 'file:///C:/Users/a/AppData/Local/Programs/yuzu/resources/app.asar/dist/notice.html?kind=offline&message=x' }, SERVER)).toBeNull();
    expect(pageBlocker({ url: 'about:blank' }, SERVER)).toBeNull();
    expect(pageBlocker({ url: 'file:///C:/app/dist/setup.html' }, SERVER)).toBe('设置窗口开着');
    expect(pageBlocker({ url: 'https://evil.example/' }, SERVER)).not.toBeNull();
    expect(installBlocker([store(quiet), { url: 'file:///C:/app/dist/notice.html' }], SERVER)).toBeNull();
    expect(installBlocker([store(quiet), store({ ...quiet, filledFields: 2 })], SERVER)).toContain('留着内容');
    expect(installBlocker([], SERVER)).toBeNull();
  });

  it('页面里跑的探针只读 DOM：留着内容的文本框、多行框算，日期、下拉、勾选、空框不算', () => {
    class El {
      disabled = false;
      readOnly = false;
      isContentEditable = false;
      textContent = '';
    }
    class HTMLElement extends El {}
    class HTMLInputElement extends HTMLElement {
      constructor(
        public type: string,
        public value: string,
      ) {
        super();
      }
    }
    class HTMLTextAreaElement extends HTMLElement {
      constructor(public value: string) {
        super();
      }
    }
    class HTMLSelectElement extends HTMLElement {}
    const run = (fields: El[], opts: { active?: El | null; dialog?: boolean; hold?: boolean } = {}) => {
      const document = {
        activeElement: opts.active ?? null,
        querySelectorAll: () => fields,
        querySelector: (sel: string) => (sel.includes('data-hold-refresh') ? (opts.hold ? {} : null) : opts.dialog ? {} : null),
      };
      return new Function('document', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', `return ${PAGE_DRAFT_PROBE};`)(
        document,
        HTMLElement,
        HTMLInputElement,
        HTMLTextAreaElement,
        HTMLSelectElement,
      ) as unknown;
    };
    const defaultsOnly = [new HTMLInputElement('date', '2026-12-20'), new HTMLInputElement('checkbox', 'on'), new HTMLInputElement('text', '  '), new HTMLTextAreaElement('')];
    expect(run(defaultsOnly)).toEqual({ dialogOpen: false, editingField: false, filledFields: 0, held: false });
    expect(pageBlocker(store(run(defaultsOnly)), SERVER)).toBeNull();
    const readOnly = new HTMLInputElement('text', '只读');
    readOnly.readOnly = true;
    expect(run([...defaultsOnly, readOnly])).toMatchObject({ filledFields: 0 });
    const draft = [new HTMLInputElement('number', '35'), new HTMLTextAreaElement('备注')];
    expect(run(draft)).toMatchObject({ filledFields: 2 });
    expect(pageBlocker(store(run(draft)), SERVER)).toContain('留着内容');
    expect(run([], { active: new HTMLInputElement('search', '') })).toMatchObject({ editingField: true });
    expect(run([], { active: new HTMLInputElement('button', '') })).toMatchObject({ editingField: false });
    expect(run([], { dialog: true, hold: true })).toMatchObject({ dialogOpen: true, held: true });
  });
});
