// CRM「客服」板块 · 差评评查与部门联动（店主 2026-12-09，KF1–KF12，docs/CS_REVIEWS.md）。
// 客服部登记各部门差评 → 公示栏全店可看 → 客服部按顺序评查 → 每次登记、转发、评查更新都强制抄送差评所在部门的负责人（站内通知）
// → 负责人在「差评公示」里看、回复整改，回传到客服部的评查流水。页面、接口、演示数据共用这里的口径。

import { shiftDate } from './labels';

export const CS_STATUSES = ['pending', 'checking', 'rectifying', 'closed'] as const;
export type CsStatus = (typeof CS_STATUSES)[number];
export const CS_STATUS_LABELS: Record<CsStatus, string> = { pending: '待评查', checking: '已核实', rectifying: '整改中', closed: '已闭环' };

/** 状态只能按顺序往下走（KF4）：待评查 → 已核实 → 整改中 / 已闭环，整改中 → 已闭环；已闭环是终态 */
export const CS_NEXT: Record<CsStatus, readonly CsStatus[]> = { pending: ['checking'], checking: ['rectifying', 'closed'], rectifying: ['closed'], closed: [] };
/** 从 from 能不能改到 to（不改状态、只改结论与责任人也算能） */
export const canMoveStatus = (from: CsStatus, to: CsStatus): boolean => from !== 'closed' && (from === to || CS_NEXT[from].includes(to));

/** 没闭环、登记超过这么多小时的标红（KF9，代码包「超过 48 小时未处理」的口径） */
export const CS_OVERDUE_HOURS = 48;
/** 转发时能选的反馈时限（小时）；不限为 null */
export const CS_DUE_HOURS = [24, 48] as const;
/** 近一个月：今天往前 30 天（含今天） */
export const CS_MONTH_DAYS = 30;
/** 近 7 天：今天往前 7 天（含今天，与「近一个月」同一种数法，代码包 daysAgo(7)） */
export const CS_WEEK_DAYS = 7;
/** 「全部」从哪天起（差评日期不早于系统上线） */
export const CS_ALL_FROM = '2000-01-01';

/** 公示栏的日期范围快捷键（代码包第二版 2026-12-14：全部 / 近 7 天 / 近一个月 / 自定义） */
export type CsRange = 'week' | 'month' | 'all' | 'custom';
export const CS_RANGE_LABELS: Record<CsRange, string> = { week: '近 7 天', month: '近一个月', all: '全部', custom: '自定义' };

/** 快捷范围对应的起止日期（到今天为止）；自定义返回 null */
export function csRangeDates(today: string, range: CsRange): { from: string; to: string } | null {
  if (range === 'week') return { from: shiftDate(today, -CS_WEEK_DAYS), to: today };
  if (range === 'month') return { from: shiftDate(today, -CS_MONTH_DAYS), to: today };
  if (range === 'all') return { from: CS_ALL_FROM, to: today };
  return null;
}

/**
 * 改进关注榜（KF13，店主 2026-12-14「全店都能看，按时间实时更新」）：差评公示与差评评查都摆；
 * 按「近 7 天 / 近一个月 / 全部」排，页面每分钟重取一次、写完马上重取。
 */
export type CsRankRange = Exclude<CsRange, 'custom'>;
export const CS_RANK_RANGES: readonly CsRankRange[] = ['week', 'month', 'all'];

export interface CsRanking {
  range: CsRankRange;
  /** 起止日期（服务端的今天往前数；「全部」从 CS_ALL_FROM 起） */
  from: string;
  to: string;
  /** 这段时间的差评条数、涉及几个部门 */
  total: number;
  depts: number;
  /** 按部门的条数（多的在前，同数按部门名） */
  byDept: { deptKey: string; deptName: string; n: number }[];
}

/** 这段起止日期是哪个快捷范围；都不是算自定义 */
export function csRangeOf(today: string, from: string, to: string): CsRange {
  for (const r of ['week', 'month', 'all'] as const) {
    const d = csRangeDates(today, r)!;
    if (d.from === from && d.to === to) return r;
  }
  return 'custom';
}

