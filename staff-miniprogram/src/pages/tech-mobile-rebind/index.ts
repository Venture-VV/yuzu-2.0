// 技师手机端 · 换机审批（员工小程序 1.18.0，docs/TECH_MOBILE.md）：
//   · 员工提交换机申请（换机原因快捷芯片 + 补充说明，带 UUID 幂等键）、查看进度与撤回待审申请；
//   · 具备 techMobile.deviceApprove 权限的保健部负责人 / 人力行政部负责人 / 总经办可切换「待我审批」页签，在手机上直接批准或驳回换机申请。

import type { TechMobileDashboard, TechMobileRebindRow } from '../../../../src/shared/tech-mobile';
import { isApiError, isOffline, messageOf } from '../../utils/api';
import { getDeviceIdentity, maskDeviceKey } from '../../utils/device';
import { requireMe, toLogin } from '../../utils/guard';
import { buzz, largeTextOn } from '../../utils/prefs';
import {
  decideRebindApproval,
  formatDateTimeShort,
  loadRebindApprovals,
  loadTechMobileHome,
  REBIND_REASON_CHIPS,
  REBIND_STATUS_LABELS,
  submitRebindRequest,
  withdrawRebindRequest,
} from '../../utils/tech-mobile';
import { uuid } from '../../utils/uuid';

type PageMode = 'mine' | 'approve';

interface RebindCardView extends TechMobileRebindRow {
  statusLabel: string;
  createdAtText: string;
  decidedAtText: string;
  oldBoundAtText: string;
}

function mapRebind(r: TechMobileRebindRow): RebindCardView {
  return {
    ...r,
    statusLabel: REBIND_STATUS_LABELS[r.status] || r.status,
    createdAtText: formatDateTimeShort(r.createdAt),
    decidedAtText: formatDateTimeShort(r.decidedAt),
    oldBoundAtText: formatDateTimeShort(r.oldBoundAt),
  };
}

