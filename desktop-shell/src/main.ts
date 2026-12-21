// 柚子门店 Windows 外壳（店主 2026-12-20，docs/STORE_APPS.md 第 4 节）：一个开着门店系统页面的窗口，外加页面在浏览器里做不到的几件事——
// 本机设备服务（串口读卡器的卡号经 ws://127.0.0.1:17890 交给页面）、USB 打印中转、开机自启、外壳自己静默更新。
// 页面照旧从门店系统打开（不打包页面），发版后页面自己空闲刷新；外壳只在门店系统的源上放行页面与摄像头。
import { app, BrowserWindow, dialog, ipcMain, Menu, net, session, shell, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startLocalBridge, type LocalBridge } from '../../src/server/devices/local-bridge';
import { loadConfig, saveConfig } from './config';
import { validateSettings, type ShellConfig } from './core/config';
import { checkInstance, describePing, instanceLabel, isCountedInstance, parsePing, type PingInfo } from './core/instance';
import { allowPermission, allowPermissionCheck, classifyPopup, classifyUrl, originOf, userAgentWith } from './core/policy';
import { PrintRelaySupervisor } from './relay';
import { SerialReaders } from './serial';
import { ShellUpdater } from './updater';

const VERSION = app.getVersion();
const DIST = __dirname;
const RETRY_MS = 5_000;
const BRIDGE_RETRY_MS = 15_000;
const PING_TIMEOUT_MS = 8_000;

let cfg: ShellConfig = loadConfig();
let mainWin: BrowserWindow | null = null;
let setupWin: BrowserWindow | null = null;
let bridge: LocalBridge | null = null;
let bridgeError = '';
let bridgeRetry: NodeJS.Timeout | null = null;
let readers: SerialReaders | null = null;
let retryTimer: NodeJS.Timeout | null = null;
let lastPing: PingInfo | null = null;
let lastProblem = '';

const relay = new PrintRelaySupervisor(app.isPackaged ? process.resourcesPath : join(DIST, '..', 'build-res'));
const updater = new ShellUpdater(() => cfg.autoUpdate);

// UA 后缀：门店系统日志与页面能认出外壳（与安卓「柚子门店」的 YuzuStore/<版本> 同一写法）
app.userAgentFallback = userAgentWith(app.userAgentFallback, VERSION);

// ── 打开门店系统：先核对实例，对得上才进 ──

type PingResult = { ok: true; ping: PingInfo } | { ok: false; reason: string };

async function ping(origin: string): Promise<PingResult> {
  try {
    const res = await net.fetch(`${origin}/api/ping`, { cache: 'no-store', signal: AbortSignal.timeout(PING_TIMEOUT_MS) });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return parsePing(res.status, body);
  } catch (e) {
    return { ok: false, reason: `连不上 ${origin}：${(e as Error).message}` };
  }
}

function notice(kind: 'connecting' | 'offline' | 'mismatch' | 'setup', message = ''): void {
  if (!mainWin) return;
  lastProblem = kind === 'connecting' ? '' : message;
  void mainWin.loadFile(join(DIST, 'notice.html'), { query: { kind, message, server: cfg.server, retry: String(RETRY_MS / 1000) } });
}

function scheduleRetry(): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void openStore(), RETRY_MS);
}

async function openStore(): Promise<void> {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  if (!mainWin) return;
  if (!cfg.server || !cfg.instance) {
    notice('setup');
    openSetup();
    return;
  }
  const r = await ping(cfg.server);
  if (!r.ok) {
    notice('offline', r.reason);
    scheduleRetry();
    return;
  }
  lastPing = r.ping;
  const v = checkInstance(cfg.server, cfg.instance, r.ping);
  if (v.kind === 'mismatch') {
    // 不自动重试：要人到设置里重新核对
    notice('mismatch', v.message);
    return;
  }
  lastProblem = '';
  void mainWin.loadURL(`${cfg.server}/`);
}

function createMainWindow(): void {
  mainWin = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 640,
    title: '柚子门店',
    backgroundColor: '#F6F3EC',
    autoHideMenuBar: true,
    fullscreen: cfg.fullscreen,
    show: false,
    webPreferences: { preload: join(DIST, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  mainWin.once('ready-to-show', () => {
    if (!cfg.fullscreen) mainWin?.maximize();
    mainWin?.show();
  });
  mainWin.on('closed', () => {
    mainWin = null;
    setupWin?.close();
  });
  const wc = mainWin.webContents;
  // 主页面导航失败（断网、服务器没开）→ 离线页，每 5 秒重试；用户自己取消（-3）不算
  wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || url.startsWith('file:')) return;
    notice('offline', `打不开 ${url}：${desc}（${code}）`);
    scheduleRetry();
  });
  wc.on('render-process-gone', (_e, details) => {
    if (details.reason !== 'clean-exit') setTimeout(() => void openStore(), 1000);
  });
  // 不作数的实例在窗口标题上标出来
  mainWin.on('page-title-updated', (e, title) => {
    if (!cfg.instance || isCountedInstance(cfg.instance)) return;
    e.preventDefault();
    mainWin?.setTitle(`${title}（${instanceLabel(cfg.instance)}）`);
  });
  notice('connecting');
  void openStore();
}

