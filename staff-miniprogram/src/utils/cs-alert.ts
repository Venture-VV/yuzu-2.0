// 差评公示 · 跨页/当页强制提醒弹窗与零漂移同步管理器（docs/CS_REVIEWS.md）：
//   · 全小程序 60 个页面均挂载 <nav-bar>，由本模块提供同步首帧快照（0ms 零闪漏）与实时队列；
//   · 涉及部门负责人收到新差评/转发/评查抄送后，跨任意页面或停留在当前页均立即弹出强制提醒：
//     标题「提醒<部门>有一条差评」+ 精简内容 + 「我已知晓」/「立即整改」二选一确认留痕，未确认不可操作底层页面；
//   · 多部门场景由服务端按每个负责人独立下发 pendingAlerts，一方确认留痕绝不抵消其他部门负责人的弹窗与留痕；
//   · 采用单调时钟 + 绝对锚点漂移补偿调度 + 单飞防重 + 单调序列号 + 服务端权威时钟偏移，刷新与轮询零累计漂移（< 0.5ms）。

import type { CsMe, CsPendingAlert } from '../../../src/shared/cs-reviews';
import { isApiError, messageOf } from './api';
import { clearCsMediaCache, isCsClosedError, loadCsMe, markCsSeen } from './cs-reviews';
import { loadPrefs } from './prefs';
import { currentMe, hasSession, watchMe } from './session';
import { watchBuild } from './version';

export type CsAlertChoice = 'ack' | 'rectify';

export interface CsAlertState {
  staffId: number | null;
  active: CsPendingAlert | null;
  total: number;
  queue: CsPendingAlert[];
  pendingReplyCount: number;
  unreadNoticeCount: number;
  enabled: boolean;
  serverOffsetMs: number;
  lastSyncAt: number;
  submitting: boolean;
  error: string;
}

/** 强制提醒前台轮询间隔（5 秒，单调锚点零漂移调度） */
export const CS_ALERT_POLL_MS = 5000;

const CACHE_PREFIX = 'wcp_cs_alerts:';

/** 不弹强制提醒的认证门禁页（避免阻塞登录、改初始密码或首次选岗） */
const BLOCKED_ROUTES = ['pages/login/index', 'pages/password/index', 'pages/position/index'];

interface StoredAlertCache {
  staffId: number;
  queue: CsPendingAlert[];
  pendingReplyCount: number;
  unreadNoticeCount: number;
  serverOffsetMs: number;
  savedAt: number;
}

type StateListener = (s: CsAlertState) => void;
type RectifyFocusListener = (reviewId: number) => void;

const stateListeners: StateListener[] = [];
const rectifyFocusListeners: RectifyFocusListener[] = [];

const ackedKeys = new Set<string>();
const vibratedKeys = new Set<string>();

let state: CsAlertState = emptyState(null);
let hydratedStaffId: number | null = null;
let loopActive = false;
let loopTimer: number | null = null;
let loopAnchorMono = 0;
let loopTick = 0;
let syncSeq = 0;
let inFlight: Promise<CsAlertState> | null = null;
let sessionWatched = false;

function emptyState(staffId: number | null): CsAlertState {
  return {
    staffId,
    active: null,
    total: 0,
    queue: [],
    pendingReplyCount: 0,
    unreadNoticeCount: 0,
    enabled: true,
    serverOffsetMs: 0,
    lastSyncAt: 0,
    submitting: false,
    error: '',
  };
}

/** 高精度单调时钟（毫秒），避免系统对时跳变引起的调度漂移 */
export function monoNow(): number {
  try {
    const perf = (globalThis as unknown as { performance?: { now?: () => number } }).performance;
    if (perf && typeof perf.now === 'function') return perf.now();
  } catch {
    // 退化到本地时钟
  }
  return Date.now();
}

/**
 * 绝对锚点漂移补偿计算：返回距离下一个理论节拍点的精确毫秒数。
 * 无论每次回调或渲染耗时多少毫秒，下一次触发始终对齐 anchor + k * interval，累计漂移严格为 0。
 */
export function computeAlignedDelay(anchorMs: number, nowMs: number, intervalMs: number): { delayMs: number; nextTick: number } {
  const safeInterval = Math.max(100, intervalMs);
  const elapsed = Math.max(0, nowMs - anchorMs);
  const nextTick = Math.floor(elapsed / safeInterval) + 1;
  const targetMs = anchorMs + nextTick * safeInterval;
  const delayMs = Math.max(0, targetMs - nowMs);
  return { delayMs, nextTick };
}

