// 外壳自己的自动更新（docs/STORE_APPS.md 第 4.5 节）：每 30 分钟看一次门店系统上的 /apps/windows/latest.yml（electron-builder 生成），
// 有新版就后台下载（electron-updater 核对 sha512），等这台电脑 10 分钟没人动（键盘鼠标）、各个窗口都没有没提交的内容时再静默装、装完自己重开。
// 只认 https 的门店系统：安装包没签名（AP16），http:// 下整个自动更新关掉（不查、不下、不装，退出时也不装），到下载页手动装；
// 更新器发出的每个请求只放门店系统同一个 https 源。页面本身的更新不靠这里：页面每次从门店系统打开，发版后空闲时自动刷新。
// 判断都在 core/update-timing.ts。
import { BrowserWindow, powerMonitor, session, type WebContents } from 'electron';
import { autoUpdater } from 'electron-updater';
import {
  CHECK_EVERY_MS,
  FIRST_CHECK_DELAY_MS,
  INSTALL_POLL_MS,
  PAGE_DRAFT_PROBE,
  PAGE_PROBE_TIMEOUT_MS,
  installBlocker,
  needsDraftProbe,
  readyToAskPages,
  shouldInstall,
  updateMode,
  updaterRequestAllowed,
  type PageProbe,
  type UpdateMode,
} from './core/update-timing';

const clock = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });
/** electron-updater 下载用的会话（electronHttpExecutor 的 NET_SESSION_NAME，参数照它的写） */
const UPDATER_PARTITION = 'electron-updater';

function probePage(wc: WebContents): Promise<unknown> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), PAGE_PROBE_TIMEOUT_MS)));
  const run = wc.executeJavaScript(PAGE_DRAFT_PROBE).catch(() => undefined);
  return Promise.race([run, timeout]).finally(() => clearTimeout(timer));
}

export class ShellUpdater {
  private status = '还没检查';
  private downloaded: string | null = null;
  private installing = false;
  private asking = false;
  private timers: NodeJS.Timeout[] = [];
  private origin = '';
  private mode: UpdateMode = { kind: 'off', reason: '还没设门店系统地址' };
  private guarded = false;

  constructor(private autoUpdate: () => boolean) {
    // 默认关，start() 确认是 https 门店系统才打开
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.on('checking-for-update', () => (this.status = '正在检查'));
    autoUpdater.on('update-not-available', () => (this.status = `已是最新（${clock()} 检查）`));
    autoUpdater.on('update-available', (info) => (this.status = `正在下载新版 ${info.version}`));
    autoUpdater.on('download-progress', (p) => (this.status = `正在下载新版（${Math.round(p.percent)}%）`));
    autoUpdater.on('update-downloaded', (info) => {
      this.downloaded = info.version;
      this.status = `新版 ${info.version} 已下载，等这台电脑 10 分钟没人动、页面上没有没提交的内容时自动安装（退出外壳时也会装上）`;
    });
    autoUpdater.on('error', (e) => (this.status = `检查更新失败（${clock()}）：${e.message}`));
  }

  /** 更新器的会话只放门店系统同一个 https 源（含跳转、latest.yml 里写的安装包地址）；在 app ready 以后调 */
  private guard(): void {
    if (this.guarded) return;
    this.guarded = true;
    session.fromPartition(UPDATER_PARTITION, { cache: false }).webRequest.onBeforeRequest((details, callback) => {
      const ok = updaterRequestAllowed(details.url, this.mode.kind === 'auto' ? this.origin : '');
      if (!ok) this.status = `更新请求不是门店系统的 https 地址，已拦下（${clock()}）`;
      callback({ cancel: !ok });
    });
  }

  /** 门店系统地址确认以后开始（地址变了再调一次） */
  start(origin: string): void {
    this.stop();
    this.origin = origin;
    this.mode = updateMode(origin);
    const auto = this.mode.kind === 'auto';
    autoUpdater.autoDownload = auto;
    autoUpdater.autoInstallOnAppQuit = auto;
    if (this.mode.kind === 'off') {
      this.status = this.mode.reason;
      return;
    }
    this.guard();
    autoUpdater.setFeedURL({ provider: 'generic', url: this.mode.feedUrl });
    this.timers.push(setTimeout(() => this.check(), FIRST_CHECK_DELAY_MS));
    this.timers.push(setInterval(() => this.check(), CHECK_EVERY_MS));
    this.timers.push(setInterval(() => void this.maybeInstall(), INSTALL_POLL_MS));
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** 自动查（关了自动更新就不查）；设置页「检查更新」传 manual。不是 https 门店系统时手动也不查 */
  check(manual = false): void {
    if (this.mode.kind === 'off') {
      if (manual) this.status = this.mode.reason;
      return;
    }
    if (!manual && !this.autoUpdate()) return;
    autoUpdater.checkForUpdates().catch((e: Error) => (this.status = `检查更新失败（${clock()}）：${e.message}`));
  }

  /** 电脑空闲够了，再问每个窗口有没有没提交的内容；拦着或读不到就等下一轮 */
  private async maybeInstall(): Promise<void> {
    const base = { downloaded: this.downloaded, autoUpdate: this.autoUpdate(), installing: this.installing, idleSeconds: powerMonitor.getSystemIdleTime() };
    if (this.asking || !readyToAskPages(base)) return;
    this.asking = true;
    try {
      const pages: PageProbe[] = await Promise.all(
        BrowserWindow.getAllWindows()
          .filter((w) => !w.isDestroyed())
          .map(async (w) => {
            const url = w.webContents.getURL();
            return { url, result: needsDraftProbe(url, this.origin) ? await probePage(w.webContents) : undefined };
          }),
      );
      const pageBlocker = installBlocker(pages, this.origin);
      // 问的这几秒里有人动了也不装
      const now = { downloaded: this.downloaded, autoUpdate: this.autoUpdate(), installing: this.installing, idleSeconds: powerMonitor.getSystemIdleTime() };
      if (shouldInstall({ ...now, pageBlocker })) this.installNow();
      else if (pageBlocker && this.downloaded) this.status = `新版 ${this.downloaded} 已下载，先不装：${pageBlocker}（${clock()}），过一会儿再看`;
    } finally {
      this.asking = false;
    }
  }

  /** 设置页「立即安装」（人点的）与自动安装都走这里 */
  installNow(): void {
    if (this.mode.kind === 'off' || !this.downloaded || this.installing) return;
    this.installing = true;
    this.status = `正在安装新版 ${this.downloaded}`;
    // 静默安装、装完重开
    autoUpdater.quitAndInstall(true, true);
  }

  text(): string {
    return this.status;
  }

  pending(): string | null {
    return this.mode.kind === 'off' ? null : this.downloaded;
  }
}
