// 差评公示（员工小程序 1.19.0，docs/CS_REVIEWS.md）：
//   · 全店在职员工可看公示栏、改进关注榜 TOP 3 与实时动态；
//   · 涉及部门负责人顶部优先展示「待整改回复」紧急提示条，点击直达筛选与回复；
//   · 页面显示期间每 15 秒静默同步一次，系统版本更新（watchBuild）时立即重拉。

import type { CsActivity, CsMe, CsRankRange, CsRanking, CsReviewRow, CsStats } from '../../../../src/shared/cs-reviews';
import { isApiError, isOffline, messageOf } from '../../utils/api';
import type { CsMsgTone } from '../../utils/cs-reviews';
import {
  CS_CLOSED_MESSAGE,
  CS_EVENT_TEXT,
  CS_RANK_LABELS,
  CS_STATUS_TEXT,
  csDeptNames,
  csMessageStatus,
  filterCsRows,
  isCsClosedError,
  loadCsActivity,
  loadCsList,
  loadCsMe,
  loadCsRanking,
  loadCsStats,
} from '../../utils/cs-reviews';
import { shortTime } from '../../utils/format';
import { requireMe, toLogin } from '../../utils/guard';
import { largeTextOn } from '../../utils/prefs';
import { watchBuild } from '../../utils/version';

type ViewTab = 'list' | 'activity';
type ScopeMode = 'all' | 'mine';
type StatusFilter = 'all' | 'pendingReply' | 'open' | 'closed';

interface ReviewCardView {
  id: number;
  occurredOn: string;
  deptNames: string;
  content: string;
  ownerName: string;
  statusText: string;
  msgLabel: string;
  msgTone: CsMsgTone;
  overdue: boolean;
  ccSummary: string;
  createdTime: string;
}

interface RankRowView {
  rank: number;
  deptKey: string;
  deptName: string;
  n: number;
}

interface ActivityRowView {
  id: number;
  kindText: string;
  staffName: string;
  time: string;
  note: string;
  summary: string;
  reviewId: number;
}

const POLL_MS = 15000;

let pollTimer: number | null = null;
let unwatchBuild: (() => void) | null = null;
let seq = 0;
let rawRows: CsReviewRow[] = [];
let csMe: CsMe | null = null;

function mapReview(r: CsReviewRow): ReviewCardView {
  const msg = csMessageStatus(r);
  const ccs = r.headCcs && r.headCcs.length ? r.headCcs : [];
  let ccSummary = '';
  if (ccs.length) {
    const readN = ccs.filter((c) => !!c.readAt).length;
    ccSummary = `负责人抄送 ${readN}/${ccs.length} 已读`;
  } else if (r.headCc) {
    ccSummary = r.headCc.hasHead ? `抄送 ${r.headCc.name} · ${r.headCc.readAt ? '已读' : '未读'}` : '部门暂无负责人';
  }
  return {
    id: r.id,
    occurredOn: r.occurredOn,
    deptNames: csDeptNames(r),
    content: r.content,
    ownerName: r.ownerName,
    statusText: CS_STATUS_TEXT[r.status] || r.status,
    msgLabel: msg.label,
    msgTone: msg.tone,
    overdue: r.overdue || r.replyOverdue,
    ccSummary,
    createdTime: shortTime(r.createdAt),
  };
}

function mapActivity(a: CsActivity): ActivityRowView {
  const first = a.reviews && a.reviews.length ? a.reviews[0] : null;
  const suffix = a.reviews.length > 1 ? ` 等 ${a.reviews.length} 条` : '';
  const summary = first ? `${first.deptName} · ${first.content.slice(0, 32)}${first.content.length > 32 ? '…' : ''}${suffix}` : '';
  return {
    id: a.id,
    kindText: CS_EVENT_TEXT[a.kind] || a.kind,
    staffName: a.staffName,
    time: shortTime(a.createdAt),
    note: a.note,
    summary,
    reviewId: first ? first.id : 0,
  };
}

