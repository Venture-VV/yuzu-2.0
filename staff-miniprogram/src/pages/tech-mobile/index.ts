// 技师手机端（员工小程序 1.18.0，docs/TECH_MOBILE.md）：
// 工作台「功能模块 → 技师手机端」，覆盖：
//   · 一人一机首次绑定与异机拦阻（引导提交换机审批）；
//   · 工作台：上牌状态、排位、待本人确认预约高亮卡、最近一次回执、今日钟数/提成概览、实时收派钟提醒流水；
//   · 预约与钟单：钟房推送的预约单（本人二次确认接钟回传钟房 / 婉拒必填原因）、本人今日/近期钟单；
//   · 提成：今日/近 7 天/本月只读提成明细、当前生效规则、提成异议申诉；
//   · 我的：部门岗位权限边界、一人一机绑定与换机审批入口、主管换机审批入口、早/晚班护眼屏幕亮度调节。

import type {
  TechMobileBookingItem,
  TechMobileCommissionPeriod,
  TechMobileCommissionView,
  TechMobileDashboard,
  TechMobileDisputeRow,
  TechMobileReminderItem,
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
import { requireMe, toLogin } from '../../utils/guard';
import { openPage } from '../../utils/nav';
import { buzz, largeTextOn } from '../../utils/prefs';
import {
  bindCurrentDevice,
  CALL_TYPE_LABELS,
  CONFIRM_STATUS_LABELS,
  confirmMyBooking,
  DECLINE_REASON_CHIPS,
  declineMyBooking,
  DISPUTE_STATUS_LABELS,
  formatDateTimeShort,
  formatShortTime,
  loadMyBookings,
  loadMyCommission,
  loadMySessions,
  loadTechMobileHome,
  PERIOD_LABELS,
  shiftIsoDate,
  SESSION_STATUS_LABELS,
  submitCommissionDispute,
  summarizeCommissionRules,
  TECH_MOBILE_LOCKED_TEXT,
  TECH_STATE_LABELS,
  techMobileEntryOpen,
  yuanText,
} from '../../utils/tech-mobile';
import { uuid } from '../../utils/uuid';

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
  startText: string;
  endText: string;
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
  summaryForDispute: string;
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

function mapSession(s: TechMobileSessionItem): SessionCardView {
  return {
    ...s,
    statusLabel: SESSION_STATUS_LABELS[s.status] || s.status,
    callTypeLabel: CALL_TYPE_LABELS[s.callType] || s.callType,
    startText: formatShortTime(s.startedAt || s.createdAt),
    endText: s.endedAt ? formatShortTime(s.endedAt) : '',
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

    // 操作中状态
    binding: false,
    actingBookingId: 0,

    // 婉拒弹窗
    declineOpen: false,
    declineTarget: null as BookingCardView | null,
    declineChips: [...DECLINE_REASON_CHIPS],
    declineReason: DECLINE_REASON_CHIPS[0] as string,
    declineNote: '',
    declineClientKey: '',
    declineSubmitting: false,
    declineError: '',

    // 提成申诉弹窗
    disputeOpen: false,
    disputeLineId: null as number | null,
    disputeSummary: '',
    disputeNote: '',
    disputeClientKey: '',
    disputeSubmitting: false,
    disputeError: '',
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
    this.setData({ large: largeTextOn() });
    const me = await requireMe();
    if (!me) return;
    if (!techMobileEntryOpen(me.entries)) {
      this.setData({ pageState: 'locked', lockedText: TECH_MOBILE_LOCKED_TEXT });
      return;
    }
    await this.refreshHome();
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
      this.setData({
        pageState: 'ready',
        errorText: '',
        home,
        techStateLabel: home.technician ? TECH_STATE_LABELS[home.technician.todayState] || home.technician.todayState : '未关联档案',
        boundAtText: formatDateTimeShort(home.device.active?.boundAt),
        pendingPreview: home.pendingBookingPreview ? mapBooking(home.pendingBookingPreview) : null,
        latestReceipt: home.latestReceipt ? mapBooking(home.latestReceipt) : null,
        recentReminders: home.recentReminders.map(mapReminder),
        todaySettledText: yuanText(home.todayStats.settledCommissionCents),
        todayPendingText: yuanText(home.todayStats.pendingCommissionCents),
        sessionDate: this.data.sessionDate || today,
        sessionDateOptions: dateOpts,
      });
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
    if (this.data.binding) return;
    this.setData({ binding: true });
    try {
      await bindCurrentDevice();
      buzz();
      wx.showToast({ title: '本机绑定成功', icon: 'success' });
      await this.refreshHome();
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      wx.showModal({ title: '无法绑定本机', content: messageOf(e), showCancel: false });
    } finally {
      this.setData({ binding: false });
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
        this.setData({ sessions: res.sessions.map(mapSession) });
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

  // ── 预约本人确认接钟（二次确认，带 UUID 幂等） ──

  onConfirmBooking(e: WechatMiniprogram.TouchEvent) {
    const id = Number((e.currentTarget.dataset as { id: number }).id);
    const target =
      this.data.bookings.find((b) => b.id === id) ||
      (this.data.pendingPreview && this.data.pendingPreview.id === id ? this.data.pendingPreview : null);
    if (!target || this.data.actingBookingId) return;

    wx.showModal({
      title: '本人确认接钟',
      content: `确认接下预约单 ${target.bookingNo}（${target.startTimeText} · ${target.itemName} · 客人 ${target.guestName}）？确认后将立即回传钟房等待客人到来。`,
      confirmText: '确认接钟',
      success: (res) => {
        if (!res.confirm) return;
        void this.execConfirmBooking(target, uuid());
      },
    });
  },

  async execConfirmBooking(target: BookingCardView, clientKey: string) {
    this.setData({ actingBookingId: target.id });
    try {
      await confirmMyBooking(target.id, target.version, clientKey);
      buzz();
      wx.showToast({ title: '已确认并回传钟房', icon: 'success' });
      await this.refreshHome();
      if (this.data.activeTab === 'work') await this.loadWorkData();
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      if (isOffline(e)) {
        wx.showModal({
          title: '网络中断 · 结果待确认',
          content: '无法确认门店系统是否已收到本次接钟确认，点击「原样重提」会沿用原操作编号安全重试，不会重复确认。',
          confirmText: '原样重提',
          cancelText: '稍后刷新',
          success: (m) => {
            if (m.confirm) void this.execConfirmBooking(target, clientKey);
            else void this.refreshHome();
          },
        });
      } else {
        wx.showModal({ title: '确认失败', content: messageOf(e), showCancel: false });
        void this.refreshHome();
      }
    } finally {
      this.setData({ actingBookingId: 0 });
    }
  },

  // ── 预约婉拒弹窗（必填原因回传钟房重派） ──

  onOpenDecline(e: WechatMiniprogram.TouchEvent) {
    const id = Number((e.currentTarget.dataset as { id: number }).id);
    const target =
      this.data.bookings.find((b) => b.id === id) ||
      (this.data.pendingPreview && this.data.pendingPreview.id === id ? this.data.pendingPreview : null);
    if (!target) return;
    this.setData({
      declineOpen: true,
      declineTarget: target,
      declineReason: DECLINE_REASON_CHIPS[0],
      declineNote: '',
      declineClientKey: uuid(),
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
    if (!target || this.data.declineSubmitting) return;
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
    const clientKey = this.data.declineClientKey || uuid();
    this.setData({ declineSubmitting: true, declineError: '', declineClientKey: clientKey });
    try {
      await declineMyBooking(target.id, target.version, reason, note, clientKey);
      buzz();
      this.setData({ declineOpen: false, declineTarget: null, declineSubmitting: false });
      wx.showToast({ title: '已婉拒并通知钟房', icon: 'success' });
      await this.refreshHome();
      if (this.data.activeTab === 'work') await this.loadWorkData();
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      this.setData({
        declineSubmitting: false,
        declineError: isOffline(e) ? '网络中断，点击「确认婉拒」会沿用同一编号安全重试' : messageOf(e),
      });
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
    const ds = e.currentTarget.dataset as { lineId?: number; summary?: string };
    const lineId = ds.lineId ? Number(ds.lineId) : null;
    this.setData({
      disputeOpen: true,
      disputeLineId: lineId,
      disputeSummary: ds.summary || '',
      disputeNote: '',
      disputeClientKey: uuid(),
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
    if (this.data.disputeSubmitting) return;
    const note = this.data.disputeNote.trim();
    if (note.length < 2) {
      this.setData({ disputeError: '请填写异议说明（至少 2 个字）' });
      return;
    }
    const clientKey = this.data.disputeClientKey || uuid();
    this.setData({ disputeSubmitting: true, disputeError: '', disputeClientKey: clientKey });
    try {
      await submitCommissionDispute({
        billLineId: this.data.disputeLineId,
        summary: this.data.disputeSummary,
        note,
        clientKey,
      });
      buzz();
      this.setData({ disputeOpen: false, disputeSubmitting: false });
      wx.showToast({ title: '提成申诉已提交', icon: 'success' });
      await this.loadCommissionData();
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      this.setData({
        disputeSubmitting: false,
        disputeError: isOffline(e) ? '网络中断，点击「提交申诉」会沿用同一编号安全重试' : messageOf(e),
      });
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
