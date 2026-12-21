// 技师手机端（员工小程序 1.19.0，docs/TECH_MOBILE.md）：
// 工作台「功能模块 → 技师手机端」，覆盖：
//   · 一人一机首次绑定与异机拦阻（引导提交换机审批）；
//   · 开房派单 5 分钟占屏接钟弹窗 + 手机震动提醒（手动接钟取消弹窗，5 分钟未接自动倒牌，接单 10 分钟内需在对应包房终端起钟）；
//   · 工作台：上牌状态、排位、待本人确认预约高亮卡、最近一次回执、今日钟数/提成概览、实时收派钟提醒流水；
//   · 预约与钟单：钟房推送的预约单（本人二次确认接钟回传钟房 / 婉拒必填原因）、本人今日/近期钟单；
//   · 提成：今日/近 7 天/本月只读提成明细（含扩钟提成确认状态）、当前生效两档与扩钟规则、提成异议申诉；
//   · 我的：部门岗位权限边界、一人一机绑定与换机审批入口、主管换机审批入口、早/晚班护眼屏幕亮度调节。

import type { StaffMpMe } from '../../../../src/shared/staffmp';
import type {
  TechMobileBookingItem,
  TechMobileCommissionPeriod,
  TechMobileCommissionView,
  TechMobileDashboard,
  TechMobileDisputeRow,
  TechMobilePendingDispatch,
  TechMobileReminderItem,
  TechMobileSessionFinishResult,
  TechMobileSessionItem,
} from '../../../../src/shared/tech-mobile';
import { isApiError, isOffline, messageOf } from '../../utils/api';
import type { BrightnessMode } from '../../utils/device';
import {
  applyBrightness,
  BRIGHTNESS_LABELS,
  getDeviceIdentity,
  loadBrightnessMode,
  maskDeviceKey,
  saveBrightnessMode,
} from '../../utils/device';
import { shortTime } from '../../utils/format';
import { requireMe, toLogin } from '../../utils/guard';
import { openPage } from '../../utils/nav';
import type { PendingKind, PendingOp } from '../../utils/pending';
import { listPending, loadPending, SAVE_FAILED, sendPending } from '../../utils/pending';
import { buzz, largeTextOn } from '../../utils/prefs';
import {
  buildAcceptDispatchOp,
  buildBindDeviceOp,
  buildConfirmBookingOp,
  buildDeclineBookingOp,
  buildDisputeOp,
  buildFinishSessionOp,
  buildStartSessionOp,
  calcEarlyFinish,
  CALL_TYPE_LABELS,
  CONFIRM_STATUS_LABELS,
  DECLINE_REASON_CHIPS,
  DISPUTE_STATUS_LABELS,
  EARLY_FINISH_REASON_CHIPS,
  EARLY_FINISH_REASON_MIN,
  EARLY_FINISH_THRESHOLD_MINUTES,
  formatDateTimeShort,
  formatDispatchCountdown,
  formatShortTime,
  loadMyBookings,
  loadMyCommission,
  loadMySessions,
  loadPendingDispatches,
  loadTechMobileHome,
  PERIOD_LABELS,
  shiftIsoDate,
  SESSION_STATUS_LABELS,
  summarizeCommissionRules,
  TECH_MOBILE_LOCKED_TEXT,
  TECH_STATE_LABELS,
  techMobileEntryOpen,
  vibrateUrgent,
  yuanText,
} from '../../utils/tech-mobile';

type InnerTab = 'desk' | 'work' | 'commission' | 'mine';
type WorkMode = 'bookings' | 'sessions';
type BookingFilter = 'all' | 'pending' | 'confirmed' | 'declined';

interface BookingCardView extends TechMobileBookingItem {
  startTimeText: string;
  confirmLabel: string;
  confirmedAtText: string;
  priceText: string;
  commissionText: string;
  canRespond: boolean;
}

interface SessionCardView extends TechMobileSessionItem {
  statusLabel: string;
  callTypeLabel: string;
  roomText: string;
  startText: string;
  endText: string;
  remainingMinutes: number;
  remainingText: string;
  earlyRequiresReason: boolean;
}

interface ReminderCardView extends TechMobileReminderItem {
  atText: string;
}

interface CommissionLineView {
  lineId: number;
  itemName: string;
  callTypeLabel: string;
  tagCode: string;
  checkoutNo: string;
  timeText: string;
  formula: string;
  commissionText: string;
  amountText: string;
  settled: boolean;
  callPending: boolean;
  callStatus: 'pending' | 'confirmed' | null;
  callBonusText: string;
  summaryForDispute: string;
}

interface ActiveDispatchView extends TechMobilePendingDispatch {
  callTypeLabel: string;
  roomText: string;
  dispatchedAtText: string;
}

interface DisputeCardView extends TechMobileDisputeRow {
  statusLabel: string;
  createdAtText: string;
}

function mapBooking(b: TechMobileBookingItem): BookingCardView {
  return {
    ...b,
    startTimeText: `${b.businessDate.slice(5)} ${formatShortTime(b.startsAt)}`,
    confirmLabel: CONFIRM_STATUS_LABELS[b.techConfirmStatus] || b.techConfirmStatus,
    confirmedAtText: formatDateTimeShort(b.techConfirmedAt),
    priceText: yuanText(b.itemPriceCents),
    commissionText: b.estimatedCommissionCents === null ? '' : yuanText(b.estimatedCommissionCents),
    canRespond: b.techConfirmStatus !== 'confirmed' && b.status !== 'arrived' && b.stage !== 'unpaid',
  };
}

