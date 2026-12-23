// 防并发每周冲突统计（BK31，店主 2026-12-23「按方案开工」；docs/PENDING_DECISIONS.md「防并发」）：
// 看提前拦下了多少次、还有多少次到提交才被退回，哪一类地方最多。只记次数，不记是谁、哪位客人。

/** 哪一类地方。库里存的就是这些词，改名要写迁移 */
export const CONFLICT_PLACES = ['pay', 'bill', 'repeat', 'guest', 'room', 'tag', 'table', 'tech', 'booking', 'wait', 'complaint', 'member'] as const;
export type ConflictPlace = (typeof CONFLICT_PLACES)[number];
export const CONFLICT_PLACE_LABELS: Record<ConflictPlace, string> = {
  pay: '收款',
  bill: '账单（结账、加单）',
  repeat: '重复点同样的',
  guest: '同一位客人安排项目',
  room: '房间',
  tag: '发手牌',
  table: '桌台、台位',
  tech: '技师',
  booking: '预约',
  wait: '排队等房',
  complaint: '客诉',
  member: '会员充值',
};

/** asked 动手之前问了一句；taken 问了以后选「我来接手」；dodged 自动排房、自动分牌自己换开了；late 到提交才被退回 */
export const CONFLICT_OUTCOMES = ['asked', 'taken', 'dodged', 'late'] as const;
export type ConflictOutcome = (typeof CONFLICT_OUTCOMES)[number];

/**
 * 哪些报错算「被别处抢先了」。只收两处同时做才常见的：状态刚被改过、刚被占走、刚结了账。
 * 填错、没权限、规则不许的不算；ASKED 的两种是还没动手先问一句，不算退回。
 */
const LATE = new Map<string, ConflictPlace>(
  Object.entries({
    PAY_TX_PENDING: 'pay',
    PRICE_CHANGED: 'bill',
    VISIT_CHANGED: 'bill',
    VISIT_CLOSED: 'bill',
    BILL_CLOSED: 'bill',
    BILL_LOCKED: 'bill',
    TABLE_CLOSED: 'bill',
    ROOM_STATE_MOVED: 'room',
    ROOM_TAKEN: 'room',
    ROOM_IN_USE: 'room',
    ROOM_FULL: 'room',
    TAG_OCCUPIED: 'tag',
    TABLE_TAKEN: 'table',
    TABLE_IN_USE: 'table',
    TABLE_CHANGED: 'table',
    TECHNICIAN_BUSY: 'tech',
    TECHNICIAN_NOT_IDLE: 'tech',
    BOOKING_CHANGED: 'booking',
    BOOKING_CLOSED: 'booking',
    BOOKING_STAGE: 'booking',
    WAIT_NOT_WAITING: 'wait',
    WAIT_BUSY: 'wait',
    COMPLAINT_RESOLVED: 'complaint',
  } as const),
);
const ASKED = new Map<string, ConflictPlace>([
  ['BILL_SETTLING', 'bill'],
  ['REPEAT_ORDER', 'repeat'],
]);

export function conflictOfCode(code: string): { place: ConflictPlace; outcome: ConflictOutcome } | null {
  const late = LATE.get(code);
  if (late) return { place: late, outcome: 'late' };
  const asked = ASKED.get(code);
  return asked ? { place: asked, outcome: 'asked' } : null;
}

export type ConflictCounts = Record<ConflictOutcome, number>;
export const noConflicts = (): ConflictCounts => ({ asked: 0, taken: 0, dodged: 0, late: 0 });
export interface ConflictWeek {
  /** 这七天的第一天、最后一天（门店时区的自然日） */
  from: string;
  to: string;
  places: { place: ConflictPlace; counts: ConflictCounts }[];
  total: ConflictCounts;
}
export interface ConflictStats {
  /** 最近的在前 */
  weeks: ConflictWeek[];
  /** 最早记到哪一天；还没有记录是 null */
  since: string | null;
}

/** 提前拦下的占多少：（提前问的 + 自动避开的）÷（再加上到提交才被退回的）；都没有时是 null */
export function caughtEarly(c: ConflictCounts): number | null {
  const early = c.asked + c.dodged;
  return early + c.late ? Math.round((early / (early + c.late)) * 100) : null;
}