Page({
  data: {
    large: false,
    state: 'loading',
    closed: false,
    error: '',
    tab: 'list' as ViewTab,
    scope: 'all' as ScopeMode,
    statusFilter: 'all' as StatusFilter,
    deptFilter: '',
    deptFilterName: '',
    rankRange: 'month' as CsRankRange,
    rankRanges: [
      { key: 'week', label: CS_RANK_LABELS.week },
      { key: 'month', label: CS_RANK_LABELS.month },
      { key: 'all', label: CS_RANK_LABELS.all },
    ],
    hasMineDepts: false,
    pendingReplyCount: 0,
    unreadNoticeCount: 0,
    stats: null as CsStats | null,
    rankTop: [] as RankRowView[],
    rankTotal: 0,
    items: [] as ReviewCardView[],
    activities: [] as ActivityRowView[],
    nextCursor: null as string | null,
    loadingMore: false,
    updatedTime: '',
  },

  onLoad(q: Record<string, string | undefined>) {
    const scope: ScopeMode = q.scope === 'mine' ? 'mine' : 'all';
    const statusFilter: StatusFilter = q.only === 'pending' ? 'pendingReply' : 'all';
    const deptFilter = q.dept || '';
    this.setData({ large: largeTextOn(), scope, statusFilter, deptFilter });
    unwatchBuild = watchBuild(() => {
      this.refresh(true);
    });
  },

  async onShow() {
    this.setData({ large: largeTextOn() });
    if (!(await requireMe())) return;
    this.refresh(false);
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
    pollTimer = setInterval(() => this.refresh(true), POLL_MS) as unknown as number;
  },

  stopPoll() {
    if (pollTimer !== null) clearInterval(pollTimer);
    pollTimer = null;
  },

  mineDeptKeys(): string[] {
    if (!csMe) return [];
    const keys: string[] = [];
    for (const k of csMe.headOf || []) if (keys.indexOf(k) < 0) keys.push(k);
    if (csMe.deptKey && keys.indexOf(csMe.deptKey) < 0) keys.push(csMe.deptKey);
    return keys;
  },

  applyFilter() {
    const mineKeys = this.mineDeptKeys();
    const filtered = filterCsRows(rawRows, {
      mineDepts: mineKeys,
      onlyMine: this.data.scope === 'mine' && !this.data.deptFilter,
      onlyPendingReply: this.data.statusFilter === 'pendingReply',
    });
    this.setData({ items: filtered.map(mapReview) });
  },

  serverStatusParam(): string {
    const sf = this.data.statusFilter;
    if (sf === 'pendingReply' || sf === 'open') return 'open';
    if (sf === 'closed') return 'closed';
    return 'all';
  },

  async refresh(silent = false) {
    const mine = ++seq;
    try {
      const m = await loadCsMe();
      if (mine !== seq) return;
      csMe = m;
      if (!m.enabled && !m.canManage) {
        this.setData({ state: 'error', closed: true, error: CS_CLOSED_MESSAGE });
        return;
      }
      const mineKeys = this.mineDeptKeys();
      const singleDept = this.data.deptFilter || (this.data.scope === 'mine' && mineKeys.length === 1 ? mineKeys[0]! : '');
      const [stats, ranking, page, act] = await Promise.all([
        loadCsStats(),
        loadCsRanking(this.data.rankRange),
        loadCsList({ dept: singleDept || undefined, status: this.serverStatusParam(), limit: 50 }),
        loadCsActivity(30),
      ]);
      if (mine !== seq) return;
      rawRows = page.items;
      const rankTop = (ranking.byDept || []).slice(0, 3).map((d, idx) => ({ rank: idx + 1, deptKey: d.deptKey, deptName: d.deptName, n: d.n }));
      this.setData({
        state: 'ready',
        closed: false,
        error: '',
        hasMineDepts: mineKeys.length > 0,
        pendingReplyCount: m.pendingReplyCount,
        unreadNoticeCount: m.unreadNoticeCount,
        stats,
        rankTop,
        rankTotal: ranking.total,
        activities: act.map(mapActivity),
        nextCursor: page.nextCursor,
        updatedTime: shortTime(new Date().toISOString()),
      });
      this.applyFilter();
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

  async reloadList() {
    const mine = ++seq;
    const mineKeys = this.mineDeptKeys();
    const singleDept = this.data.deptFilter || (this.data.scope === 'mine' && mineKeys.length === 1 ? mineKeys[0]! : '');
    try {
      const page = await loadCsList({ dept: singleDept || undefined, status: this.serverStatusParam(), limit: 50 });
      if (mine !== seq) return;
      rawRows = page.items;
      this.setData({ nextCursor: page.nextCursor });
      this.applyFilter();
    } catch (e) {
      if (isApiError(e) && e.status === 401) return toLogin();
      wx.showToast({ title: messageOf(e), icon: 'none' });
    }
  },

  async onLoadMore() {
    if (!this.data.nextCursor || this.data.loadingMore) return;
    this.setData({ loadingMore: true });
    try {
      const mineKeys = this.mineDeptKeys();
      const singleDept = this.data.deptFilter || (this.data.scope === 'mine' && mineKeys.length === 1 ? mineKeys[0]! : '');
      const page = await loadCsList({ dept: singleDept || undefined, status: this.serverStatusParam(), before: this.data.nextCursor, limit: 50 });
      rawRows = rawRows.concat(page.items);
      this.setData({ nextCursor: page.nextCursor });
      this.applyFilter();
    } catch (e) {
      wx.showToast({ title: messageOf(e), icon: 'none' });
    } finally {
      this.setData({ loadingMore: false });
    }
  },

  onRetry() {
    this.setData({ state: 'loading', closed: false, error: '' });
    this.refresh(false);
  },

  async onPullDownRefresh() {
    await this.refresh(false);
    wx.stopPullDownRefresh();
  },

  onJumpPending() {
    this.setData({ tab: 'list', scope: 'mine', statusFilter: 'pendingReply', deptFilter: '', deptFilterName: '' });
    this.reloadList();
  },

  onTab(e: WechatMiniprogram.TouchEvent) {
    const tab = String(e.currentTarget.dataset.tab || 'list') as ViewTab;
    if (tab === this.data.tab) return;
    this.setData({ tab });
  },

  onScope(e: WechatMiniprogram.TouchEvent) {
    const scope = String(e.currentTarget.dataset.scope || 'all') as ScopeMode;
    if (scope === this.data.scope && !this.data.deptFilter) return;
    this.setData({ scope, deptFilter: '', deptFilterName: '' });
    this.reloadList();
  },

  onStatus(e: WechatMiniprogram.TouchEvent) {
    const statusFilter = String(e.currentTarget.dataset.status || 'all') as StatusFilter;
    if (statusFilter === this.data.statusFilter) return;
    this.setData({ statusFilter });
    this.reloadList();
  },

  async onRankRange(e: WechatMiniprogram.TouchEvent) {
    const range = String(e.currentTarget.dataset.range || 'month') as CsRankRange;
    if (range === this.data.rankRange) return;
    this.setData({ rankRange: range });
    try {
      const ranking: CsRanking = await loadCsRanking(range);
      const rankTop = (ranking.byDept || []).slice(0, 3).map((d, idx) => ({ rank: idx + 1, deptKey: d.deptKey, deptName: d.deptName, n: d.n }));
      this.setData({ rankTop, rankTotal: ranking.total });
    } catch (err) {
      wx.showToast({ title: messageOf(err), icon: 'none' });
    }
  },

  onPickDept(e: WechatMiniprogram.TouchEvent) {
    const key = String(e.currentTarget.dataset.key || '');
    const name = String(e.currentTarget.dataset.name || '');
    if (!key) return;
    this.setData({ tab: 'list', scope: 'all', deptFilter: key, deptFilterName: name });
    this.reloadList();
  },

  onClearDept() {
    this.setData({ deptFilter: '', deptFilterName: '' });
    this.reloadList();
  },

  onOpenReview(e: WechatMiniprogram.TouchEvent) {
    const id = Number(e.currentTarget.dataset.id);
    if (!id) return;
    wx.navigateTo({ url: `/pages/cs-review/index?id=${id}` });
  },
});