function mapSession(s: TechMobileSessionItem, nowMs = Date.now()): SessionCardView {
  const roomText = s.roomCode ? (s.roomName && s.roomName !== s.roomCode ? `${s.roomCode} · ${s.roomName}` : s.roomCode) : '未指定房间';
  let remainingMinutes = 0;
  let remainingText = '';
  let earlyRequiresReason = false;
  if (s.status === 'serving') {
    const chk = calcEarlyFinish(s, nowMs);
    remainingMinutes = chk.remainingMinutes;
    earlyRequiresReason = chk.requiresReason;
    if (chk.remainingMs <= 0) {
      remainingText = '已到项目结束时间，可直接下钟';
    } else if (chk.requiresReason) {
      remainingText = `距结束剩约 ${chk.remainingMinutes} 分钟（预计 ${formatShortTime(s.plannedEnd)}）`;
    } else {
      remainingText = `剩余约 ${chk.remainingMinutes} 分钟（${EARLY_FINISH_THRESHOLD_MINUTES} 分钟内可直接下钟）`;
    }
  }
  return {
    ...s,
    statusLabel: SESSION_STATUS_LABELS[s.status] || s.status,
    callTypeLabel: CALL_TYPE_LABELS[s.callType] || s.callType,
    roomText,
    startText: formatShortTime(s.startedAt || s.createdAt),
    endText: s.endedAt ? formatShortTime(s.endedAt) : '',
    remainingMinutes,
    remainingText,
    earlyRequiresReason,
  };
}

function mapReminder(r: TechMobileReminderItem): ReminderCardView {
  return { ...r, atText: formatDateTimeShort(r.at) };
}

function mapDispute(d: TechMobileDisputeRow): DisputeCardView {
  return {
    ...d,
    statusLabel: DISPUTE_STATUS_LABELS[d.status] || d.status,
    createdAtText: formatDateTimeShort(d.createdAt),
  };
}

let homeSeq = 0;
let me: StaffMpMe | null = null;
let pageVisible = false;
let serverOffsetMs = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let countdownTimer: ReturnType<typeof setInterval> | null = null;
let vibrateTimer: ReturnType<typeof setInterval> | null = null;
let vibratingSessionId = 0;
let pollingDispatches = false;

const DISPATCH_POLL_MS = 5000;
const DISPATCH_TICK_MS = 1000;
const DISPATCH_VIBRATE_MS = 3000;

const PAGE_PENDING_KINDS: readonly PendingKind[] = [
  'tech_device_bind',
  'tech_dispatch_accept',
  'tech_session_start',
  'tech_session_finish',
  'tech_booking_confirm',
  'tech_booking_decline',
  'tech_dispute_submit',
];

function mapActiveDispatch(d: TechMobilePendingDispatch): ActiveDispatchView {
  const roomText = d.roomCode ? (d.roomName && d.roomName !== d.roomCode ? `${d.roomCode} · ${d.roomName}` : `${d.roomCode} 房`) : '待分配包房';
  return {
    ...d,
    callTypeLabel: CALL_TYPE_LABELS[d.callType] || d.callType,
    roomText,
    dispatchedAtText: formatShortTime(d.dispatchedAt),
  };
}

function stopDispatchVibration(): void {
  if (vibrateTimer !== null) {
    clearInterval(vibrateTimer);
    vibrateTimer = null;
  }
  vibratingSessionId = 0;
}

