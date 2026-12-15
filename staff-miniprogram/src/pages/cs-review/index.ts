// 差评详情与部门负责人整改回复（员工小程序 1.19.0，docs/CS_REVIEWS.md）：
//   · 打开自动记已读（同步更新 cs_review_recipients 与 oa_notifications 已读状态）；
//   · 涉及任一部门的 WCP 负责人可在页内提交整改措施、预计完成日期与整改照片（最多 4 张），
//     提交走「结果待确认」（pending.ts 的 cs_review_reply），成功后消息状态立即更新为「已回复 · 待复核」；
//   · 页面开启期间每 20 秒静默同步一次，系统版本更新（watchBuild）时立即重拉。

import type { CsEvent, CsReviewDetail } from '../../../../src/shared/cs-reviews';
import type { StaffMpMe } from '../../../../src/shared/staffmp';
import { isApiError, isOffline, messageOf } from '../../utils/api';
import type { CsMsgTone, CsSignedImage } from '../../utils/cs-reviews';
import {
  CS_CLOSED_MESSAGE,
  CS_EVENT_TEXT,
  CS_STATUS_TEXT,
  buildCsReplyOp,
  csDeptNames,
  csMessageStatus,
  isCsClosedError,
  loadCsDetail,
  markCsSeen,
  signCsImages,
} from '../../utils/cs-reviews';
import { shortTime } from '../../utils/format';
import { requireMe, toLogin } from '../../utils/guard';
import type { PendingOp } from '../../utils/pending';
import { loadPending, SAVE_FAILED, sendPending } from '../../utils/pending';
import { choosePhotos, uploadPhoto } from '../../utils/photo';
import { buzz, largeTextOn } from '../../utils/prefs';
import { watchBuild } from '../../utils/version';

interface HeadRowView {
  deptKey: string;
  deptName: string;
  headName: string;
  readText: string;
  readDone: boolean;
}

interface EventRowView {
  id: number;
  kindText: string;
  staffName: string;
  time: string;
  statusText: string;
  note: string;
  ownerName: string;
  planDate: string;
  ccText: string;
  images: CsSignedImage[];
}

interface UploadedPhoto {
  id: number;
  localPath: string;
}

const MAX_REPLY_IMAGES = 4;
const POLL_MS = 20000;

let me: StaffMpMe | null = null;
let pollTimer: number | null = null;
let unwatchBuild: (() => void) | null = null;
let seenSent = false;
let seq = 0;

function buildHeadRows(d: CsReviewDetail): HeadRowView[] {
  const ccs = d.headCcs || [];
  const list = d.heads && d.heads.length ? d.heads : [{ deptKey: d.deptKey, deptName: d.deptName, head: d.head }];
  return list.map((h) => {
    const cc = ccs.find((c) => c.deptKey === h.deptKey);
    const readDone = !!(cc && cc.readAt);
    const headName = h.head ? h.head.name : cc && cc.hasHead ? cc.name : '暂无负责人';
    const readText = !h.head && !(cc && cc.hasHead) ? '未设主管' : readDone ? `已读 ${shortTime(cc!.readAt!)}` : '未读';
    return { deptKey: h.deptKey, deptName: h.deptName, headName, readText, readDone };
  });
}

function mapEventBase(e: CsEvent): EventRowView {
  const ccNames = (e.recipients || [])
    .filter((r) => r.role === 'cc')
    .map((r) => `${r.name}${r.readAt ? '（已读）' : '（未读）'}`);
  return {
    id: e.id,
    kindText: CS_EVENT_TEXT[e.kind] || e.kind,
    staffName: e.staffName,
    time: shortTime(e.createdAt),
    statusText: e.status ? CS_STATUS_TEXT[e.status] || e.status : '',
    note: e.note,
    ownerName: e.ownerName,
    planDate: e.planDate || '',
    ccText: ccNames.length ? `抄送：${ccNames.join('、')}` : '',
    images: [],
  };
}

