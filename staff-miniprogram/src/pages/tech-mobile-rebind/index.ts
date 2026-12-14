// 技师手机端 · 换机审批（员工小程序 1.18.0，docs/TECH_MOBILE.md）：
//   · 员工提交换机申请（换机原因快捷芯片 + 补充说明，带 UUID 幂等键）、查看进度与撤回待审申请；
//   · 具备 techMobile.deviceApprove 权限的保健部负责人 / 人力行政部负责人 / 总经办可切换「待我审批」页签，在手机上直接批准或驳回换机申请。

import type { StaffMpMe } from '../../../../src/shared/staffmp';
import type { TechMobileDashboard, TechMobileRebindRow } from '../../../../src/shared/tech-mobile';
import { isApiError, isOffline, messageOf } from '../../utils/api';
import { getDeviceIdentity, maskDeviceKey } from '../../utils/device';
import { shortTime } from '../../utils/format';
import { requireMe, toLogin } from '../../utils/guard';
import type { PendingKind, PendingOp } from '../../utils/pending';
import { listPending, loadPending, SAVE_FAILED, sendPending } from '../../utils/pending';
import { buzz, largeTextOn } from '../../utils/prefs';
import {
  buildRebindDecideOp,
  buildRebindSubmitOp,
  buildRebindWithdrawOp,
  formatDateTimeShort,
  loadRebindApprovals,
  loadTechMobileHome,
  REBIND_REASON_CHIPS,
  REBIND_STATUS_LABELS,
} from '../../utils/tech-mobile';

type PageMode = 'mine' | 'approve';

const REBIND_PENDING_KINDS: readonly PendingKind[] = ['tech_rebind_submit', 'tech_rebind_withdraw', 'tech_rebind_decide'];
let me: StaffMpMe | null = null;