function stopDispatchCountdown(): void {
  if (countdownTimer !== null) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function stopAllDispatchTimers(): void {
  if (pollTimer !== null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  stopDispatchCountdown();
  stopDispatchVibration();
}

interface PendingBannerView {
  kind: PendingKind;
  key: string;
  text: string;
}

Page({
  data: {
    large: false,
    pageState: 'loading' as 'loading' | 'locked' | 'error' | 'offline' | 'ready',
    lockedText: TECH_MOBILE_LOCKED_TEXT,
    errorText: '',

    activeTab: 'desk' as InnerTab,
    workMode: 'bookings' as WorkMode,
    bookingFilter: 'all' as BookingFilter,
    sessionDate: '',
    sessionDateOptions: [] as { date: string; label: string }[],
    commissionPeriod: 'today' as TechMobileCommissionPeriod,

    home: null as TechMobileDashboard | null,
    techStateLabel: '未上牌',
    localDeviceModel: '',
    localDeviceOs: '',
    localDeviceMask: '',
    boundAtText: '',
    pendingPreview: null as BookingCardView | null,
    latestReceipt: null as BookingCardView | null,
    activeSessions: [] as SessionCardView[],
    recentReminders: [] as ReminderCardView[],
    todaySettledText: '¥0.00',
    todayPendingText: '¥0.00',

    // 预约与钟单
    workLoading: false,
    workError: '',
    bookings: [] as BookingCardView[],
    sessions: [] as SessionCardView[],

    // 提成
    commLoading: false,
    commError: '',
    commView: null as TechMobileCommissionView | null,
    commTotalText: '¥0.00',
    commSettledText: '¥0.00',
    commPendingText: '¥0.00',
    commLines: [] as CommissionLineView[],
    commRuleLines: [] as string[],
    commEffectiveAtText: '',
    commDisputes: [] as DisputeCardView[],
    periodLabels: PERIOD_LABELS,

    // 亮度模式（护眼）
    brightnessMode: 'auto' as BrightnessMode,
    brightnessHint: '',
    brightnessOptions: [
      { key: 'auto' as BrightnessMode, label: BRIGHTNESS_LABELS.auto },
      { key: 'day' as BrightnessMode, label: BRIGHTNESS_LABELS.day },
      { key: 'night' as BrightnessMode, label: BRIGHTNESS_LABELS.night },
    ],

    // 操作中状态与「结果待确认」恢复列表
    binding: false,
    actingBookingId: 0,
    acceptingDispatchId: 0,
    resendingKey: '',
    pendingOps: [] as PendingBannerView[],

    // 开房派单 5 分钟占屏接钟弹窗 + 震动提醒
    pendingDispatches: [] as TechMobilePendingDispatch[],
    pendingDispatchCount: 0,
    activeDispatch: null as ActiveDispatchView | null,
    dispatchCountdownText: '05:00',
    dispatchExpiredTip: '',

    // 婉拒弹窗
    declineOpen: false,
    declineTarget: null as BookingCardView | null,
    declineChips: [...DECLINE_REASON_CHIPS],
    declineReason: DECLINE_REASON_CHIPS[0] as string,
    declineNote: '',
    declineSubmitting: false,
    declineError: '',

    // 提成申诉弹窗
    disputeOpen: false,
    disputeLineId: null as number | null,
    disputeSummary: '',
    disputeNote: '',
    disputeSubmitting: false,
    disputeError: '',

    // 到岗核对手牌上钟弹层
    startOpen: false,
    startTarget: null as SessionCardView | null,
    startTagCode: '',
    startSubmitting: false,
    startError: '',

    // 结束服务下钟弹层（剩余 <= 5 分钟直接下钟；> 5 分钟须填原因推送钟房提醒）
    finishOpen: false,
    finishTarget: null as SessionCardView | null,
    finishRemainingMin: 0,
    finishRequiresReason: false,
    finishReasonChips: [...EARLY_FINISH_REASON_CHIPS],
    finishReason: '',
    finishSubmitting: false,
    finishError: '',
  },

  onLoad() {
    const dev = getDeviceIdentity();
    const mode = loadBrightnessMode();
    const applied = applyBrightness(mode);
    this.setData({
      large: largeTextOn(),
      localDeviceModel: dev.deviceModel,
      localDeviceOs: dev.deviceOs,
      localDeviceMask: maskDeviceKey(dev.deviceKey),
      brightnessMode: mode,
      brightnessHint: applied.label,
    });
  },

  async onShow() {
    pageVisible = true;
    this.setData({ large: largeTextOn() });
    me = await requireMe();
    if (!me) return;
    if (!techMobileEntryOpen(me.entries)) {
      stopAllDispatchTimers();
      this.setData({ pageState: 'locked', lockedText: TECH_MOBILE_LOCKED_TEXT, pendingOps: [], activeDispatch: null, pendingDispatches: [], pendingDispatchCount: 0 });
      return;
    }
    this.showPending();
    await this.refreshHome();
    this.startDispatchPolling();
  },

  onHide() {
    pageVisible = false;
    stopAllDispatchTimers();
  },

  onUnload() {
    pageVisible = false;
    stopAllDispatchTimers();
  },

  syncServerClock(serverTime?: string) {
    if (!serverTime) return;
    const ms = Date.parse(serverTime);
    if (isFinite(ms)) serverOffsetMs = ms - Date.now();
  },

  applyPendingDispatches(list: readonly TechMobilePendingDispatch[], serverTime?: string) {
    this.syncServerClock(serverTime);
    const nowMs = Date.now() + serverOffsetMs;
    const activeList = list.filter((d) => {
      if (formatDispatchCountdown(d.acceptDeadline, nowMs).expired) return false;
      // 已经发过接钟但结果待确认的留在顶部「原样重提」条里，避免轮询反复把占屏弹窗弹回打断重提
      if (me && loadPending(me.staff.id, 'tech_dispatch_accept', d.sessionId)) return false;
      return true;
    });
    const first = activeList.length > 0 ? activeList[0]! : null;
    if (!first) {
      stopDispatchCountdown();
      stopDispatchVibration();
      const hadActive = !!this.data.activeDispatch;
      this.setData({
        pendingDispatches: [],
        pendingDispatchCount: 0,
        activeDispatch: null,
        dispatchCountdownText: '00:00',
        ...(hadActive && !this.data.dispatchExpiredTip ? {} : {}),
      });
      return;
    }
    const cd = formatDispatchCountdown(first.acceptDeadline, nowMs);
    const view = mapActiveDispatch(first);
    this.setData({
      pendingDispatches: [...activeList],
      pendingDispatchCount: activeList.length,
      activeDispatch: view,
      dispatchCountdownText: cd.text,
      dispatchExpiredTip: '',
    });
    this.ensureDispatchCountdown();
    if (pageVisible && vibratingSessionId !== first.sessionId) {
      stopDispatchVibration();
      vibratingSessionId = first.sessionId;
      vibrateUrgent();
      vibrateTimer = setInterval(() => {
        if (!pageVisible || !this.data.activeDispatch) {
          stopDispatchVibration();
          return;
        }
        vibrateUrgent();
      }, DISPATCH_VIBRATE_MS);
    }
  },

  ensureDispatchCountdown() {
    if (countdownTimer !== null) return;
    countdownTimer = setInterval(() => {
      const cur = this.data.activeDispatch;
      if (!cur) {
        stopDispatchCountdown();
        stopDispatchVibration();
        return;
      }
      const cd = formatDispatchCountdown(cur.acceptDeadline, Date.now() + serverOffsetMs);
      if (cd.expired) {
        stopDispatchCountdown();
        stopDispatchVibration();
        this.setData({
          activeDispatch: null,
          pendingDispatches: [],
          pendingDispatchCount: 0,
          dispatchCountdownText: '00:00',
          dispatchExpiredTip: `派单「${cur.roomText} · ${cur.itemName}」已超过 5 分钟未接单，系统已自动倒牌至队尾。`,
        });
        void this.refreshHome();
        return;
      }
      if (cd.text !== this.data.dispatchCountdownText) {
        this.setData({ dispatchCountdownText: cd.text });
      }
    }, DISPATCH_TICK_MS);
  },

  startDispatchPolling() {
    if (pollTimer !== null) return;
    pollTimer = setInterval(() => {
      if (!pageVisible || !this.canUseBusinessApis() || pollingDispatches) return;
      void this.pollDispatches();
    }, DISPATCH_POLL_MS);
  },

  async pollDispatches() {
    if (!this.canUseBusinessApis() || pollingDispatches) return;
    pollingDispatches = true;
    try {
      const res = await loadPendingDispatches();
      if (!pageVisible) return;
      this.applyPendingDispatches(res.dispatches, res.serverTime);
    } catch {
      // 轮询遇瞬时抖动静默重试，不打断当前界面
    } finally {
      pollingDispatches = false;
    }
  },

  onDismissDispatchExpiredTip() {
    this.setData({ dispatchExpiredTip: '' });
  },

  async onAcceptDispatch() {
    const target = this.data.activeDispatch;
    if (!me || !target || this.data.acceptingDispatchId || this.data.resendingKey) return;
    if (loadPending(me.staff.id, 'tech_dispatch_accept', target.sessionId)) {
      stopDispatchVibration();
      this.setData({ activeDispatch: null });
      wx.showToast({ title: '这笔接钟还没收到结果：请点页面顶部的「原样重提」', icon: 'none' });
      return;
    }
    this.setData({ acceptingDispatchId: target.sessionId });
    stopDispatchVibration();
    try {
      await this.dispatchPending(buildAcceptDispatchOp(me.staff.id, target));
    } finally {
      this.setData({ acceptingDispatchId: 0 });
      this.showPending();
    }
  },

  showPending() {
    if (!me) return;
    const all: PendingOp[] = [];
    for (const kind of PAGE_PENDING_KINDS) {
      all.push(...listPending(me.staff.id, kind));
    }
    all.sort((a, b) => b.at - a.at);
    this.setData({
      pendingOps: all.map((p) => ({
        kind: p.kind,
        key: p.key,
        text: `${shortTime(new Date(p.at).toISOString())} 的「${p.label}」没收到门店系统的回复，可能已经生效。`,
      })),
    });
  },

  async onResendPending(e: WechatMiniprogram.TouchEvent) {
    if (
      !me ||
      this.data.resendingKey ||
      this.data.binding ||
      this.data.actingBookingId ||
      this.data.acceptingDispatchId ||
      this.data.declineSubmitting ||
      this.data.disputeSubmitting ||
      this.data.startSubmitting ||
      this.data.finishSubmitting
    ) {
      return;
    }
    const ds = e.currentTarget.dataset as { kind?: PendingKind; key?: string };
    if (!ds.kind || !ds.key) return;
    const op = listPending(me.staff.id, ds.kind).find((x) => x.key === ds.key);
    if (!op) return this.showPending();
    this.setData({ resendingKey: op.key });
    try {
      await this.dispatchPending(op, { fromBanner: true });
    } finally {
      this.setData({ resendingKey: '' });
      this.showPending();
    }
  },

  async dispatchPending(op: PendingOp, opts: { fromBanner?: boolean; formField?: 'declineError' | 'disputeError' | 'startError' | 'finishError' } = {}) {
    const r = await sendPending<unknown>(op);
    if (r.status === 'ok' || r.status === 'confirmed') {
      buzz();
      if (op.kind === 'tech_device_bind') {
        wx.showToast({ title: '本机绑定成功', icon: 'success' });
        await this.refreshHome();
      } else if (op.kind === 'tech_dispatch_accept') {
        stopDispatchCountdown();
        stopDispatchVibration();
        this.setData({ activeDispatch: null, dispatchExpiredTip: '' });
        wx.showToast({ title: '已接钟，请 10 分钟内到对应终端或手机端核对手牌起钟', icon: 'none', duration: 2800 });
        await this.refreshHome();
        if (this.data.activeTab === 'work') await this.loadWorkData();
      } else if (op.kind === 'tech_session_start') {
        this.setData({ startOpen: false, startTarget: null, startTagCode: '', startError: '' });
        wx.showToast({ title: '手牌核对通过，已起钟', icon: 'success' });
        await this.refreshHome();
        if (this.data.activeTab === 'work') await this.loadWorkData();
      } else if (op.kind === 'tech_session_finish') {
        const res = r.status === 'ok' ? (r.data as TechMobileSessionFinishResult | null) : null;
        this.setData({ finishOpen: false, finishTarget: null, finishReason: '', finishError: '' });
        wx.showToast({
          title: res?.earlyFinish ? '已提前下钟并推送钟房提醒' : '已结束服务下钟',
          icon: res?.earlyFinish ? 'none' : 'success',
          duration: res?.earlyFinish ? 2800 : 2000,
        });
        await this.refreshHome();
        if (this.data.activeTab === 'work') await this.loadWorkData();
      } else if (op.kind === 'tech_booking_confirm') {
        wx.showToast({ title: '已确认并回传钟房', icon: 'success' });
        await this.refreshHome();
        if (this.data.activeTab === 'work') await this.loadWorkData();
      } else if (op.kind === 'tech_booking_decline') {
        this.setData({ declineOpen: false, declineTarget: null, declineError: '' });
        wx.showToast({ title: '已婉拒并通知钟房', icon: 'success' });
        await this.refreshHome();
        if (this.data.activeTab === 'work') await this.loadWorkData();
      } else if (op.kind === 'tech_dispute_submit') {
        this.setData({ disputeOpen: false, disputeError: '' });
        wx.showToast({ title: '提成申诉已提交', icon: 'success' });
        if (this.data.activeTab === 'commission') await this.loadCommissionData();
      }
      return;
    }
    if (r.status === 'signed_out') {
      toLogin();
      return;
    }
    if (r.status === 'not_sent') {
      if (opts.formField === 'declineError') this.setData({ declineError: SAVE_FAILED });
      else if (opts.formField === 'disputeError') this.setData({ disputeError: SAVE_FAILED });
      else if (opts.formField === 'startError') this.setData({ startError: SAVE_FAILED });
      else if (opts.formField === 'finishError') this.setData({ finishError: SAVE_FAILED });
      else wx.showModal({ title: '未能发出', content: SAVE_FAILED, showCancel: false });
      return;
    }
    if (r.status === 'blocked') {
      const tip = '这项操作上一笔还没收到结果：请先点页面顶部的「原样重提」';
      if (opts.formField === 'declineError') this.setData({ declineOpen: false, declineTarget: null });
      if (opts.formField === 'disputeError') this.setData({ disputeOpen: false });
      if (opts.formField === 'startError') this.setData({ startOpen: false, startTarget: null });
      if (opts.formField === 'finishError') this.setData({ finishOpen: false, finishTarget: null });
      wx.showToast({ title: tip, icon: 'none' });
      return;
    }
    if (r.status === 'rejected') {
      const msg = messageOf(r.error);
      if (!opts.fromBanner && opts.formField === 'declineError') {
        this.setData({ declineError: msg });
      } else if (!opts.fromBanner && opts.formField === 'disputeError') {
        this.setData({ disputeError: msg });
      } else if (!opts.fromBanner && opts.formField === 'startError') {
        this.setData({ startError: msg });
      } else if (!opts.fromBanner && opts.formField === 'finishError') {
        const needReason = isApiError(r.error) && r.error.code === 'EARLY_FINISH_REASON_REQUIRED';
        this.setData({ finishError: msg, ...(needReason ? { finishRequiresReason: true } : {}) });
      } else {
        wx.showModal({ title: '操作未成功', content: msg, showCancel: false });
      }
      if (
        op.kind === 'tech_booking_confirm' ||
        op.kind === 'tech_booking_decline' ||
        op.kind === 'tech_device_bind' ||
        op.kind === 'tech_dispatch_accept' ||
        op.kind === 'tech_session_start' ||
        op.kind === 'tech_session_finish'
      ) {
        if (op.kind === 'tech_dispatch_accept') {
          stopDispatchCountdown();
          stopDispatchVibration();
          this.setData({ activeDispatch: null });
        }
        void this.refreshHome();
      }
      return;
    }
    // unknown（断网、超时、HTTP 5xx 或门禁挡下）：原请求已持久化在手机上，只能按原编号原样重提
    if (op.kind === 'tech_dispatch_accept') {
      stopDispatchVibration();
      this.setData({ activeDispatch: null });
    }
    if (op.kind === 'tech_booking_decline') this.setData({ declineOpen: false, declineTarget: null, declineError: '' });
    if (op.kind === 'tech_dispute_submit') this.setData({ disputeOpen: false, disputeError: '' });
    if (op.kind === 'tech_session_start') this.setData({ startOpen: false, startTarget: null, startError: '' });
    if (op.kind === 'tech_session_finish') this.setData({ finishOpen: false, finishTarget: null, finishError: '' });
    wx.showToast({ title: '没收到门店系统的回复：请在上方点「原样重提」', icon: 'none' });
  },

  async onPullDownRefresh() {
    if (this.data.pageState === 'ready' || this.data.pageState === 'error' || this.data.pageState === 'offline') {
      await this.refreshHome();
      if (this.data.activeTab === 'work') await this.loadWorkData();
      if (this.data.activeTab === 'commission') await this.loadCommissionData();
    }
    wx.stopPullDownRefresh();
  },

  async refreshHome() {
    const seq = ++homeSeq;
    if (!this.data.home) this.setData({ pageState: 'loading' });
    try {
      const home = await loadTechMobileHome();
      if (seq !== homeSeq) return;
      const today = home.today;
      const dateOpts = [
        { date: today, label: '今天' },
        { date: shiftIsoDate(today, -1), label: '昨天' },
        { date: shiftIsoDate(today, -2), label: '前天' },
      ];
      this.syncServerClock(home.serverTime);
      const nowMs = Date.now() + serverOffsetMs;
      this.setData({
        pageState: 'ready',
        errorText: '',
        home,
        techStateLabel: home.technician ? TECH_STATE_LABELS[home.technician.todayState] || home.technician.todayState : '未关联档案',
        boundAtText: formatDateTimeShort(home.device.active?.boundAt),
        pendingPreview: home.pendingBookingPreview ? mapBooking(home.pendingBookingPreview) : null,
        latestReceipt: home.latestReceipt ? mapBooking(home.latestReceipt) : null,
        activeSessions: (home.activeSessions || []).map((s) => mapSession(s, nowMs)),
        recentReminders: home.recentReminders.map(mapReminder),
        todaySettledText: yuanText(home.todayStats.settledCommissionCents),
        todayPendingText: yuanText(home.todayStats.pendingCommissionCents),
        sessionDate: this.data.sessionDate || today,
        sessionDateOptions: dateOpts,
      });
      this.applyPendingDispatches(home.pendingDispatches || [], home.serverTime);
    } catch (e) {
      if (seq !== homeSeq) return;
      if (isApiError(e) && e.status === 401) return toLogin();
      if (isApiError(e) && (e.status === 403 || e.code === 'TECH_MOBILE_CLOSED')) {
        return this.setData({ pageState: 'locked', lockedText: messageOf(e) });
      }
      this.setData({ pageState: isOffline(e) ? 'offline' : 'error', errorText: messageOf(e) });
    }
  },

  onRetry() {
    void this.refreshHome();
  },

  // ── 一人一机首次绑定与换机跳转 ──

  async onBindDevice() {
    if (!me || this.data.binding || this.data.resendingKey) return;
    if (loadPending(me.staff.id, 'tech_device_bind')) {
      wx.showToast({ title: '上一次绑机还没收到结果：请先点上方的「原样重提」', icon: 'none' });
      return;
    }
    this.setData({ binding: true });
    try {
      await this.dispatchPending(buildBindDeviceOp(me.staff.id));
    } finally {
      this.setData({ binding: false });
      this.showPending();
    }
  },

  onOpenRebind() {
    openPage('/pages/tech-mobile-rebind/index');
  },

  onOpenRebindApprove() {
    openPage('/pages/tech-mobile-rebind/index?mode=approve');
  },

  // ── 内部页签切换 ──

  onSwitchTab(e: WechatMiniprogram.TouchEvent) {
    const tab = (e.currentTarget.dataset as { tab: InnerTab }).tab;
    if (!tab || tab === this.data.activeTab) return;
    this.setData({ activeTab: tab });
    if (tab === 'work') void this.loadWorkData();
    if (tab === 'commission') void this.loadCommissionData();
  },

  onGoWorkBookings() {
    this.setData({ activeTab: 'work', workMode: 'bookings', bookingFilter: 'pending' });
    void this.loadWorkData();
  },

  onGoWorkSessions() {
    this.setData({ activeTab: 'work', workMode: 'sessions' });
    void this.loadWorkData();
  },

  onSwitchWorkMode(e: WechatMiniprogram.TouchEvent) {
    const mode = (e.currentTarget.dataset as { mode: WorkMode }).mode;
    if (!mode || mode === this.data.workMode) return;
    this.setData({ workMode: mode });
    void this.loadWorkData();
  },

  onBookingFilter(e: WechatMiniprogram.TouchEvent) {
    const filter = (e.currentTarget.dataset as { filter: BookingFilter }).filter;
    if (!filter || filter === this.data.bookingFilter) return;
    this.setData({ bookingFilter: filter });
    void this.loadWorkData();
  },

  onPickSessionDate(e: WechatMiniprogram.TouchEvent) {
    const date = (e.currentTarget.dataset as { date: string }).date;
    if (!date || date === this.data.sessionDate) return;
    this.setData({ sessionDate: date });
    void this.loadWorkData();
  },

  canUseBusinessApis(): boolean {
    const h = this.data.home;
    return !!(h && h.technician && (h.device.state === 'matched' || h.device.state === 'bypass'));
  },

  async loadWorkData() {
    if (!this.canUseBusinessApis()) return;
    this.setData({ workLoading: true, workError: '' });
    try {
      if (this.data.workMode === 'bookings') {
        const res = await loadMyBookings(this.data.bookingFilter);
        this.setData({ bookings: res.bookings.map(mapBooking) });
      } else {
        const res = await loadMySessions(this.data.sessionDate || undefined);
        const nowMs = Date.now() + serverOffsetMs;
        this.setData({ sessions: res.sessions.map((s) => mapSession(s, nowMs)) });
      }
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      if (isApiError(e) && (e.code === 'DEVICE_UNBOUND' || e.code === 'DEVICE_MISMATCH')) {
        await this.refreshHome();
        return;
      }
      this.setData({ workError: messageOf(e) });
    } finally {
      this.setData({ workLoading: false });
    }
  },

  // ── 预约本人确认接钟（二次确认 + 提交前持久化原请求与操作编号） ──

  onConfirmBooking(e: WechatMiniprogram.TouchEvent) {
    if (!me) return;
    const id = Number((e.currentTarget.dataset as { id: number }).id);
    const target =
      this.data.bookings.find((b) => b.id === id) ||
      (this.data.pendingPreview && this.data.pendingPreview.id === id ? this.data.pendingPreview : null);
    if (!target || this.data.actingBookingId || this.data.resendingKey) return;
    if (loadPending(me.staff.id, 'tech_booking_confirm', target.id) || loadPending(me.staff.id, 'tech_booking_decline', target.id)) {
      wx.showToast({ title: '这张预约单上一笔操作还没收到结果：请先点上方的「原样重提」', icon: 'none' });
      return;
    }

    wx.showModal({
      title: '本人确认接钟',
      content: `确认接下预约单 ${target.bookingNo}（${target.startTimeText} · ${target.itemName} · 客人 ${target.guestName}）？确认后将立即回传钟房等待客人到来。`,
      confirmText: '确认接钟',
      success: (res) => {
        if (!res.confirm) return;
        void this.execConfirmBooking(target);
      },
    });
  },

  async execConfirmBooking(target: BookingCardView) {
    if (!me) return;
    this.setData({ actingBookingId: target.id });
    try {
      await this.dispatchPending(buildConfirmBookingOp(me.staff.id, target));
    } finally {
      this.setData({ actingBookingId: 0 });
      this.showPending();
    }
  },

  // ── 预约婉拒弹窗（必填原因回传钟房重派 + 提交前持久化原请求与操作编号） ──

  onOpenDecline(e: WechatMiniprogram.TouchEvent) {
    if (!me) return;
    const id = Number((e.currentTarget.dataset as { id: number }).id);
    const target =
      this.data.bookings.find((b) => b.id === id) ||
      (this.data.pendingPreview && this.data.pendingPreview.id === id ? this.data.pendingPreview : null);
    if (!target) return;
    if (loadPending(me.staff.id, 'tech_booking_confirm', target.id) || loadPending(me.staff.id, 'tech_booking_decline', target.id)) {
      wx.showToast({ title: '这张预约单上一笔操作还没收到结果：请先点上方的「原样重提」', icon: 'none' });
      return;
    }
    this.setData({
      declineOpen: true,
      declineTarget: target,
      declineReason: DECLINE_REASON_CHIPS[0],
      declineNote: '',
      declineError: '',
    });
  },

  onCloseDecline() {
    if (this.data.declineSubmitting) return;
    this.setData({ declineOpen: false, declineTarget: null, declineError: '' });
  },

  onPickDeclineChip(e: WechatMiniprogram.TouchEvent) {
    const reason = String((e.currentTarget.dataset as { reason: string }).reason || '');
    if (reason) this.setData({ declineReason: reason, declineError: '' });
  },

  onDeclineNoteInput(e: WechatMiniprogram.Input) {
    this.setData({ declineNote: e.detail.value, declineError: '' });
  },

  async onSubmitDecline() {
    const target = this.data.declineTarget;
    if (!me || !target || this.data.declineSubmitting || this.data.resendingKey) return;
    if (loadPending(me.staff.id, 'tech_booking_confirm', target.id) || loadPending(me.staff.id, 'tech_booking_decline', target.id)) {
      this.setData({ declineError: '这张预约单上一笔操作还没收到结果：请关闭弹窗点顶部的「原样重提」' });
      return;
    }
    const reason = this.data.declineReason.trim();
    const note = this.data.declineNote.trim();
    if (reason.length < 2) {
      this.setData({ declineError: '请选择或填写婉拒原因' });
      return;
    }
    if (reason === '其他原因' && note.length < 2) {
      this.setData({ declineError: '选择「其他原因」时请填写补充说明（至少 2 个字）' });
      return;
    }
    this.setData({ declineSubmitting: true, declineError: '' });
    try {
      await this.dispatchPending(buildDeclineBookingOp(me.staff.id, target, reason, note), { formField: 'declineError' });
    } finally {
      this.setData({ declineSubmitting: false });
      this.showPending();
    }
  },

  // ── 技师手机端到岗核对客人手牌起钟 / 结束服务下钟 ──

  findSessionCard(id: number): SessionCardView | null {
    return this.data.activeSessions.find((s) => s.id === id) || this.data.sessions.find((s) => s.id === id) || null;
  },

  onOpenStartSession(e: WechatMiniprogram.TouchEvent) {
    if (!me) return;
    const id = Number((e.currentTarget.dataset as { id: number }).id);
    const target = this.findSessionCard(id);
    if (!target || target.status !== 'waiting') return;
    if (loadPending(me.staff.id, 'tech_session_start', target.id)) {
      wx.showToast({ title: '这张钟单上一笔上钟还没收到结果：请先点顶部的「原样重提」', icon: 'none' });
      return;
    }
    this.setData({
      startOpen: true,
      startTarget: target,
      startTagCode: '',
      startError: '',
    });
  },

  onCloseStartSession() {
    if (this.data.startSubmitting) return;
    this.setData({ startOpen: false, startTarget: null, startTagCode: '', startError: '' });
  },

  onStartTagInput(e: WechatMiniprogram.Input) {
    this.setData({ startTagCode: e.detail.value, startError: '' });
  },

  async onSubmitStartSession() {
    const target = this.data.startTarget;
    if (!me || !target || this.data.startSubmitting || this.data.resendingKey) return;
    if (loadPending(me.staff.id, 'tech_session_start', target.id)) {
      this.setData({ startError: '这张钟单上一笔上钟还没收到结果：请关闭弹层点顶部的「原样重提」' });
      return;
    }
    const tag = this.data.startTagCode.trim();
    if (!tag) {
      this.setData({ startError: '请输入客人手牌号核对起钟' });
      return;
    }
    this.setData({ startSubmitting: true, startError: '' });
    try {
      await this.dispatchPending(buildStartSessionOp(me.staff.id, target, tag), { formField: 'startError' });
    } finally {
      this.setData({ startSubmitting: false });
      this.showPending();
    }
  },

  onOpenFinishSession(e: WechatMiniprogram.TouchEvent) {
    if (!me) return;
    const id = Number((e.currentTarget.dataset as { id: number }).id);
    const target = this.findSessionCard(id);
    if (!target || target.status !== 'serving') return;
    if (loadPending(me.staff.id, 'tech_session_finish', target.id)) {
      wx.showToast({ title: '这张钟单上一笔下钟还没收到结果：请先点顶部的「原样重提」', icon: 'none' });
      return;
    }
    const check = calcEarlyFinish(target, Date.now() + serverOffsetMs);
    this.setData({
      finishOpen: true,
      finishTarget: target,
      finishRemainingMin: check.remainingMinutes,
      finishRequiresReason: check.requiresReason,
      finishReason: '',
      finishError: '',
    });
  },

  onCloseFinishSession() {
    if (this.data.finishSubmitting) return;
    this.setData({ finishOpen: false, finishTarget: null, finishReason: '', finishError: '' });
  },

  onPickFinishChip(e: WechatMiniprogram.TouchEvent) {
    const reason = String((e.currentTarget.dataset as { reason: string }).reason || '');
    if (reason) this.setData({ finishReason: reason, finishError: '' });
  },

  onFinishReasonInput(e: WechatMiniprogram.Input) {
    this.setData({ finishReason: e.detail.value, finishError: '' });
  },

  async onSubmitFinishSession() {
    const target = this.data.finishTarget;
    if (!me || !target || this.data.finishSubmitting || this.data.resendingKey) return;
    if (loadPending(me.staff.id, 'tech_session_finish', target.id)) {
      this.setData({ finishError: '这张钟单上一笔下钟还没收到结果：请关闭弹层点顶部的「原样重提」' });
      return;
    }
    const check = calcEarlyFinish(target, Date.now() + serverOffsetMs);
    const requiresReason = check.requiresReason || this.data.finishRequiresReason;
    const reason = this.data.finishReason.trim();
    if (requiresReason && reason.length < EARLY_FINISH_REASON_MIN) {
      this.setData({
        finishRemainingMin: check.remainingMinutes,
        finishRequiresReason: true,
        finishError: `距离项目结束还剩约 ${check.remainingMinutes} 分钟（超过 ${EARLY_FINISH_THRESHOLD_MINUTES} 分钟），请填写提前结束原因（至少 ${EARLY_FINISH_REASON_MIN} 个字）`,
      });
      return;
    }
    this.setData({ finishSubmitting: true, finishError: '' });
    try {
      await this.dispatchPending(buildFinishSessionOp(me.staff.id, target, requiresReason ? reason : ''), { formField: 'finishError' });
    } finally {
      this.setData({ finishSubmitting: false });
      this.showPending();
    }
  },

  // ── 提成明细与提成申诉 ──

  onPickPeriod(e: WechatMiniprogram.TouchEvent) {
    const period = (e.currentTarget.dataset as { period: TechMobileCommissionPeriod }).period;
    if (!period || period === this.data.commissionPeriod) return;
    this.setData({ commissionPeriod: period });
    void this.loadCommissionData();
  },

  async loadCommissionData() {
    if (!this.canUseBusinessApis() || !this.data.home?.permissions.commission) return;
    this.setData({ commLoading: true, commError: '' });
    try {
      const v = await loadMyCommission(this.data.commissionPeriod);
      const lines: CommissionLineView[] = v.lines.map((l) => ({
        lineId: l.lineId,
        itemName: l.itemName,
        callTypeLabel: CALL_TYPE_LABELS[l.callType] || l.callType,
        tagCode: l.tagCode,
        checkoutNo: l.checkoutNo,
        timeText: formatDateTimeShort(l.checkoutAt),
        formula: l.formula,
        commissionText: yuanText(l.commissionCents),
        amountText: yuanText(l.amountCents),
        settled: l.settled,
        callPending: l.callPending,
        callStatus: l.callStatus ?? (l.callPending ? 'pending' : null),
        callBonusText: l.callBonusCents && l.callBonusCents > 0 ? yuanText(l.callBonusCents) : '',
        summaryForDispute: `${l.businessDate} ${l.itemName}（手牌 ${l.tagCode} · ${yuanText(l.commissionCents)}）`,
      }));
      this.setData({
        commView: v,
        commTotalText: yuanText(v.totalCents),
        commSettledText: yuanText(v.settledCents),
        commPendingText: yuanText(v.pendingCents),
        commLines: lines,
        commRuleLines: summarizeCommissionRules(v.rules.rules),
        commEffectiveAtText: v.rules.effectiveAt ? formatDateTimeShort(v.rules.effectiveAt) : '默认规则',
        commDisputes: v.disputes.map(mapDispute),
      });
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      this.setData({ commError: messageOf(e) });
    } finally {
      this.setData({ commLoading: false });
    }
  },

  onOpenDispute(e: WechatMiniprogram.TouchEvent) {
    if (!me) return;
    const ds = e.currentTarget.dataset as { lineId?: number; summary?: string };
    const lineId = ds.lineId ? Number(ds.lineId) : null;
    const ref = lineId ?? 'general';
    if (loadPending(me.staff.id, 'tech_dispute_submit', ref)) {
      wx.showToast({ title: '上一笔提成申诉还没收到结果：请先点页面顶部的「原样重提」', icon: 'none' });
      return;
    }
    this.setData({
      disputeOpen: true,
      disputeLineId: lineId,
      disputeSummary: ds.summary || '',
      disputeNote: '',
      disputeError: '',
    });
  },

  onCloseDispute() {
    if (this.data.disputeSubmitting) return;
    this.setData({ disputeOpen: false, disputeError: '' });
  },

  onDisputeNoteInput(e: WechatMiniprogram.Input) {
    this.setData({ disputeNote: e.detail.value, disputeError: '' });
  },

  async onSubmitDispute() {
    if (!me || this.data.disputeSubmitting || this.data.resendingKey) return;
    const ref = this.data.disputeLineId ?? 'general';
    if (loadPending(me.staff.id, 'tech_dispute_submit', ref)) {
      this.setData({ disputeError: '上一笔提成申诉还没收到结果：请关闭弹窗点顶部的「原样重提」' });
      return;
    }
    const note = this.data.disputeNote.trim();
    if (note.length < 2) {
      this.setData({ disputeError: '请填写异议说明（至少 2 个字）' });
      return;
    }
    this.setData({ disputeSubmitting: true, disputeError: '' });
    try {
      await this.dispatchPending(
        buildDisputeOp(me.staff.id, {
          billLineId: this.data.disputeLineId,
          summary: this.data.disputeSummary,
          note,
        }),
        { formField: 'disputeError' },
      );
    } finally {
      this.setData({ disputeSubmitting: false });
      this.showPending();
    }
  },

  // ── 早/晚班屏幕亮度调节 ──

  onPickBrightness(e: WechatMiniprogram.TouchEvent) {
    const mode = (e.currentTarget.dataset as { mode: BrightnessMode }).mode;
    if (!mode) return;
    saveBrightnessMode(mode);
    const applied = applyBrightness(mode);
    this.setData({ brightnessMode: mode, brightnessHint: applied.label });
    wx.showToast({ title: applied.label, icon: 'none' });
  },

  noop() {
    // 阻止弹层内容点击冒泡到遮罩
  },
});
