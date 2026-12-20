// 外壳自动更新的时机（店主 2026-12-20：「不要每次更新还要人手动点」；docs/STORE_APPS.md 第 4.5 节）：
// 每 30 分钟查一次；新版下好后，等这台电脑连续 10 分钟没人碰键盘鼠标、页面上也没有没提交的内容时再静默安装、装完自己重开，不打断正在收银的人。
// 关了「自动更新」就不查也不装（设置页可手动查）；退出外壳时下好的新版也会装上（electron-updater 的 autoInstallOnAppQuit）。
// 安装包没签名（AP16），所以只认 https 的门店系统自动更新：http:// 地址（门店局域网）同网段的人能换掉 latest.yml 和安装包，
// 外壳会静默装上别人的程序（PR #903 审查安全 P1），那时整个自动更新关掉，到下载页手动装。

export const FIRST_CHECK_DELAY_MS = 30_000;
export const CHECK_EVERY_MS = 30 * 60_000;
export const INSTALL_POLL_MS = 60_000;
export const IDLE_BEFORE_INSTALL_S = 10 * 60;
/** 问页面有没有没提交的内容最多等多久（毫秒）；超时按「读不到」算，不装 */
export const PAGE_PROBE_TIMEOUT_MS = 5_000;

/** 门店系统上的更新目录（electron-updater 的 generic 源，latest.yml 与安装包放在这里） */
export const updateFeedUrl = (origin: string) => `${origin.replace(/\/+$/, '')}/apps/windows/`;

function httpsOrigin(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u.origin.toLowerCase() : null;
  } catch {
    return null;
  }
}

export type UpdateMode = { kind: 'auto'; feedUrl: string } | { kind: 'off'; reason: string };

/** 这个门店系统地址能不能自动更新外壳：只有 https 才查、才下、才装；别的（http://、没设、写错）整个关掉 */
export function updateMode(origin: string): UpdateMode {
  if (!origin) return { kind: 'off', reason: '还没设门店系统地址' };
  const o = httpsOrigin(origin);
  if (!o) {
    return {
      kind: 'off',
      reason: '门店系统不是 https 地址，外壳不自动更新（安装包没签名，局域网里可能被人换包）；新版请到门店系统下载页手动下载安装',
    };
  }
  const feedUrl = updateFeedUrl(o);
  // 更新目录必须与门店系统同源（防地址拼出别的站）
  if (httpsOrigin(feedUrl) !== o) return { kind: 'off', reason: '更新地址与门店系统不同源，不自动更新' };
  return { kind: 'auto', feedUrl };
}

/** electron-updater 发出的每个请求（含跳转后的、latest.yml 里写的安装包地址）：只放门店系统同一个 https 源 */
export function updaterRequestAllowed(url: string, origin: string): boolean {
  const o = httpsOrigin(origin);
  return o !== null && httpsOrigin(url) === o;
}

export interface InstallState {
  /** 下好的新版本号；没下好为 null */
  downloaded: string | null;
  autoUpdate: boolean;
  /** 系统空闲秒数（electron 的 powerMonitor.getSystemIdleTime） */
  idleSeconds: number;
  /** 正在装（quitAndInstall 已调过）就不再调 */
  installing: boolean;
}

/** 电脑这边够不够条件（够了再去问页面） */
export function readyToAskPages(s: InstallState): boolean {
  return s.downloaded !== null && s.autoUpdate && !s.installing && s.idleSeconds >= IDLE_BEFORE_INSTALL_S;
}

/** 自动装：电脑够条件，且每个窗口都确认没有没提交的内容（pageBlocker 为 null）；读不到也不装 */
export function shouldInstall(s: InstallState & { pageBlocker: string | null }): boolean {
  return readyToAskPages(s) && s.pageBlocker === null;
}

// ── 问页面：有没有没提交的内容 ──
// 判断照页面自己的空闲自动刷新（src/client/lib/autoRefresh.ts 的 refreshBlocker，docs/STORE_APPS.md 第 5 节）能从页面上看到的几条：
// 打开的窗口、光标在输入框里、留着内容的输入框、[data-hold-refresh]。「正在发出去的写请求」页面外读不到，
// 电脑已 10 分钟没人动，且「结果待确认」的操作发出前已存进本机，重开后照旧查回。
// 页面没有给外壳的接口，只读 DOM，不改页面。