Page({
  data: {
    large: false,
    pageState: 'loading' as 'loading' | 'error' | 'offline' | 'ready',
    errorText: '',

    mode: 'mine' as PageMode,
    canApprove: false,
    canUse: false,

    home: null as TechMobileDashboard | null,
    localDeviceModel: '',
    localDeviceOs: '',
    localDeviceMask: '',
    activeBoundAtText: '',
    pendingMine: null as RebindCardView | null,
    myHistory: [] as RebindCardView[],

    reasonChips: [...REBIND_REASON_CHIPS],
    pickedReason: REBIND_REASON_CHIPS[0] as string,
    extraNote: '',
    submitClientKey: '',
    submitting: false,
    submitError: '',
    withdrawing: false,

    // 主管审批视角
    approveLoading: false,
    approveError: '',
    approveList: [] as RebindCardView[],
    pendingApproveCount: 0,
    decidingId: 0,

    // 驳回弹窗
    rejectOpen: false,
    rejectTarget: null as RebindCardView | null,
    rejectNote: '',
    rejectError: '',
    rejectSubmitting: false,
  },

  onLoad(options?: Record<string, string | undefined>) {
    const dev = getDeviceIdentity();
    this.setData({
      large: largeTextOn(),
      mode: options?.mode === 'approve' ? 'approve' : 'mine',
      localDeviceModel: dev.deviceModel,
      localDeviceOs: dev.deviceOs,
      localDeviceMask: maskDeviceKey(dev.deviceKey),
      submitClientKey: uuid(),
    });
  },

  async onShow() {
    this.setData({ large: largeTextOn() });
    const me = await requireMe();
    if (!me) return;
    await this.loadAll();
  },

  async onPullDownRefresh() {
    await this.loadAll();
    wx.stopPullDownRefresh();
  },

  async loadAll() {
    if (!this.data.home) this.setData({ pageState: 'loading' });
    try {
      const home = await loadTechMobileHome();
      const canApprove = home.permissions.deviceApprove;
      const canUse = home.permissions.use;
      let mode = this.data.mode;
      if (mode === 'approve' && !canApprove) mode = 'mine';
      if (mode === 'mine' && !canUse && canApprove) mode = 'approve';
      this.setData({
        pageState: 'ready',
        errorText: '',
        home,
        canApprove,
        canUse,
        mode,
        activeBoundAtText: formatDateTimeShort(home.device.active?.boundAt),
        pendingMine: home.device.pendingRebind ? mapRebind(home.device.pendingRebind) : null,
        myHistory: home.device.recentRebinds.map(mapRebind),
      });
      if (canApprove) await this.loadApprovals();
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      this.setData({ pageState: isOffline(e) ? 'offline' : 'error', errorText: messageOf(e) });
    }
  },

  async loadApprovals() {
    this.setData({ approveLoading: true, approveError: '' });
    try {
      const res = await loadRebindApprovals();
      const list = res.requests.map(mapRebind);
      this.setData({
        approveList: list,
        pendingApproveCount: list.filter((x) => x.status === 'pending').length,
      });
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      this.setData({ approveError: messageOf(e) });
    } finally {
      this.setData({ approveLoading: false });
    }
  },

  onRetry() {
    void this.loadAll();
  },

  onSwitchMode(e: WechatMiniprogram.TouchEvent) {
    const mode = (e.currentTarget.dataset as { mode: PageMode }).mode;
    if (!mode || mode === this.data.mode) return;
    this.setData({ mode });
    if (mode === 'approve' && this.data.canApprove) void this.loadApprovals();
  },

  // ── 员工提交与撤回换机审批 ──

  onPickReason(e: WechatMiniprogram.TouchEvent) {
    const reason = String((e.currentTarget.dataset as { reason: string }).reason || '');
    if (reason) this.setData({ pickedReason: reason, submitError: '' });
  },

  onNoteInput(e: WechatMiniprogram.Input) {
    this.setData({ extraNote: e.detail.value, submitError: '' });
  },

  async onSubmitRebind() {
    if (this.data.submitting) return;
    const base = this.data.pickedReason.trim();
    const extra = this.data.extraNote.trim();
    if (base === '其他原因' && extra.length < 2) {
      this.setData({ submitError: '选择「其他原因」时请填写详细说明（至少 2 个字）' });
      return;
    }
    const reason = extra ? `${base}：${extra}`.slice(0, 200) : base;
    const clientKey = this.data.submitClientKey || uuid();
    this.setData({ submitting: true, submitError: '', submitClientKey: clientKey });
    try {
      await submitRebindRequest(reason, clientKey);
      buzz();
      wx.showToast({ title: '换机审批已提交', icon: 'success' });
      this.setData({ extraNote: '', submitClientKey: uuid(), submitting: false });
      await this.loadAll();
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      this.setData({
        submitting: false,
        submitError: isOffline(e) ? '网络中断，再次点击「提交换机审批」会沿用同一编号安全重试' : messageOf(e),
      });
    }
  },

  onWithdraw() {
    const pending = this.data.pendingMine;
    if (!pending || this.data.withdrawing) return;
    wx.showModal({
      title: '撤回换机申请',
      content: '确认撤回这条待审批的换机申请吗？撤回后如需换机可重新提交。',
      confirmText: '确认撤回',
      success: (res) => {
        if (!res.confirm) return;
        void this.execWithdraw(pending.id);
      },
    });
  },

  async execWithdraw(id: number) {
    this.setData({ withdrawing: true });
    try {
      await withdrawRebindRequest(id);
      buzz();
      wx.showToast({ title: '已撤回换机申请', icon: 'success' });
      await this.loadAll();
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      wx.showModal({ title: '撤回失败', content: messageOf(e), showCancel: false });
    } finally {
      this.setData({ withdrawing: false });
    }
  },

  // ── 主管审批换机（批准 / 驳回） ──

  onApproveItem(e: WechatMiniprogram.TouchEvent) {
    const id = Number((e.currentTarget.dataset as { id: number }).id);
    const target = this.data.approveList.find((x) => x.id === id);
    if (!target || this.data.decidingId) return;
    wx.showModal({
      title: '批准换机审批',
      content: `批准「${target.staffName}${target.techNo ? `（${target.techNo} 号）` : ''}」的换机申请？批准后将自动解绑其原手机、退出旧手机会话${target.newDeviceModel ? `，并绑定新设备 ${target.newDeviceModel}` : ''}。`,
      confirmText: '确认批准',
      success: (res) => {
        if (!res.confirm) return;
        void this.execApprove(target.id);
      },
    });
  },

  async execApprove(id: number) {
    this.setData({ decidingId: id });
    try {
      await decideRebindApproval(id, 'approve', '小程序端审批通过');
      buzz();
      wx.showToast({ title: '已批准换机', icon: 'success' });
      await this.loadApprovals();
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      wx.showModal({ title: '审批失败', content: messageOf(e), showCancel: false });
    } finally {
      this.setData({ decidingId: 0 });
    }
  },

  onOpenReject(e: WechatMiniprogram.TouchEvent) {
    const id = Number((e.currentTarget.dataset as { id: number }).id);
    const target = this.data.approveList.find((x) => x.id === id);
    if (!target) return;
    this.setData({ rejectOpen: true, rejectTarget: target, rejectNote: '', rejectError: '' });
  },

  onCloseReject() {
    if (this.data.rejectSubmitting) return;
    this.setData({ rejectOpen: false, rejectTarget: null, rejectError: '' });
  },

  onRejectNoteInput(e: WechatMiniprogram.Input) {
    this.setData({ rejectNote: e.detail.value, rejectError: '' });
  },

  async onSubmitReject() {
    const target = this.data.rejectTarget;
    if (!target || this.data.rejectSubmitting) return;
    const note = this.data.rejectNote.trim();
    if (note.length < 2) {
      this.setData({ rejectError: '请填写驳回原因（至少 2 个字）' });
      return;
    }
    this.setData({ rejectSubmitting: true, rejectError: '' });
    try {
      await decideRebindApproval(target.id, 'reject', note);
      buzz();
      this.setData({ rejectOpen: false, rejectTarget: null, rejectSubmitting: false });
      wx.showToast({ title: '已驳回换机申请', icon: 'success' });
      await this.loadApprovals();
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      this.setData({ rejectSubmitting: false, rejectError: messageOf(e) });
    }
  },

  noop() {
    // 阻止冒泡
  },
});