// ── 所有窗口：只在门店源里开；外链交系统浏览器 ──

function guardContents(wc: WebContents): void {
  wc.setWindowOpenHandler(({ url }) => {
    const kind = classifyPopup(url, wc.getURL(), cfg.server);
    if (kind === 'inside') {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { autoHideMenuBar: true, backgroundColor: '#F6F3EC', webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, preload: undefined } },
      };
    }
    if (kind === 'external') void shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    const kind = classifyUrl(url, cfg.server);
    if (kind === 'inside') return;
    e.preventDefault();
    if (kind === 'external') void shell.openExternal(url);
  });
  wc.on('will-attach-webview', (e) => e.preventDefault());
}

function setupPermissions(): void {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? (details.mediaTypes as string[] | undefined) : undefined;
    callback(allowPermission(permission, details.requestingUrl || wc.getURL(), cfg.server, mediaTypes));
  });
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => allowPermissionCheck(permission, requestingOrigin, cfg.server, details.mediaType));
  ses.setDevicePermissionHandler(() => false);
  ses.setUserAgent(app.userAgentFallback);
}

// ── 设置窗口 ──

function openSetup(): void {
  if (setupWin) {
    setupWin.focus();
    return;
  }
  setupWin = new BrowserWindow({
    width: 760,
    height: 860,
    title: '柚子门店 · 设置',
    parent: mainWin ?? undefined,
    autoHideMenuBar: true,
    backgroundColor: '#F6F3EC',
    webPreferences: { preload: join(DIST, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  setupWin.removeMenu();
  setupWin.on('closed', () => (setupWin = null));
  void setupWin.loadFile(join(DIST, 'setup.html'));
}

// ── 本机设备服务、串口读卡、打印中转、更新：设置变了按需重开 ──

async function startBridge(): Promise<void> {
  if (bridgeRetry) clearTimeout(bridgeRetry);
  bridgeRetry = null;
  const old = bridge;
  bridge = null;
  await old?.close();
  bridgeError = '';
  if (!cfg.server) return;
  try {
    bridge = await startLocalBridge({
      port: cfg.bridgePort,
      origin: cfg.server,
      terminal: cfg.terminal,
      version: VERSION,
      devices: () => readers?.devices() ?? [],
    });
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    bridgeError = err.code === 'EADDRINUSE' ? `端口 ${cfg.bridgePort} 被占用（是不是开着别的设备服务或模拟桥？）${BRIDGE_RETRY_MS / 1000} 秒后再试` : `本机设备服务没起来：${err.message}`;
    bridgeRetry = setTimeout(() => void startBridge(), BRIDGE_RETRY_MS);
  }
}

function startReaders(): void {
  readers?.stop();
  readers = new SerialReaders(cfg, {
    onCard: (key, cardNo) => bridge?.sendCard(key, cardNo),
    onStatus: (key, online) => bridge?.sendStatus(key, online ? 'online' : 'offline', online ? undefined : 'DEVICE_OFFLINE'),
  });
  readers.start();
}

function applyLoginItem(): void {
  if (process.platform !== 'win32' || !app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: cfg.autostart, path: process.execPath });
}

const changed = (prev: ShellConfig | null, keys: (keyof ShellConfig)[]) => !prev || keys.some((k) => prev[k] !== cfg[k]);

async function applyServices(prev: ShellConfig | null): Promise<void> {
  if (changed(prev, ['server', 'terminal', 'bridgePort'])) await startBridge();
  if (changed(prev, ['serialPath', 'baud', 'cardFormat', 'readerKey'])) startReaders();
  if (changed(prev, ['relayMap', 'relayAllow'])) relay.start(cfg.relayMap, cfg.relayAllow);
  if (changed(prev, ['server']) && app.isPackaged) updater.start(cfg.server);
  if (changed(prev, ['autostart'])) applyLoginItem();
  if (prev && prev.fullscreen !== cfg.fullscreen) mainWin?.setFullScreen(cfg.fullscreen);
}

// ── 设置页的 IPC：只认外壳自己的页面（dist 里的 file://），门店页面拿不到 ──

function trusted(e: IpcMainInvokeEvent): boolean {
  const url = e.senderFrame?.url ?? '';
  if (!url.startsWith('file:')) return false;
  try {
    return fileURLToPath(url).startsWith(DIST);
  } catch {
    return false;
  }
}

function handle(channel: string, fn: (...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (e, ...args) => {
    if (!trusted(e)) throw new Error('不接受这个页面的请求');
    return fn(...args);
  });
}

function state() {
  return {
    config: cfg,
    version: VERSION,
    packaged: app.isPackaged,
    platform: process.platform,
    instanceLabel: cfg.instance ? instanceLabel(cfg.instance) : '',
    counted: isCountedInstance(cfg.instance),
    serverVersion: lastPing ? describePing(cfg.server, lastPing).version : '',
    problem: lastProblem,
    bridge: { running: bridge !== null, port: bridge?.port ?? cfg.bridgePort, clients: bridge?.clients() ?? 0, error: bridgeError, lastRejected: bridge?.lastRejected() ?? '' },
    serial: readers?.summary() ?? '',
    relay: { running: relay.running(), log: relay.log() },
    update: { status: updater.text(), pending: updater.pending() },
  };
}

function registerIpc(): void {
  handle('shell:state', () => state());
  handle('shell:probe', async (raw) => {
    const origin = originOf(String(raw ?? '').includes('://') ? String(raw) : `https://${String(raw ?? '').trim()}`);
    if (!origin) return { ok: false, reason: '地址写成 https://门店域名' };
    const r = await ping(origin);
    if (!r.ok) return { ok: false, reason: r.reason };
    return { ok: true, origin, instance: r.ping.instance, ...describePing(origin, r.ping) };
  });
  // 确认实例：再读一次，与人看到的一致才记下（中间换了服就不记）
  handle('shell:confirmServer', async (rawOrigin, rawInstance) => {
    const origin = originOf(String(rawOrigin ?? ''));
    const instance = String(rawInstance ?? '');
    if (!origin || !instance) return { ok: false, reason: '先核对地址' };
    const r = await ping(origin);
    if (!r.ok) return { ok: false, reason: r.reason };
    if (r.ping.instance !== instance) return { ok: false, reason: `刚才看到的是「${instanceLabel(instance)}」，现在回的是「${instanceLabel(r.ping.instance)}」，请重新核对` };
    const prev = cfg;
    cfg = { ...cfg, server: origin, instance };
    saveConfig(cfg);
    await applyServices(prev);
    void openStore();
    return { ok: true };
  });
  handle('shell:save', async (input) => {
    const r = validateSettings((input ?? {}) as Record<string, unknown>, cfg);
    if (!r.ok) return r;
    const prev = cfg;
    cfg = r.config;
    saveConfig(cfg);
    await applyServices(prev);
    return { ok: true };
  });
  handle('shell:serialPorts', () => SerialReaders.listPorts());
  handle('shell:printers', () => relay.listPrinters());
  handle('shell:checkUpdate', () => {
    updater.check(true);
    return true;
  });
  handle('shell:installUpdate', () => {
    updater.installNow();
    return true;
  });
  handle('shell:retry', () => {
    void openStore();
    return true;
  });
  handle('shell:openSetup', () => {
    openSetup();
    return true;
  });
  handle('shell:closeSetup', () => {
    setupWin?.close();
    return true;
  });
}

// ── 菜单（Alt 显示；全屏时 F11 退出） ──

function buildMenu(): void {
  const reload = () => {
    const url = mainWin?.webContents.getURL() ?? '';
    if (!url || url.startsWith('file:')) void openStore();
    else mainWin?.webContents.reload();
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: '柚子门店',
        submenu: [
          { label: '刷新', accelerator: 'F5', click: reload },
          { label: '刷新', accelerator: 'CmdOrCtrl+R', visible: false, click: reload },
          { label: '强制刷新（不用缓存）', accelerator: 'CmdOrCtrl+Shift+R', click: () => mainWin?.webContents.reloadIgnoringCache() },
          { type: 'separator' },
          { label: '设置…', accelerator: 'CmdOrCtrl+,', click: openSetup },
          { label: '全屏', accelerator: 'F11', click: () => mainWin?.setFullScreen(!mainWin.isFullScreen()) },
          { type: 'separator' },
          {
            label: '关于',
            click: () =>
              void dialog.showMessageBox({
                type: 'info',
                title: '柚子门店',
                message: `柚子门店 ${VERSION}`,
                detail: [cfg.server || '还没设门店系统地址', cfg.instance ? `实例：${instanceLabel(cfg.instance)}（${cfg.instance}）` : '', `外壳更新：${updater.text()}`].filter(Boolean).join('\n'),
              }),
          },
          { label: '开发者工具', accelerator: 'CmdOrCtrl+Shift+I', click: () => BrowserWindow.getFocusedWindow()?.webContents.toggleDevTools() },
          { type: 'separator' },
          { label: '退出', role: 'quit' },
        ],
      },
      {
        label: '编辑',
        submenu: [
          { label: '撤销', role: 'undo' },
          { label: '重做', role: 'redo' },
          { type: 'separator' },
          { label: '剪切', role: 'cut' },
          { label: '复制', role: 'copy' },
          { label: '粘贴', role: 'paste' },
          { label: '全选', role: 'selectAll' },
        ],
      },
      {
        label: '显示',
        submenu: [
          { label: '放大', role: 'zoomIn', accelerator: 'CmdOrCtrl+=' },
          { label: '缩小', role: 'zoomOut' },
          { label: '原始大小', role: 'resetZoom' },
        ],
      },
    ]),
  );
}

// ── 启动 ──

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWin) return;
    if (mainWin.isMinimized()) mainWin.restore();
    mainWin.focus();
  });
  app.on('web-contents-created', (_e, wc) => guardContents(wc));
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    relay.stop();
    readers?.stop();
    updater.stop();
    void bridge?.close();
  });
  void app.whenReady().then(async () => {
    setupPermissions();
    registerIpc();
    buildMenu();
    await applyServices(null);
    createMainWindow();
  });
}