export interface PageDraftState {
  dialogOpen: boolean;
  editingField: boolean;
  /** 留着内容的输入框个数（文本、数字、多行、可编辑区；日期、下拉、勾选不算，它们常有默认值） */
  filledFields: number;
  held: boolean;
}

/** 在页面里跑（webContents.executeJavaScript），只读 DOM，返回 PageDraftState */
export const PAGE_DRAFT_PROBE = `(() => {
  const TEXT = ['', 'text', 'search', 'tel', 'email', 'url', 'number', 'password'];
  const editable = (el) => {
    if (!el) return false;
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return !el.disabled;
    if (el instanceof HTMLInputElement) return !el.disabled && !el.readOnly && !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file', 'hidden', 'image'].includes(el.type);
    return el instanceof HTMLElement && el.isContentEditable;
  };
  let filled = 0;
  for (const el of document.querySelectorAll('input, textarea, [contenteditable]')) {
    if (el instanceof HTMLInputElement) { if (!el.disabled && !el.readOnly && TEXT.includes(el.type) && el.value.trim() !== '') filled++; }
    else if (el instanceof HTMLTextAreaElement) { if (!el.disabled && el.value.trim() !== '') filled++; }
    else if (el instanceof HTMLElement && el.isContentEditable && (el.textContent || '').trim() !== '') filled++;
  }
  return {
    dialogOpen: document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open]') !== null,
    editingField: editable(document.activeElement),
    filledFields: filled,
    held: document.querySelector('[data-hold-refresh]') !== null,
  };
})()`;

function parseDraftState(raw: unknown): PageDraftState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.dialogOpen !== 'boolean' || typeof r.editingField !== 'boolean' || typeof r.held !== 'boolean') return null;
  if (typeof r.filledFields !== 'number' || !Number.isInteger(r.filledFields) || r.filledFields < 0) return null;
  return { dialogOpen: r.dialogOpen, editingField: r.editingField, filledFields: r.filledFields, held: r.held };
}

export interface PageProbe {
  /** 窗口当前地址 */
  url: string;
  /** PAGE_DRAFT_PROBE 的结果；没问（外壳自己的页面）、出错或超时为 undefined */
  result?: unknown;
}

/** 外壳自己的页面：离线 / 拦截页（notice.html）可以装；设置窗口开着不装（可能正在填） */
export const isShellNoticePage = (url: string) => /^file:.*\/notice\.html(?:[?#].*)?$/i.test(url);

/** 门店系统的页面要问（同源才问）；外壳自己的 file: 页面与空白页不问 */
export function needsDraftProbe(url: string, server: string): boolean {
  const o = server ? safeOrigin(server) : null;
  return o !== null && safeOrigin(url) === o;
}

function safeOrigin(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** 一个窗口能不能现在被关掉装更新：能返回 null，不能返回原因（显示在设置页的更新状态里） */
export function pageBlocker(p: PageProbe, server: string): string | null {
  if (p.url === '' || p.url === 'about:blank') return null;
  if (p.url.startsWith('file:')) return isShellNoticePage(p.url) ? null : '设置窗口开着';
  if (!needsDraftProbe(p.url, server)) return '有不在门店系统的页面开着';
  const s = parseDraftState(p.result);
  if (!s) return '读不到页面状态';
  if (s.dialogOpen) return '页面上有打开的窗口';
  if (s.editingField) return '光标在输入框里';
  if (s.filledFields > 0) return '页面上有留着内容的输入框';
  if (s.held) return '页面要求先别刷新';
  return null;
}

/** 所有窗口里第一个拦着的原因；都能关返回 null */
export function installBlocker(pages: PageProbe[], server: string): string | null {
  for (const p of pages) {
    const b = pageBlocker(p, server);
    if (b) return b;
  }
  return null;
}