/** 勾选的差评导出、打印时一次最多几条（与批量操作同一个上限） */
export const CS_MAX_PICK = 100;

export const CS_MAX_CONTENT = 1000;
export const CS_MAX_SUMMARY = 1000;
export const CS_MAX_NOTE = 1000;
export const CS_MAX_OWNER = 200;
export const CS_MAX_DEPTS = 20;
export const CS_MAX_OWNERS = 20;
export const CS_MAX_FORWARD_NOTE = 500;
export const CS_MAX_IMAGES = 4;

/** 差评公示应用设置（存于 settings.cs_reviews_settings，WCP 应用工作台 → 差评公示 → 设置） */
export interface CsReviewSettings {
  /** 应用总开关：关闭时员工小程序与普通员工端隐藏入口且拒绝访问，WCP 后台管理员仍可进设置页开启 */
  enabled: boolean;
}

export const DEFAULT_CS_REVIEW_SETTINGS: CsReviewSettings = {
  enabled: true,
};

export function normalizeCsReviewSettings(raw: Partial<CsReviewSettings> | null | undefined): CsReviewSettings {
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : DEFAULT_CS_REVIEW_SETTINGS.enabled,
  };
}

/** 差评涉及的一个部门（多部门选择联动） */
export interface CsReviewDept {
  key: string;
  name: string;
}

/** 差评抄送给某个部门负责人的状态 */
export interface CsHeadCc {
  deptKey: string;
  deptName: string;
  name: string;
  hasHead: boolean;
  readAt: string | null;
}

/** 差评涉及的一个部门与它现在的 WCP 负责人 */
export interface CsDeptHead {
  deptKey: string;
  deptName: string;
  head: CsHead | null;
}
/** 一次转发、批量闭环最多几条 */
export const CS_MAX_BATCH = 100;
/** 一次转发最多几位收件人（抄送的负责人另算） */
export const CS_MAX_RECIPIENTS = 20;
/** 批量闭环自动补的结论与责任人（代码包 batchBar.reviewRule） */
export const CS_BATCH_CLOSE_NOTE = '客服部批量复核完成，已闭环。';
export const CS_BATCH_CLOSE_OWNER = '客服部';

export type CsSendKind = 'submit' | 'forward' | 'review';
export const CS_SEND_KIND_LABELS: Record<CsSendKind, string> = { submit: '登记差评', forward: '转发抄送', review: '评查更新' };
export type CsEventKind = 'submit' | 'review' | 'forward' | 'reply';
export const CS_EVENT_KIND_LABELS: Record<CsEventKind, string> = { submit: '登记', review: '评查', forward: '转发', reply: '部门回复' };
export type CsSeenAction = 'view' | 'ack' | 'rectify';

/** 跨页 / 当页强制差评提醒条目（对应本人名下尚未确认留痕的差评抄送） */
export interface CsPendingAlert {
  reviewId: number;
  sendId: number;
  /** 涉及的全部部门名称（顿号拼接） */
  deptNames: string;
  /** 当前负责人分管且本次被抄送的部门名称（用于弹窗标题「提醒 XX 有一条差评」） */
  myDeptNames: string;
  /** 差评精简内容（用于强制弹窗摘要展示） */
  excerpt: string;
  occurredOn: string;
  createdAt: string;
  kind: CsSendKind;
}

/** 多部门独立查看与整改留痕（每方独立查看、独立回复，互不覆盖、互不过滤） */
export interface CsDeptTrack {
  deptKey: string;
  deptName: string;
  headId: number | null;
  headName: string;
  hasHead: boolean;
  /** 该部门负责人最近一次有效查看/确认留痕时刻 */
  readAt: string | null;
  /** 该部门在最近一次转发（或登记）后是否已由该部门负责人回复整改 */
  repliedAt: string | null;
  repliedByName: string | null;
}

