// 外壳自己的自动更新（docs/STORE_APPS.md 第 4 节）：每 30 分钟看一次门店系统上的 /apps/windows/latest.yml（electron-builder 生成），
// 有新版就后台下载（electron-updater 核对 sha512），等这台电脑 10 分钟没人动（键盘鼠标）再静默装、装完自己重开。不用人点。
// 页面本身的更新不靠这里：页面每次从门店系统打开，发版后空闲时自动刷新。时机的判断在 core/update-timing.ts。
import { powerMonitor } from 'electron';
import { autoUpdater } from 'electron-updater';
import { CHECK_EVERY_MS, FIRST_CHECK_DELAY_MS, INSTALL_POLL_MS, shouldInstall, updateFeedUrl } from './core/update-timing';

const clock = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });

export class ShellUpdater {
  private status = '还没检查';
  private downloaded: string | null = null;
  private installing = false;
  private timers: NodeJS.Timeout[] = [];
  private origin = '';

  constructor(private autoUpdate: () => boolean) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.on('checking-for-update', () => (this.status = '正在检查'));
    autoUpdater.on('update-not-available', () => (this.status = `已是最新（${clock()} 检查）`));
    autoUpdater.on('update-available', (info) => (this.status = `正在下载新版 ${info.version}`));
    autoUpdater.on('download-progress', (p) => (this.status = `正在下载新版（${Math.round(p.percent)}%）`));
    autoUpdater.on('update-downloaded', (info) => {
      this.downloaded = info.version;
      this.status = `新版 ${info.version} 已下载，等这台电脑 10 分钟没人动时自动安装（退出外壳时也会装上）`;
    });
    autoUpdater.on('error', (e) => (this.status = `检查更新失败（${clock()}）：${e.message}`));
  }

  /** 门店系统地址确认以后开始（地址变了再调一次） */
  start(origin: string): void {
    this.stop();
    this.origin = origin;
    if (!origin) return;
    autoUpdater.setFeedURL({ provider: 'generic', url: updateFeedUrl(origin) });
    this.timers.push(setTimeout(() => this.check(), FIRST_CHECK_DELAY_MS));
    this.timers.push(setInterval(() => this.check(), CHECK_EVERY_MS));
    this.timers.push(
      setInterval(() => {
        if (shouldInstall({ downloaded: this.downloaded, autoUpdate: this.autoUpdate(), installing: this.installing, idleSeconds: powerMonitor.getSystemIdleTime() })) this.installNow();
      }, INSTALL_POLL_MS),
    );
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }

  /** 自动查（关了自动更新就不查）；设置页「检查更新」传 manual */
  check(manual = false): void {
    if (!this.origin || (!manual && !this.autoUpdate())) return;
    autoUpdater.checkForUpdates().catch((e: Error) => (this.status = `检查更新失败（${clock()}）：${e.message}`));
  }

  installNow(): void {
    if (!this.downloaded || this.installing) return;
    this.installing = true;
    this.status = `正在安装新版 ${this.downloaded}`;
    // 静默安装、装完重开
    autoUpdater.quitAndInstall(true, true);
  }

  text(): string {
    return this.status;
  }

  pending(): string | null {
    return this.downloaded;
  }
}
