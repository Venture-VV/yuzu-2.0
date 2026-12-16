// 系统版本更新实时同步（docs/STAFF_MP.md）：
//   · 小程序包层：调用 wx.getUpdateManager() 自动检查新版本、下载完成弹窗提示并立即重启应用更新；
//   · 门店系统层：跟踪服务端 build（version + commit），一旦检测到系统发布新版本，立即清掉本地业务缓存、
//     广播版本同步事件让在场页面重拉最新开关/入口/数据，并同步触发一次小程序包更新检查。

import type { InstanceKind } from '../../../src/shared/instance';

export interface ServerBuildInfo {
  version: string;
  commit: string;
  instance?: InstanceKind | string;
}

export interface BuildSyncResult {
  changed: boolean;
  previous: string | null;
  current: string;
  version: string;
  commit: string;
}

const LAST_BUILD_KEY = 'wcp_server_build';
/** 系统版本更新时需要清掉的本地业务缓存，避免旧缓存与新版本口径错位 */
const STALE_ON_BUILD_KEYS = ['wcp_learn_folders', 'wcp_learn_recent', 'wcp_academy_home'];
const UPDATE_CHECK_COOLDOWN_MS = 60000;

let lastRecordedSig: string | null = null;
let lastUpdateCheckAt = 0;
let updateManagerBound = false;
const buildListeners: ((info: BuildSyncResult) => void)[] = [];

export function buildSignature(build: { version?: string; commit?: string } | null | undefined): string {
  const version = (build && typeof build.version === 'string' ? build.version : '').trim();
  if (!version) return '';
  const commit = (build && typeof build.commit === 'string' ? build.commit : '').trim();
  return commit ? `${version}@${commit}` : version;
}

/**
 * 「我的 → 关于」展示的小程序版本号（店主 2026-12-16：版本号同步系统更新）：
 *   · 体验版/正式版已按系统版本号上传时直接展示 wx 返回的包版本号（如 v8.5.3）；
 *   · 开发者工具开发版 wx 版本为空时，跟随当前已连接的门店系统版本号标注「开发版」。
 */
export function displayAppVersion(wxVersion: string, serverVersion: string): string {
  const wxv = (wxVersion || '').trim();
  if (wxv) return wxv.startsWith('v') ? wxv : `v${wxv}`;
  const sv = (serverVersion || '').trim().replace(/^v/, '');
  return sv ? `v${sv}（开发版）` : '开发版';
}

function readStoredBuild(): string | null {
  try {
    const v = wx.getStorageSync(LAST_BUILD_KEY) as string;
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}

function writeStoredBuild(sig: string): void {
  try {
    wx.setStorageSync(LAST_BUILD_KEY, sig);
  } catch {
    // 存不了只影响下次冷启动对比
  }
}

function clearStaleCaches(): void {
  for (const key of STALE_ON_BUILD_KEYS) {
    try {
      wx.removeStorageSync(key);
    } catch {
      // 忽略清理失败
    }
  }
}

/** 订阅门店系统版本更新事件（当服务端发布新版本或新提交时立即通知当前页面重刷） */
export function watchBuild(fn: (info: BuildSyncResult) => void): () => void {
  buildListeners.push(fn);
  return () => {
    const i = buildListeners.indexOf(fn);
    if (i >= 0) buildListeners.splice(i, 1);
  };
}

/** 当前手机记录到的服务端版本签名（仅展示/诊断用） */
export function lastServerBuild(): string | null {
  if (!lastRecordedSig) lastRecordedSig = readStoredBuild();
  return lastRecordedSig;
}

/**
 * 核对服务端 build 是否有更新：
 *   · 首次记录静默写入；
 *   · 一旦 version 或 commit 变化，清掉过期缓存、通知所有监听页面立刻同步、并触发小程序包检查。
 */
export function syncServerBuild(build: ServerBuildInfo | null | undefined, opts: { silent?: boolean } = {}): BuildSyncResult | null {
  const current = buildSignature(build);
  if (!current || !build) return null;
  const previous = lastRecordedSig ?? readStoredBuild();
  lastRecordedSig = current;
  writeStoredBuild(current);
  const changed = !!previous && previous !== current;
  const result: BuildSyncResult = {
    changed,
    previous,
    current,
    version: build.version,
    commit: build.commit || '',
  };
  if (changed) {
    clearStaleCaches();
    for (const fn of buildListeners.slice()) {
      try {
        fn(result);
      } catch {
        // 单个页面监听报错不挡其他页面同步
      }
    }
    checkMiniProgramUpdate(false);
    if (!opts.silent && typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
      try {
        wx.showToast({ title: `已同步系统 v${build.version}`, icon: 'none', duration: 1800 });
      } catch {
        // 非真机/单测环境无 showToast 时忽略
      }
    }
  }
  return result;
}

/**
 * 检查小程序代码包是否有新版本（wx.getUpdateManager）：
 *   · 自动触发时按 60 秒节流；手动点击「检查更新」传 manual=true 会给出明确提示。
 */
export function checkMiniProgramUpdate(manual = false): boolean {
  if (typeof wx === 'undefined' || typeof wx.getUpdateManager !== 'function') {
    if (manual && typeof wx !== 'undefined' && typeof wx.showToast === 'function') {
      wx.showToast({ title: '当前微信版本暂不支持自动检查更新', icon: 'none' });
    }
    return false;
  }
  const now = Date.now();
  if (!manual && now - lastUpdateCheckAt < UPDATE_CHECK_COOLDOWN_MS) return false;
  lastUpdateCheckAt = now;

  let manager: WechatMiniprogram.UpdateManager;
  try {
    manager = wx.getUpdateManager();
  } catch {
    return false;
  }
  if (!updateManagerBound || manual) {
    updateManagerBound = true;
    manager.onCheckForUpdate((res) => {
      if (manual && !res.hasUpdate && typeof wx.showToast === 'function') {
        wx.showToast({ title: '当前已是最新小程序版本', icon: 'none' });
      }
    });
    manager.onUpdateReady(() => {
      if (typeof wx.showModal === 'function') {
        wx.showModal({
          title: '发现新版本',
          content: '汤崎 WCP 员工小程序已随系统发布新版本，点击立即重启并同步至最新版。',
          confirmText: '立即更新',
          showCancel: false,
          success: () => manager.applyUpdate(),
        });
      } else {
        manager.applyUpdate();
      }
    });
    manager.onUpdateFailed(() => {
      if (manual && typeof wx.showToast === 'function') {
        wx.showToast({ title: '新版本下载失败，请稍后重试', icon: 'none' });
      }
    });
  }
  return true;
}

/** 仅单元测试用：重置模块内状态 */
export function resetVersionStateForTest(): void {
  lastRecordedSig = null;
  lastUpdateCheckAt = 0;
  updateManagerBound = false;
  buildListeners.length = 0;
}
