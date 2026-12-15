// 差评公示（员工小程序 1.19.0，docs/CS_REVIEWS.md）：
//   · 走员工小程序端口白名单直通 /api/staffmp/cs-reviews/*；
//   · 部门负责人整改回复走「结果待确认」（pending.ts 的 cs_review_reply），带 UUID 幂等操作编号。

import type {
  CsActivity,
  CsDepartment,
  CsImage,
  CsMe,
  CsRankRange,
  CsRanking,
  CsReviewDetail,
  CsReviewPage,
  CsReviewRow,
  CsStats,
  CsStatus,
} from '../../../src/shared/cs-reviews';
import type { StaffMpMediaLink } from '../../../src/shared/staffmp';
import { absoluteUrl, call, isApiError } from './api';
import type { PendingOp } from './pending';
import { uuid } from './uuid';

export const CS_STATUS_TEXT: Record<CsStatus, string> = {
  pending: '待评查',
  checking: '已核实',
  rectifying: '整改中',
  closed: '已闭环',
};

export const CS_EVENT_TEXT: Record<string, string> = {
  submit: '登记差评',
  review: '评查更新',
  forward: '转发抄送',
  reply: '部门整改回复',
};

export const CS_RANK_LABELS: Record<CsRankRange, string> = {
  week: '近 7 天',
  month: '近一个月',
  all: '全部',
};

export const CS_CLOSED_MESSAGE = '差评公示应用当前已关闭，如需使用请联系管理员在 WCP 应用工作台重新开启。';

export type CsMsgTone = 'danger' | 'warn' | 'info' | 'success' | 'neutral';

export interface CsMessageStatus {
  label: string;
  tone: CsMsgTone;
}

/** 是否因为应用总开关关闭而被拒绝 */
export function isCsClosedError(err: unknown): boolean {
  return isApiError(err) && err.code === 'CS_REVIEWS_CLOSED';
}

/** 差评涉及部门的展示名（多部门按顿号拼接） */
export function csDeptNames(row: Pick<CsReviewRow, 'deptName' | 'departments'>): string {
  if (row.departments && row.departments.length) return row.departments.map((d) => d.name).join('、');
  return row.deptName;
}

/** 一条差评的消息与整改状态徽章（让部门负责人一眼看出是否待回复或已回执） */
export function csMessageStatus(row: Pick<CsReviewRow, 'status' | 'needsReply' | 'replyOverdue' | 'replyToCheck' | 'overdue'>): CsMessageStatus {
  if (row.status === 'closed') return { label: '已闭环', tone: 'success' };
  if (row.replyOverdue) return { label: '超时未回复', tone: 'danger' };
  if (row.replyToCheck) return { label: '已回复 · 待复核', tone: 'info' };
  if (row.needsReply) return { label: '待整改回复', tone: 'warn' };
  if (row.overdue) return { label: '超 48 小时未闭环', tone: 'danger' };
  return { label: CS_STATUS_TEXT[row.status] || row.status, tone: 'neutral' };
}

/** 构造部门负责人整改回复的幂等写操作（走 pending.ts 结果待确认） */
export function buildCsReplyOp(staffId: number, reviewId: number, note: string, planDate: string | null, imageIds: number[]): PendingOp {
  const cleanNote = note.trim();
  const clientKey = uuid();
  return {
    staffId,
    kind: 'cs_review_reply',
    ref: reviewId,
    key: clientKey,
    path: `/cs-reviews/${reviewId}/reply`,
    body: {
      clientKey,
      note: cleanNote,
      planDate: planDate || null,
      imageIds,
    },
    at: Date.now(),
    label: `整改回复「${cleanNote.slice(0, 12)}${cleanNote.length > 12 ? '…' : ''}」`,
  };
}

/** 查询当前员工在差评公示的身份、待回复数、未读通知数与开关状态 */
export function loadCsMe(): Promise<CsMe> {
  return call<CsMe>('GET', '/cs-reviews/me');
}

export function loadCsDepartments(): Promise<CsDepartment[]> {
  return call<CsDepartment[]>('GET', '/cs-reviews/departments');
}

export function loadCsStats(): Promise<CsStats> {
  return call<CsStats>('GET', '/cs-reviews/stats');
}

export function loadCsRanking(range: CsRankRange): Promise<CsRanking> {
  return call<CsRanking>('GET', `/cs-reviews/ranking?range=${range}`);
}

export function loadCsActivity(limit = 30): Promise<CsActivity[]> {
  return call<CsActivity[]>('GET', `/cs-reviews/activity?limit=${limit}`);
}

export interface CsListQuery {
  dept?: string;
  status?: string;
  q?: string;
  before?: string;
  limit?: number;
}

export function loadCsList(query: CsListQuery = {}): Promise<CsReviewPage> {
  const pairs: string[] = [`limit=${query.limit || 50}`];
  if (query.dept) pairs.push(`dept=${encodeURIComponent(query.dept)}`);
  if (query.status) pairs.push(`status=${encodeURIComponent(query.status)}`);
  if (query.q && query.q.trim()) pairs.push(`q=${encodeURIComponent(query.q.trim())}`);
  if (query.before) pairs.push(`before=${encodeURIComponent(query.before)}`);
  return call<CsReviewPage>('GET', `/cs-reviews?${pairs.join('&')}`);
}

/** 按「我的部门 / 全店」与「仅看待整改回复」筛选（支持同一负责人分管多个部门） */
export function filterCsRows(
  rows: readonly CsReviewRow[],
  opts: { mineDepts?: readonly string[]; onlyMine?: boolean; onlyPendingReply?: boolean },
): CsReviewRow[] {
  let out = rows.slice();
  if (opts.onlyMine && opts.mineDepts && opts.mineDepts.length) {
    const mine = new Set(opts.mineDepts);
    out = out.filter((r) => {
      const keys = r.departments && r.departments.length ? r.departments.map((d) => d.key) : [r.deptKey];
      return keys.some((k) => mine.has(k));
    });
  }
  if (opts.onlyPendingReply) {
    out = out.filter((r) => r.needsReply && r.status !== 'closed');
  }
  return out;
}

export function loadCsDetail(id: number): Promise<CsReviewDetail> {
  return call<CsReviewDetail>('GET', `/cs-reviews/${id}`);
}

export function markCsSeen(id: number): Promise<{ marked: number }> {
  return call<{ marked: number }>('POST', `/cs-reviews/${id}/seen`, {});
}

export interface CsSignedImage {
  id: number;
  thumb: string;
  full: string;
}

/** 把差评/评查/整改附件换成本次会话的短时展示地址（<image> 不能带 Authorization 头） */
export async function signCsImages(list: readonly CsImage[]): Promise<CsSignedImage[]> {
  const out: CsSignedImage[] = [];
  for (const img of list) {
    try {
      const thumbLink = await call<StaffMpMediaLink>('POST', '/media', { kind: img.thumbUrl ? 'thumb' : 'attachment', id: img.id });
      const fullLink = img.thumbUrl ? await call<StaffMpMediaLink>('POST', '/media', { kind: 'attachment', id: img.id }) : thumbLink;
      out.push({ id: img.id, thumb: absoluteUrl(thumbLink.url), full: absoluteUrl(fullLink.url) });
    } catch {
      // 单张图片签地址失败不挡整页显示
    }
  }
  return out;
}
