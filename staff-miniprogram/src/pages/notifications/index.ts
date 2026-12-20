// 通知（首页铃铛点进来，docs/STAFF_MP.md 第 2.1 节，SP03）：审批结果、排班变更、工资条、公告……一条一行，没读的加粗；
// 点一条记已读，能对上小程序页面的（审批单、工资条、公告、排班……）直接跳过去；「全部标为已读」。往下滑接着取更早的。

import type { NotificationPage, OaNotification } from '../../../../src/shared/oa';
import { call, isApiError, isOffline, messageOf } from '../../utils/api';
import { computeAlignedDelay, monoNow, syncCsAlerts } from '../../utils/cs-alert';
import { shortTime } from '../../utils/format';
import { requireMe, toLogin } from '../../utils/guard';
import { pageOfLink } from '../../utils/links';
import { openPage } from '../../utils/nav';
import { largeTextOn } from '../../utils/prefs';
import { watchBuild } from '../../utils/version';

interface Row {
  id: number;
  title: string;
  body: string;
  time: string;
  unread: boolean;
  page: string;
}

const rowOf = (n: OaNotification): Row => ({ id: n.id, title: n.title, body: n.body, time: shortTime(n.createdAt), unread: !n.readAt, page: pageOfLink(n.link) ?? '' });

/** 下拉刷新与往下翻页撞在一起时只认最新的 */
let seq = 0;
let pollTimer: number | null = null;
let pollRunning = false;
let pollAnchorMono = 0;
let unwatchBuild: (() => void) | null = null;

Page({
  data: {
    large: false,
    state: 'loading',
    error: '',
    rows: [] as Row[],
    unread: 0,
    next: null as number | null,
    loadingMore: false,
    actionError: '',
  },

  onLoad() {
    unwatchBuild = watchBuild(() => {
      if (this.data.state === 'ready') this.load(true);
    });
  },

  async onShow() {
    this.setData({ large: largeTextOn() });
    if (!(await requireMe())) return;
    this.load(false);
    this.startPoll();
  },

  startPoll() {
    if (pollRunning) return;
    pollRunning = true;
    pollAnchorMono = monoNow();
    const schedule = () => {
      const { delayMs } = computeAlignedDelay(pollAnchorMono, monoNow(), 20000);
      pollTimer = setTimeout(() => {
        pollTimer = null;
        if (!pollRunning) return;
        this.load(true);
        if (pollRunning) schedule();
      }, delayMs) as unknown as number;
    };
    schedule();
  },

  onHide() {
    this.stopPoll();
  },

  onUnload() {
    this.stopPoll();
    if (unwatchBuild) unwatchBuild();
    unwatchBuild = null;
  },

  stopPoll() {
    pollRunning = false;
    pollAnchorMono = 0;
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = null;
  },

  async load(silent = false) {
    const mine = ++seq;
    try {
      const p = await call<NotificationPage>('GET', '/oa/notifications?status=all');
      if (mine !== seq) return;
      const rows = p.items.map(rowOf);
      this.setData({ rows, unread: p.unread, next: p.nextBefore, state: rows.length ? 'ready' : 'empty', error: '' });
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      if (!silent || this.data.state !== 'ready') {
        this.setData({ state: isOffline(e) ? 'offline' : 'error', error: messageOf(e) });
      }
    }
  },

  async onReachBottom() {
    const { next, loadingMore } = this.data;
    if (!next || loadingMore) return;
    this.setData({ loadingMore: true });
    try {
      const mine = seq;
      const p = await call<NotificationPage>('GET', `/oa/notifications?status=all&before=${next}`);
      if (mine !== seq) return;
      this.setData({ rows: this.data.rows.concat(p.items.map(rowOf)), next: p.nextBefore });
    } catch {
      // 下一页没取到：再往下滑会再试
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  onRetry() {
    this.setData({ state: 'loading' });
    this.load();
  },

  async onPullDownRefresh() {
    await Promise.all([this.load(), syncCsAlerts(true)]);
    wx.stopPullDownRefresh();
  },

  async onOpen(e: WechatMiniprogram.TouchEvent) {
    const id = Number(e.currentTarget.dataset.id);
    const row = this.data.rows.find((r) => r.id === id);
    if (!row) return;
    if (row.unread) {
      this.setData({ rows: this.data.rows.map((r) => (r.id === id ? { ...r, unread: false } : r)), unread: Math.max(0, this.data.unread - 1) });
      call('POST', '/oa/notifications/read', { ids: [id] }).catch(() => undefined);
    }
    if (row.page) openPage(row.page);
  },

  async onReadAll() {
    this.setData({ actionError: '' });
    try {
      await call('POST', '/oa/notifications/read', { all: true });
      this.setData({ rows: this.data.rows.map((r) => ({ ...r, unread: false })), unread: 0 });
    } catch (e) {
      this.setData({ actionError: messageOf(e) });
    }
  },
});