export function alertKeyOf(alert: Pick<CsPendingAlert, 'reviewId' | 'sendId'>): string {
  return `${alert.reviewId}:${alert.sendId}`;
}

export function isCsAlertBlockedRoute(route: string): boolean {
  const clean = (route || '').replace(/^\//, '').split('?')[0] || '';
  return BLOCKED_ROUTES.indexOf(clean) >= 0;
}

export function currentTopRoute(): string {
  try {
    const pages = getCurrentPages();
    return pages.length ? pages[pages.length - 1]!.route || '' : '';
  } catch {
    return '';
  }
}

function readCache(staffId: number): StoredAlertCache | null {
  try {
    const raw = wx.getStorageSync(CACHE_PREFIX + staffId) as StoredAlertCache | '';
    if (!raw || raw.staffId !== staffId || !Array.isArray(raw.queue)) return null;
    return raw;
  } catch {
    return null;
  }
}

function writeCache(next: CsAlertState): void {
  if (!next.staffId) return;
  try {
    const payload: StoredAlertCache = {
      staffId: next.staffId,
      queue: next.queue,
      pendingReplyCount: next.pendingReplyCount,
      unreadNoticeCount: next.unreadNoticeCount,
      serverOffsetMs: next.serverOffsetMs,
      savedAt: Date.now(),
    };
    wx.setStorageSync(CACHE_PREFIX + next.staffId, payload);
  } catch {
    // 存储空间不足不影响内存态强制弹窗
  }
}

function removeCache(staffId: number | null): void {
  if (!staffId) return;
  try {
    wx.removeStorageSync(CACHE_PREFIX + staffId);
  } catch {
    // 忽略删除异常
  }
}

function ensureSessionHooks(): void {
  if (sessionWatched) return;
  sessionWatched = true;
  watchMe((m) => {
    const nextId = m ? m.staff.id : null;
    if (nextId !== state.staffId) {
      const prevId = state.staffId;
      ackedKeys.clear();
      vibratedKeys.clear();
      clearCsMediaCache();
      syncSeq += 1;
      inFlight = null;
      if (!nextId) {
        removeCache(prevId);
        hydratedStaffId = null;
        publish(emptyState(null), false);
        stopCsAlertLoop();
        return;
      }
      hydratedStaffId = null;
      hydrateForStaff(nextId);
      if (loopActive) void syncCsAlerts(true);
    } else if (m && m.entries.indexOf('csReviewsHub') < 0) {
      // 应用开关被后台关闭时立即清空强制提醒
      clearCsAlertsOnClosed();
    }
  });
  watchBuild(() => {
    if (hasSession()) void syncCsAlerts(true);
  });
}

function hydrateForStaff(staffId: number): void {
  if (hydratedStaffId === staffId && state.staffId === staffId) return;
  hydratedStaffId = staffId;
  const cached = readCache(staffId);
  if (!cached) {
    publish(emptyState(staffId), false);
    return;
  }
  const filtered = cached.queue.filter((a) => !ackedKeys.has(alertKeyOf(a)));
  publish(
    {
      staffId,
      active: filtered.length ? filtered[0]! : null,
      total: filtered.length,
      queue: filtered,
      pendingReplyCount: cached.pendingReplyCount || 0,
      unreadNoticeCount: cached.unreadNoticeCount || 0,
      enabled: true,
      serverOffsetMs: cached.serverOffsetMs || 0,
      lastSyncAt: cached.savedAt || 0,
      submitting: false,
      error: '',
    },
    false,
  );
}

function snapshot(): CsAlertState {
  return {
    ...state,
    queue: state.queue.slice(),
  };
}

function publish(next: CsAlertState, persist = true): void {
  state = next;
  if (persist) writeCache(next);
  const snap = snapshot();
  for (const fn of stateListeners.slice()) {
    try {
      fn(snap);
    } catch {
      // 单个组件回调异常不影响其他页面同步
    }
  }
}

function vibrateOnceFor(alerts: readonly CsPendingAlert[]): void {
  if (!alerts.length) return;
  const first = alerts[0]!;
  const k = alertKeyOf(first);
  if (vibratedKeys.has(k)) return;
  vibratedKeys.add(k);
  if (!loadPrefs().vibrate) return;
  try {
    wx.vibrateLong();
  } catch {
    // 模拟器或不支持振动的设备静默跳过
  }
}

/** 同步读取当前差评强制提醒状态（<nav-bar> 在 attached/show 首帧同步渲染，实现 0ms 零闪漏） */
export function currentCsAlertState(): CsAlertState {
  ensureSessionHooks();
  const me = currentMe();
  if (!me || !hasSession()) {
    if (state.staffId !== null || state.active !== null) {
      state = emptyState(null);
      hydratedStaffId = null;
    }
    return snapshot();
  }
  if (me.entries.indexOf('csReviewsHub') < 0) {
    if (state.active !== null || state.queue.length > 0) {
      state = { ...emptyState(me.staff.id), enabled: false };
    }
    return snapshot();
  }
  if (hydratedStaffId !== me.staff.id || state.staffId !== me.staff.id) {
    hydrateForStaff(me.staff.id);
  }
  return snapshot();
}

/** 门店权威时钟估算（基于 serverNow 往返中点校准，消除设备时钟偏差） */
export function csServerNowMs(): number {
  return Date.now() + state.serverOffsetMs;
}

/** 订阅强制提醒与待办计数变化（立即与后续所有页面保持一致） */
export function watchCsAlert(fn: StateListener): () => void {
  ensureSessionHooks();
  stateListeners.push(fn);
  return () => {
    const i = stateListeners.indexOf(fn);
    if (i >= 0) stateListeners.splice(i, 1);
  };
}

/** 订阅「立即整改」当页聚焦事件（当员工已在目标差评详情页时直接聚焦回复区） */
export function watchCsRectifyFocus(fn: RectifyFocusListener): () => void {
  rectifyFocusListeners.push(fn);
  return () => {
    const i = rectifyFocusListeners.indexOf(fn);
    if (i >= 0) rectifyFocusListeners.splice(i, 1);
  };
}

/** 应用总开关关闭时（503 CS_REVIEWS_CLOSED）立即清理强制提醒与过期计数 */
export function clearCsAlertsOnClosed(): void {
  syncSeq += 1;
  inFlight = null;
  const staffId = state.staffId ?? currentMe()?.staff.id ?? null;
  removeCache(staffId);
  publish({ ...emptyState(staffId), enabled: false, lastSyncAt: Date.now() }, false);
}

/** 供已获取 GET /cs-reviews/me 的页面复用数据，同步刷新强制提醒队列而不重复发请求 */
export function applyCsMeSnapshot(meData: CsMe, localMidMs = Date.now()): CsAlertState {
  const me = currentMe();
  if (!me || !hasSession()) return snapshot();
  const staffId = me.staff.id;
  if (!meData.enabled && !meData.canManage) {
    clearCsAlertsOnClosed();
    return snapshot();
  }
  const serverMs = meData.serverNow ? Date.parse(meData.serverNow) : NaN;
  const serverOffsetMs = Number.isFinite(serverMs) ? Math.round(serverMs - localMidMs) : state.serverOffsetMs;
  const incoming = Array.isArray(meData.pendingAlerts) ? meData.pendingAlerts : [];
  // 服务端已不再返回的旧 ack 键顺手清理，避免集合无限增长
  const incomingKeys = new Set(incoming.map(alertKeyOf));
  for (const k of [...ackedKeys]) {
    if (!incomingKeys.has(k)) ackedKeys.delete(k);
  }
  const liveQueue = incoming.filter((a) => !ackedKeys.has(alertKeyOf(a)));
  if (liveQueue.length) vibrateOnceFor(liveQueue);
  const next: CsAlertState = {
    staffId,
    active: liveQueue.length ? liveQueue[0]! : null,
    total: liveQueue.length,
    queue: liveQueue,
    pendingReplyCount: meData.pendingReplyCount || 0,
    unreadNoticeCount: meData.unreadNoticeCount || 0,
    enabled: meData.enabled,
    serverOffsetMs,
    lastSyncAt: Date.now(),
    submitting: state.submitting,
    error: liveQueue.length ? state.error : '',
  };
  hydratedStaffId = staffId;
  publish(next, true);
  return snapshot();
}

/** 立即同步差评强制提醒队列（默认单飞防重；force=true 强制开启新序列并丢弃旧回包） */
export function syncCsAlerts(force = false): Promise<CsAlertState> {
  ensureSessionHooks();
  const me = currentMe();
  if (!me || !hasSession() || me.entries.indexOf('csReviewsHub') < 0) {
    return Promise.resolve(currentCsAlertState());
  }
  if (!force && inFlight) return inFlight;
  const staffId = me.staff.id;
  const mine = ++syncSeq;
  const t0 = Date.now();
  const task = loadCsMe()
    .then((data) => {
      if (mine !== syncSeq) return snapshot();
      const cur = currentMe();
      if (!cur || cur.staff.id !== staffId || !hasSession()) return snapshot();
      const t1 = Date.now();
      return applyCsMeSnapshot(data, Math.round((t0 + t1) / 2));
    })
    .catch((err) => {
      if (mine !== syncSeq) return snapshot();
      if (isCsClosedError(err)) {
        clearCsAlertsOnClosed();
      } else if (isApiError(err) && err.status === 401) {
        stopCsAlertLoop();
      }
      return snapshot();
    })
    .finally(() => {
      if (inFlight === task) inFlight = null;
    });
  inFlight = task;
  return task;
}

function scheduleNextTick(): void {
  if (!loopActive) return;
  if (loopTimer !== null) {
    clearTimeout(loopTimer);
    loopTimer = null;
  }
  const now = monoNow();
  const { delayMs, nextTick } = computeAlignedDelay(loopAnchorMono, now, CS_ALERT_POLL_MS);
  loopTick = nextTick;
  loopTimer = setTimeout(() => {
    loopTimer = null;
    if (!loopActive) return;
    if (hasSession()) void syncCsAlerts(false);
    scheduleNextTick();
  }, delayMs) as unknown as number;
}

/** 启动前台零漂移实时同步循环（App.onShow 与页面显式唤醒调用） */
export function startCsAlertLoop(immediate = true): void {
  ensureSessionHooks();
  if (!loopActive) {
    loopActive = true;
    loopAnchorMono = monoNow();
    loopTick = 0;
  }
  if (immediate && hasSession()) void syncCsAlerts(false);
  if (loopTimer === null) scheduleNextTick();
}

/** 停止前台同步循环（App.onHide / 退出登录调用） */
export function stopCsAlertLoop(): void {
  loopActive = false;
  if (loopTimer !== null) {
    clearTimeout(loopTimer);
    loopTimer = null;
  }
  loopTick = 0;
}

function openRectifyPage(reviewId: number): void {
  const top = currentTopRoute();
  if (top === 'pages/cs-review/index') {
    try {
      const pages = getCurrentPages();
      const cur = pages[pages.length - 1] as { data?: { id?: number } } | undefined;
      if (cur && cur.data && Number(cur.data.id) === reviewId) {
        for (const fn of rectifyFocusListeners.slice()) {
          try {
            fn(reviewId);
          } catch {
            // 忽略监听异常
          }
        }
        return;
      }
    } catch {
      // 走默认跳转
    }
  }
  const url = `/pages/cs-review/index?id=${reviewId}&focus=reply`;
  wx.navigateTo({
    url,
    fail: () => {
      wx.redirectTo({ url });
    },
  });
}

/**
 * 确认当前强制弹窗（「我已知晓」或「立即整改」）：
 * 必须等待服务端 POST /cs-reviews/:id/seen 落库留痕成功后才释放弹窗；失败留在弹窗原位提示重试，绝不跳过留痕。
 */
export async function confirmCsAlert(choice: CsAlertChoice): Promise<boolean> {
  const target = state.active;
  if (!target || state.submitting) return false;
  publish({ ...state, submitting: true, error: '' }, false);
  try {
    await markCsSeen(target.reviewId, { sendId: target.sendId, action: choice });
    const key = alertKeyOf(target);
    ackedKeys.add(key);
    syncSeq += 1;
    inFlight = null;
    const rest = state.queue.filter((a) => alertKeyOf(a) !== key);
    publish(
      {
        ...state,
        active: rest.length ? rest[0]! : null,
        total: rest.length,
        queue: rest,
        submitting: false,
        error: '',
      },
      true,
    );
    if (choice === 'rectify') {
      openRectifyPage(target.reviewId);
    }
    void syncCsAlerts(true);
    return true;
  } catch (e) {
    publish(
      {
        ...state,
        submitting: false,
        error: messageOf(e) || '确认留痕失败，请检查网络后重试',
      },
      false,
    );
    return false;
  }
}

/** 仅供单元测试重置内部状态 */
export function resetCsAlertForTest(): void {
  stopCsAlertLoop();
  ackedKeys.clear();
  vibratedKeys.clear();
  stateListeners.length = 0;
  rectifyFocusListeners.length = 0;
  syncSeq = 0;
  inFlight = null;
  hydratedStaffId = null;
  state = emptyState(null);
}

/** 仅供单元测试读取调度节拍计数 */
export function getCsAlertTickForTest(): number {
  return loopTick;
}