/**
 * 组织架构里的一个部门与它现在的负责人（KF5：指定的在职主管，没指定按本部门在职负责人里最早建的）。
 * 负责人就是汤崎 WCP 小程序通讯录里这个部门的「主管」（店主 2026-12-14，KF19，同一个函数 oa/org.ts effectiveHead）
 */
export interface CsDepartment {
  key: string;
  name: string;
  head: CsHead | null;
}

export interface CsHead {
  id: number;
  name: string;
  empNo: string | null;
  /** 组织架构里指定的主管（false = 没指定，按本部门负责人岗位带出来的） */
  designated: boolean;
  /** 绑着汤崎 WCP 小程序：小程序「通知」里收得到抄送；没绑的只在门户铃铛里 */
  wcp: boolean;
}

/** 负责人是怎么定的、抄送在哪儿收得到（登记、转发、详情里写给客服部看） */
export function csHeadNote(h: CsHead): string {
  const who = `${h.name}${h.empNo ? `（工号 ${h.empNo}）` : ''}`;
  const how = h.designated ? '汤崎 WCP 组织架构里指定的主管' : '汤崎 WCP 组织架构里没指定主管，按本部门负责人岗位带出';
  const where = h.wcp ? '小程序「通知」与门户铃铛都收得到' : '还没绑汤崎 WCP 小程序，只在门户铃铛里收得到';
  return `${who} · ${how} · ${where}`;
}

/** 这位员工在差评这件事上是谁：所在部门、是哪几个部门的负责人、能不能管、当前待办数、未确认强制提醒与开关状态 */
export interface CsMe {
  deptKey: string | null;
  deptName: string | null;
  /** 我是哪几个部门的负责人（能回复这几个部门的差评） */
  headOf: string[];
  canManage: boolean;
  /** 应用总开关是否开启 */
  enabled: boolean;
  /** 我负责的部门里还没回复整改的未闭环差评条数（多部门各自独立计数） */
  pendingReplyCount: number;
  /** 我名下还没读的差评站内通知条数 */
  unreadNoticeCount: number;
  /** 我名下尚未查看确认留痕的未闭环差评提醒队列（跨页/当页强制提醒弹窗数据源） */
  pendingAlerts: CsPendingAlert[];
  /** 门店系统当前权威时刻 ISO（消除终端时钟误差） */
  serverNow: string;
}

export interface CsImage {
  id: number;
  url: string;
  thumbUrl: string | null;
}

/** 公示栏、队列的一行 */
export interface CsReviewRow {
  id: number;
  occurredOn: string;
  /** 主部门键（第一个选中的部门，向后兼容） */
  deptKey: string;
  /** 涉及部门展示名（多部门时以顿号拼接，单部门与旧口径一致） */
  deptName: string;
  /** 涉及的全部部门（多部门选择联动） */
  departments: CsReviewDept[];
  content: string;
  summary: string;
  status: CsStatus;
  note: string;
  ownerName: string;
  /** 实时评查多选的责任人员工编号 */
  ownerStaffIds: number[];
  version: number;
  createdAt: string;
  createdByName: string;
  /** 登记差评时的附图 */
  images: CsImage[];
  /** 实时评查与整改回复导入的附图汇总 */
  reviewImages: CsImage[];
  /** 没闭环、登记超过 48 小时 */
  overdue: boolean;
  /** 抄送给主部门负责人的最近一次：谁、看过没有；还没抄送过为 null（向后兼容） */
  headCc: { name: string; hasHead: boolean; readAt: string | null } | null;
  /** 涉及的全部部门负责人最近一次抄送状态 */
  headCcs: CsHeadCc[];
  /** 涉及的全部部门各自独立的查看与整改留痕（每方独立追踪，互不过滤） */
  deptTracks: CsDeptTrack[];
  /** 最近一次转发选的反馈时限；没有为 null */
  replyDueAt: string | null;
  lastReplyAt: string | null;
  /** 没闭环且仍有涉及部门（有负责人）尚未回复（或最近一次转发后尚未回复） */
  needsReply: boolean;
  /** 我分管的涉及部门中是否仍有未回复整改（多部门互不代消） */
  myNeedsReply: boolean;
  /** 我名下在这条差评上是否仍有未查看确认留痕的抄送/收件记录 */
  myUnreadCc: boolean;
  /** needsReply 且过了反馈时限（KF9 标红） */
  replyOverdue: boolean;
  /** 部门回复了、客服部还没再评查过：待客服部复核 */
  replyToCheck: boolean;
}