Page({
  data: {
    large: false,
    id: 0,
    state: 'loading',
    closed: false,
    error: '',
    deptNames: '',
    occurredOn: '',
    createdByName: '',
    createdTime: '',
    statusText: '',
    msgLabel: '',
    msgTone: 'neutral' as CsMsgTone,
    content: '',
    summary: '',
    note: '',
    ownerName: '',
    canReply: false,
    needsReply: false,
    replyToCheck: false,
    replyDueText: '',
    heads: [] as HeadRowView[],
    images: [] as CsSignedImage[],
    events: [] as EventRowView[],
    // 部门负责人整改回复表单
    replyNote: '',
    planDate: '',
    replyPhotos: [] as UploadedPhoto[],
    uploading: false,
    busy: false,
    replyError: '',
    pendingText: '',
  },

  onLoad(q: Record<string, string | undefined>) {
    seenSent = false;
    if (unwatchBuild) unwatchBuild();
    this.setData({ large: largeTextOn(), id: Number(q.id) || 0 });
    unwatchBuild = watchBuild(() => {
      if (this.data.id) this.load(true);
    });
  },

  async onShow() {
    this.setData({ large: largeTextOn() });
    me = await requireMe();
    if (!me) return;
    this.showPending();
    if (!this.data.id) {
      this.setData({ state: 'error', error: '缺少差评编号，请返回重试' });
      return;
    }
    this.load(false);
    this.startPoll();
  },

  onHide() {
    this.stopPoll();
  },

  onUnload() {
    this.stopPoll();
    if (unwatchBuild) unwatchBuild();
    unwatchBuild = null;
  },

  startPoll() {
    if (pollTimer !== null) return;
    pollTimer = setInterval(() => this.load(true), POLL_MS) as unknown as number;
  },

  stopPoll() {
    if (pollTimer !== null) clearInterval(pollTimer);
    pollTimer = null;
  },

  showPending() {
    if (!me || !this.data.id) return;
    const p = loadPending(me.staff.id, 'cs_review_reply', this.data.id);
    this.setData({
      pendingText: p ? `${shortTime(new Date(p.at).toISOString())} 的「${p.label}」未收到门店系统明确回复，可能已经提交。` : '',
    });
  },

  applyDetail(d: CsReviewDetail) {
    const msg = csMessageStatus(d);
    const prevByEv: Record<number, CsSignedImage[]> = {};
    for (const ev of this.data.events) {
      if (ev.images && ev.images.length) prevByEv[ev.id] = ev.images;
    }
    const eventsDesc = (d.events || []).slice().reverse().map((e) => ({ ...mapEventBase(e), images: prevByEv[e.id] || [] }));
    this.setData({
      state: 'ready',
      closed: false,
      error: '',
      deptNames: csDeptNames(d),
      occurredOn: d.occurredOn,
      createdByName: d.createdByName,
      createdTime: shortTime(d.createdAt),
      statusText: CS_STATUS_TEXT[d.status] || d.status,
      msgLabel: msg.label,
      msgTone: msg.tone,
      content: d.content,
      summary: d.summary,
      note: d.note,
      ownerName: d.ownerName,
      canReply: d.canReply,
      needsReply: d.needsReply,
      replyToCheck: d.replyToCheck,
      replyDueText: d.replyDueAt ? shortTime(d.replyDueAt) : '',
      heads: buildHeadRows(d),
      events: eventsDesc,
    });
  },

  async hydrateImages(d: CsReviewDetail, mine: number) {
    const [orig, evImgs] = await Promise.all([
      signCsImages(d.images || []),
      Promise.all((d.events || []).slice().reverse().map(async (e) => ({ id: e.id, imgs: await signCsImages(e.images || []) }))),
    ]);
    if (mine !== seq) return;
    const byEv: Record<number, CsSignedImage[]> = {};
    for (const item of evImgs) byEv[item.id] = item.imgs;
    const nextEvents = this.data.events.map((ev) => ({ ...ev, images: byEv[ev.id] || ev.images }));
    this.setData({ images: orig, events: nextEvents });
  },

  async load(silent = false) {
    const mine = ++seq;
    try {
      const d = await loadCsDetail(this.data.id);
      if (mine !== seq) return;
      this.applyDetail(d);
      this.hydrateImages(d, mine);
      if (!seenSent) {
        seenSent = true;
        markCsSeen(d.id)
          .then((r) => {
            if (r.marked > 0)
              loadCsDetail(d.id).then(
                (fresh) => {
                  if (mine === seq) {
                    this.applyDetail(fresh);
                    this.hydrateImages(fresh, mine);
                  }
                },
                () => undefined,
              );
          })
          .catch(() => undefined);
      }
    } catch (e) {
      if (mine !== seq) return;
      if (isApiError(e) && e.status === 401) return toLogin();
      if (isCsClosedError(e)) {
        this.setData({ state: 'error', closed: true, error: CS_CLOSED_MESSAGE });
        return;
      }
      if (!silent || this.data.state !== 'ready') {
        this.setData({ state: isOffline(e) ? 'offline' : 'error', closed: false, error: messageOf(e) });
      }
    }
  },

  onRetry() {
    this.setData({ state: 'loading', closed: false, error: '' });
    this.load(false);
  },

  async onPullDownRefresh() {
    await this.load(false);
    wx.stopPullDownRefresh();
  },

  onPreviewMain(e: WechatMiniprogram.TouchEvent) {
    const url = String(e.currentTarget.dataset.url || '');
    const urls = this.data.images.map((x) => x.full).filter(Boolean);
    if (url && urls.length) wx.previewImage({ current: url, urls });
  },

  onPreviewEvent(e: WechatMiniprogram.TouchEvent) {
    const evId = Number(e.currentTarget.dataset.ev);
    const url = String(e.currentTarget.dataset.url || '');
    const ev = this.data.events.find((x) => x.id === evId);
    const urls = ev ? ev.images.map((x) => x.full).filter(Boolean) : [];
    if (url && urls.length) wx.previewImage({ current: url, urls });
  },

  onReplyInput(e: WechatMiniprogram.Input) {
    this.setData({ replyNote: e.detail.value, replyError: '' });
  },

  onPlanDate(e: WechatMiniprogram.PickerChange) {
    this.setData({ planDate: String(e.detail.value || '') });
  },

  onClearPlanDate() {
    this.setData({ planDate: '' });
  },

  async onAddPhoto() {
    if (this.data.uploading || this.data.busy) return;
    const left = MAX_REPLY_IMAGES - this.data.replyPhotos.length;
    if (left <= 0) return;
    this.setData({ uploading: true, replyError: '' });
    try {
      const paths = await choosePhotos(left, false);
      if (!paths.length) return;
      const added: UploadedPhoto[] = [];
      for (const p of paths) {
        const att = await uploadPhoto(p, 'cs-reply');
        added.push({ id: att.id, localPath: p });
      }
      this.setData({ replyPhotos: this.data.replyPhotos.concat(added) });
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      this.setData({ replyError: messageOf(e) });
    } finally {
      this.setData({ uploading: false });
    }
  },

  onRemovePhoto(e: WechatMiniprogram.TouchEvent) {
    const id = Number(e.currentTarget.dataset.id);
    this.setData({ replyPhotos: this.data.replyPhotos.filter((p) => p.id !== id) });
  },

  async onSubmitReply() {
    if (!me || this.data.busy || this.data.uploading) return;
    const note = this.data.replyNote.trim();
    if (!note) {
      this.setData({ replyError: '请先填写整改措施与责任落实情况' });
      return;
    }
    const op = buildCsReplyOp(
      me.staff.id,
      this.data.id,
      note,
      this.data.planDate || null,
      this.data.replyPhotos.map((p) => p.id),
    );
    await this.sendReply(op);
  },

  async onResendReply() {
    if (!me || this.data.busy) return;
    const op = loadPending(me.staff.id, 'cs_review_reply', this.data.id);
    if (!op) {
      this.showPending();
      return;
    }
    await this.sendReply(op);
  },

  async sendReply(op: PendingOp) {
    this.setData({ busy: true, replyError: '' });
    try {
      const r = await sendPending<CsReviewDetail>(op);
      if (r.status === 'not_sent') {
        this.setData({ replyError: SAVE_FAILED });
        return;
      }
      if (r.status === 'signed_out') return toLogin();
      if (r.status === 'blocked') {
        this.showPending();
        this.setData({ replyError: '上一条整改回复尚未收到结果，请先点击「原样重提」确认' });
        return;
      }
      if (r.status === 'ok') {
        buzz();
        this.applyDetail(r.data);
        this.hydrateImages(r.data, ++seq);
        this.setData({ replyNote: '', planDate: '', replyPhotos: [], pendingText: '' });
        wx.showToast({ title: '整改已回复，状态已更新', icon: 'success', duration: 1800 });
        return;
      }
      if (r.status === 'confirmed') {
        this.setData({ replyNote: '', planDate: '', replyPhotos: [], pendingText: '' });
        wx.showToast({ title: '整改回复已同步', icon: 'success', duration: 1800 });
        await this.load(false);
        return;
      }
      if (r.status === 'rejected') {
        this.setData({ replyError: messageOf(r.error) });
        this.showPending();
        return;
      }
      this.showPending();
      wx.showToast({ title: '未收到回复，请点「原样重提」', icon: 'none' });
    } finally {
      this.setData({ busy: false });
      this.showPending();
    }
  },
});