interface PendingBannerView {
  kind: PendingKind;
  key: string;
  text: string;
}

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
    submitting: false,
    submitError: '',
    withdrawing: false,
    resendingKey: '',
    pendingOps: [] as PendingBannerView[],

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
    });
  },

  async onShow() {
    this.setData({ large: largeTextOn() });
    me = await requireMe();
    if (!me) return;
    this.showPending();
    await this.loadAll();
  },

  showPending() {
    if (!me) return;
    const all: PendingOp[] = [];
    for (const kind of REBIND_PENDING_KINDS) {
      all.push(...listPending(me.staff.id, kind));
    }
    all.sort((a, b) => b.at - a.at);
    this.setData({
      pendingOps: all.map((p) => ({
        kind: p.kind,
        key: p.key,
        text: `${shortTime(new Date(p.at).toISOString())} 的「${p.label}」没收到门店系统的回复，可能已经提交。`,
      })),
    });
  },

  async onResendPending(e: WechatMiniprogram.TouchEvent) {
    if (!me || this.data.resendingKey || this.data.submitting || this.data.withdrawing || this.data.decidingId || this.data.rejectSubmitting) return;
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

  async dispatchPending(op: PendingOp, opts: { fromBanner?: boolean; formField?: 'submitError' | 'rejectError' } = {}) {
    const r = await sendPending<unknown>(op);
    if (r.status === 'ok' || r.status === 'confirmed') {
      buzz();
      if (op.kind === 'tech_rebind_submit') {
        this.setData({ extraNote: '', submitError: '' });
        wx.showToast({ title: '换机审批已提交', icon: 'success' });
        await this.loadAll();
      } else if (op.kind === 'tech_rebind_withdraw') {
        wx.showToast({ title: '已撤回换机申请', icon: 'success' });
        await this.loadAll();
      } else if (op.kind === 'tech_rebind_decide') {
        const isReject = (op.body as { decision?: string }).decision === 'reject';
        if (isReject) this.setData({ rejectOpen: false, rejectTarget: null, rejectError: '' });
        wx.showToast({ title: isReject ? '已驳回换机申请' : '已批准换机', icon: 'success' });
        await this.loadApprovals();
      }
      return;
    }
    if (r.status === 'signed_out') {
      toLogin();
      return;
    }
    if (r.status === 'not_sent') {
      if (opts.formField === 'submitError') this.setData({ submitError: SAVE_FAILED });
      else if (opts.formField === 'rejectError') this.setData({ rejectError: SAVE_FAILED });
      else wx.showModal({ title: '未能发出', content: SAVE_FAILED, showCancel: false });
      return;
    }
    if (r.status === 'blocked') {
      const tip = '这项操作上一笔还没收到结果：请先点页面顶部的「原样重提」';
      if (opts.formField === 'submitError') this.setData({ submitError: tip });
      else if (opts.formField === 'rejectError') this.setData({ rejectOpen: false, rejectTarget: null });
      wx.showToast({ title: tip, icon: 'none' });
      return;
    }
    if (r.status === 'rejected') {
      const msg = messageOf(r.error);
      if (!opts.fromBanner && opts.formField === 'submitError') this.setData({ submitError: msg });
      else if (!opts.fromBanner && opts.formField === 'rejectError') this.setData({ rejectError: msg });
      else wx.showModal({ title: '操作未成功', content: msg, showCancel: false });
      if (op.kind === 'tech_rebind_decide') void this.loadApprovals();
      else void this.loadAll();
      return;
    }
    // unknown（断网、超时、HTTP 5xx 等）：原请求已留在本机，关闭弹层并引导点顶部「原样重提」
    if (op.kind === 'tech_rebind_decide') this.setData({ rejectOpen: false, rejectTarget: null, rejectError: '' });
    wx.showToast({ title: '没收到门店系统的回复：请在上方点「原样重提」', icon: 'none' });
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
    if (!me || this.data.submitting || this.data.resendingKey) return;
    if (loadPending(me.staff.id, 'tech_rebind_submit')) {
      this.setData({ submitError: '上一笔换机申请还没收到结果：请先点页面顶部的「原样重提」' });
      return;
    }
    const base = this.data.pickedReason.trim();
    const extra = this.data.extraNote.trim();
    if (base === '其他原因' && extra.length < 2) {
      this.setData({ submitError: '选择「其他原因」时请填写详细说明（至少 2 个字）' });
      return;
    }
    const reason = extra ? `${base}：${extra}`.slice(0, 200) : base;
    this.setData({ submitting: true, submitError: '' });
    try {
      await this.dispatchPending(buildRebindSubmitOp(me.staff.id, reason), { formField: 'submitError' });
    } finally {
      this.setData({ submitting: false });
      this.showPending();
    }
  },

  onWithdraw() {
    const pending = this.data.pendingMine;
    if (!me || !pending || this.data.withdrawing || this.data.resendingKey) return;
    if (loadPending(me.staff.id, 'tech_rebind_withdraw', pending.id)) {
      wx.showToast({ title: '上一次撤回还没收到结果：请先点上方的「原样重提」', icon: 'none' });
      return;
    }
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
    if (!me) return;
    this.setData({ withdrawing: true });
    try {
      await this.dispatchPending(buildRebindWithdrawOp(me.staff.id, id));
    } finally {
      this.setData({ withdrawing: false });
      this.showPending();
    }
  },

  // ── 主管审批换机（批准 / 驳回，提交前持久化原请求） ──

  onApproveItem(e: WechatMiniprogram.TouchEvent) {
    if (!me) return;
    const id = Number((e.currentTarget.dataset as { id: number }).id);
    const target = this.data.approveList.find((x) => x.id === id);
    if (!target || this.data.decidingId || this.data.resendingKey) return;
    if (loadPending(me.staff.id, 'tech_rebind_decide', target.id)) {
      wx.showToast({ title: '这条审批上一笔操作还没收到结果：请先点上方的「原样重提」', icon: 'none' });
      return;
    }
    wx.showModal({
      title: '批准换机审批',
      content: `批准「${target.staffName}${target.techNo ? `（${target.techNo} 号）` : ''}」的换机申请？批准后将自动解绑其原手机、退出旧手机会话${target.newDeviceModel ? `，并绑定新设备 ${target.newDeviceModel}` : ''}。`,
      confirmText: '确认批准',
      success: (res) => {
        if (!res.confirm) return;
        void this.execApprove(target);
      },
    });
  },

  async execApprove(target: RebindCardView) {
    if (!me) return;
    this.setData({ decidingId: target.id });
    try {
      await this.dispatchPending(buildRebindDecideOp(me.staff.id, target.id, target.staffName, 'approve', '小程序端审批通过'));
    } finally {
      this.setData({ decidingId: 0 });
      this.showPending();
    }
  },

  onOpenReject(e: WechatMiniprogram.TouchEvent) {
    if (!me) return;
    const id = Number((e.currentTarget.dataset as { id: number }).id);
    const target = this.data.approveList.find((x) => x.id === id);
    if (!target) return;
    if (loadPending(me.staff.id, 'tech_rebind_decide', target.id)) {
      wx.showToast({ title: '这条审批上一笔操作还没收到结果：请先点上方的「原样重提」', icon: 'none' });
      return;
    }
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
    if (!me || !target || this.data.rejectSubmitting || this.data.resendingKey) return;
    if (loadPending(me.staff.id, 'tech_rebind_decide', target.id)) {
      this.setData({ rejectError: '这条审批上一笔操作还没收到结果：请关闭弹窗点顶部的「原样重提」' });
      return;
    }
    const note = this.data.rejectNote.trim();
    if (note.length < 2) {
      this.setData({ rejectError: '请填写驳回原因（至少 2 个字）' });
      return;
    }
    this.setData({ rejectSubmitting: true, rejectError: '' });
    try {
      await this.dispatchPending(buildRebindDecideOp(me.staff.id, target.id, target.staffName, 'reject', note), { formField: 'rejectError' });
    } finally {
      this.setData({ rejectSubmitting: false });
      this.showPending();
    }
  },

  noop() {
    // 阻止冒泡
  },
});