export interface CsReviewPage {
  items: CsReviewRow[];
  nextCursor: string | null;
}

export interface CsRecipient {
  role: 'to' | 'cc';
  staffId: number | null;
  deptKey: string | null;
  name: string;
  readAt: string | null;
}

export interface CsEvent {
  id: number;
  kind: CsEventKind;
  status: CsStatus | null;
  note: string;
  ownerName: string;
  ownerStaffIds: number[];
  planDate: string | null;
  staffName: string;
  createdAt: string;
  /** 这一步导入的图片（实时评查、整改回复） */
  images: CsImage[];
  /** 这一步发给了谁（登记、转发、评查更新） */
  recipients: CsRecipient[];
}

export interface CsReviewDetail extends CsReviewRow {
  events: CsEvent[];
  /** 我能不能回复（我是任一涉及部门现在的负责人、还没闭环） */
  canReply: boolean;
  /** 主部门现在的负责人（向后兼容） */
  head: CsHead | null;
  /** 涉及的全部部门与它们现在的 WCP 负责人 */
  heads: CsDeptHead[];
}

export interface CsStats {
  monthFrom: string;
  monthTo: string;
  monthCount: number;
  monthDepts: number;
  open: number;
  overdue: number;
  total: number;
  closed: number;
  /** 闭环率（整数百分比，分母是全部） */
  closeRate: number;
  sends: number;
  ccRead: number;
  ccUnread: number;
  /** 抄送时部门没有负责人的次数 */
  ccNoHead: number;
  replied: number;
  replyToCheck: number;
  /** 近一个月按部门的条数（多的在前，同数按部门名） */
  byDept: { deptKey: string; deptName: string; n: number }[];
}

export interface CsSendLog {
  id: number;
  kind: CsSendKind;
  note: string;
  dueAt: string | null;
  staffName: string;
  createdAt: string;
  reviews: { id: number; deptName: string; occurredOn: string }[];
  recipients: CsRecipient[];
}

export interface CsSendPage {
  items: CsSendLog[];
  nextCursor: string | null;
}

/**
 * 实时动态的一条（代码包第二版「实时动态」）：登记、评查、转发、部门回复按时间倒排。
 * 一次转发、一次批量闭环涉及几条差评的并成一条（同一次发送），reviews 列出涉及的差评。
 */
export interface CsActivity {
  /** 这一条里最新那步流水的编号（列表的 key） */
  id: number;
  kind: CsEventKind;
  status: CsStatus | null;
  note: string;
  staffName: string;
  createdAt: string;
  reviews: { id: number; deptName: string; content: string }[];
  /** 这一步发给了谁、抄送了哪位负责人（部门回复没有） */
  recipients: CsRecipient[];
}

/** 实时动态默认取几条 */
export const CS_ACTIVITY_LIMIT = 40;

/** 收件人 / 责任人候选：在职员工 */
export interface CsStaffOption {
  id: number;
  name: string;
  deptKey: string | null;
  deptName: string;
  /** 是否是所在部门的 WCP 负责人 */
  isHead: boolean;
}

/** 批量闭环的结果 */
export interface CsBatchResult {
  closed: number[];
  /** 没闭环的：待评查的不能直接闭环（KF4），已经闭环的不用再闭 */
  skipped: { id: number; reason: string }[];
}

/** 近一个月按部门排名（多的在前，同数按部门名的拼音顺序） */
export function rankDepts<T extends { deptName: string; n: number }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => b.n - a.n || a.deptName.localeCompare(b.deptName, 'zh-Hans-CN-u-co-pinyin'));
}
