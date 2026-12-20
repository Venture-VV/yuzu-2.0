// 外壳自动更新的时机（店主 2026-12-20：「不要每次更新还要人手动点」；docs/STORE_APPS.md 第 4 节）：
// 每 30 分钟查一次；新版下好后，等这台电脑连续 10 分钟没人碰键盘鼠标再静默安装、装完自己重开，不打断正在收银的人。
// 关了「自动更新」就不查也不装（设置页可手动查）；退出外壳时下好的新版也会装上（electron-updater 的 autoInstallOnAppQuit）。

export const FIRST_CHECK_DELAY_MS = 30_000;
export const CHECK_EVERY_MS = 30 * 60_000;
export const INSTALL_POLL_MS = 60_000;
export const IDLE_BEFORE_INSTALL_S = 10 * 60;

export interface InstallState {
  /** 下好的新版本号；没下好为 null */
  downloaded: string | null;
  autoUpdate: boolean;
  /** 系统空闲秒数（electron 的 powerMonitor.getSystemIdleTime） */
  idleSeconds: number;
  /** 正在装（quitAndInstall 已调过）就不再调 */
  installing: boolean;
}

export function shouldInstall(s: InstallState): boolean {
  return s.downloaded !== null && s.autoUpdate && !s.installing && s.idleSeconds >= IDLE_BEFORE_INSTALL_S;
}

/** 门店系统上的更新目录（electron-updater 的 generic 源，latest.yml 与安装包放在这里） */
export const updateFeedUrl = (origin: string) => `${origin.replace(/\/+$/, '')}/apps/windows/`;
