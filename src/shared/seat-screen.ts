// 座位屏：对客技师照片墙与刷手牌下单（技师板块第 6 批，店主 2026-12-16，docs/TECH_1216.md 第 5 节；JF14–JF17、JF21、JF23–JF25）。
// 座位屏就是绑在休息大厅床位上的包房终端（同一个终端号、同一套设备绑定，JF17）；页面固定浅色、以照片为主（1920 × 1080 横屏触摸）。
// 服务端与页面共用：几张榜怎么排、谁上墙、空闲多久回首页、钟房几分钟内能撤。
//
// 三张榜的口径、谁上墙（在职、挂牌、没停牌、有照片、开了对客展示，JF14、JF22）都由第 5 批的 customerRanking（technician-ranking.ts）算好，
// 座位屏服务端只换成座位屏自己的照片地址、对客三种状态（idle / busy / off），页面照服务端给的名次画。

/** 顶部分段：新人 / 人气 / 综合 / 全部技师 */
export const SEAT_BOARDS = ['newcomer', 'popular', 'overall', 'all'] as const;
export type SeatBoard = (typeof SEAT_BOARDS)[number];
export const SEAT_BOARD_LABELS: Record<SeatBoard, string> = { newcomer: '新人', popular: '人气', overall: '综合', all: '全部技师' };
/** 每张榜下面那一句口径 */
export const SEAT_BOARD_NOTES: Record<SeatBoard, string> = {
  newcomer: '入职不久、手法认真的新面孔',
  popular: '客人点名最多的技师',
  overall: '综合出单量排名',
  all: '今天在店的技师，空闲的在前',
};

/** 整屏这么久没人碰，回到首页、清掉没完成的选择（秒） */
export const SEAT_IDLE_RESET_SECONDS = 60;
/** 下单完成页停留多久回照片墙（秒） */
export const SEAT_DONE_RESET_SECONDS = 20;
/** 钟房能撤销座位屏单的时限（分钟，JF16） */
export const SEAT_CANCEL_MINUTES = 2;
/** 撤销原因的长度 */
export const SEAT_CANCEL_REASON_MAX = 60;
/** 撤销原因的常用几条（钟房一点就填） */
export const SEAT_CANCEL_REASONS = ['客人说不是本人下的', '客人改主意了', '技师今天做不了', '项目做不了'] as const;
/** 座位屏取数据的间隔（毫秒） */
export const SEAT_POLL_MS = 15_000;

/** 照片墙上的状态：空闲 / 服务中（含暂离、派了没上）/ 今天休息（JF25） */
export type SeatTechStatus = 'idle' | 'busy' | 'off';
export const SEAT_STATUS_LABELS: Record<SeatTechStatus, string> = { idle: '空闲', busy: '服务中', off: '今天休息' };

export interface SeatTech {
  id: number;
  techNo: string;
  /** 有花名的显示花名 */
  name: string;
  /** 工种；没设为空 */
  kind: string;
  /** 「专业技师」「资深技师」 */
  gradeLabel: string;
  /** 星级 1–5；没评为 null */
  star: number | null;
  /** 照片（第一张是封面，最多 3 张）；没照片的不上墙（JF14），这里至少 1 张 */
  photos: string[];
  /** 一句话简介、擅长标签（第 5 批的对客资料；没有为空） */
  intro: string;
  specialties: string[];
  status: SeatTechStatus;
  /** 服务中的：大约几分钟后空（按计划下钟算）；派了没上、暂离的、算不出来的为 null */
  freeInMinutes: number | null;
  /** 入职第几天（没填入职日期为 null）、在本店几年（不满一年为 0） */
  hiredDays: number | null;
  yearsInStore: number | null;
  /** 新人（在新人榜上：入职天数在后台定的新人天数以内） */
  isNew: boolean;
  /** 人气值（统计周期内）；后台关了「人气值」为 null */
  popularity: number | null;
}

/** 榜上的一格（与第 5 批的 CustomerRankEntry 同形）：名次（新人榜置顶的为 null，写「店长推荐」）、前三名标识、右边那一项 */
export interface SeatRankEntry {
  techId: number;
  rank: number | null;
  podium: 1 | 2 | 3 | null;
  pinned: boolean;
  /** 新人榜 = 入职天数；人气榜 = 人气值；综合榜 = 星级（开了「写钟数」是出单量）；都没有为 null */
  value: number | null;
}

/** GET /api/room-terminal/seat：座位屏整页 */
export interface SeatView {
  serverTime: string;
  /** 绑的床位（休息大厅），只写床位号 */
  bed: { spaceId: number; label: string };
  /** 统计窗口天数（榜下面那句口径用） */
  windowDays: number;
  /** 后台「对客显示」：星级、状态、人气值、综合榜写不写钟数 */
  display: { star: boolean; status: boolean; popularity: boolean; overallClocks: boolean };
  /** 工种筛选：名册的工种字典顺序，只列墙上有人的 */
  kinds: string[];
  techs: SeatTech[];
  boards: Record<Exclude<SeatBoard, 'all'>, SeatRankEntry[]>;
  /** 全部技师：今天在店的（空闲在前，其次快空的） */
  all: number[];
}

/** 能下的一个项目（JF21：这位技师会做、能在这张床位上做；价钱按这位技师的等级，JF24） */
export interface SeatItem {
  id: number;
  name: string;
  category: string;
  /** 一钟多少分钟；没填为 null */
  durationMinutes: number | null;
  /** 价目表上这位技师这一档的价（分），屏上不算折扣 */
  priceCents: number;
  /** 「专业价」「资深价」；项目只有一个价时为空 */
  tierLabel: string;
}

/** GET /api/room-terminal/seat/techs/:id/items */
export interface SeatItemsView {
  technicianId: number;
  items: SeatItem[];
  /** 这位技师会做、但不能在床位上做的有几项（屏上写「其他项目请呼叫服务顾问」） */
  roomOnly: number;
}

/** POST /api/room-terminal/seat/tag：刷到的手牌（只读核对，确认页用）；不通过的直接报错 */
export interface SeatTagCheck {
  /** 手牌号只露后两位 */
  tagHint: string;
}

/** 一张座位屏单（屏上的完成页、查回、钟房列表） */
export interface SeatOrderView {
  id: number;
  clientKey: string;
  status: 'placed' | 'cancelled';
  bedLabel: string;
  tagHint: string;
  techNo: string;
  techName: string;
  itemName: string;
  amountCents: number;
  /** 下单时技师在忙：排的是这位技师的下一钟 */
  queued: boolean;
  createdAt: string;
  /** 钟单现在的状态：waiting 待上钟 / serving 在做 / done 下钟 / cancelled 取消 */
  sessionStatus: string;
}

/** 钟房的座位屏单：最近的，带能不能撤 */
export interface SeatOrderAdmin extends SeatOrderView {
  /** 手牌号（钟房看全号） */
  tagCode: string;
  /** 撤销截止时刻（下单后 SEAT_CANCEL_MINUTES 分钟）；钟单已经开始、已撤销的为 null */
  cancellableUntil: string | null;
  cancelReason: string;
  cancelledBy: string | null;
  cancelledAt: string | null;
}

export interface SeatOrderList {
  serverTime: string;
  orders: SeatOrderAdmin[];
}

/** 下单请求（照片墙确认页发的；带操作编号，超时只能原样重提或查回） */
export interface SeatOrderInput {
  clientKey: string;
  cardUid: string;
  technicianId: number;
  itemId: number;
  /** 屏上写的标价（分）：服务端按此刻的价目核对，对不上拒绝 */
  expectedTotal: number;
  /** 客人看到的是「排这位的下一钟」（技师在忙）；看到空闲、此刻技师刚被派走的拒绝，让客人重新确认 */
  queued: boolean;
}

export interface SeatBoardRow {
  tech: SeatTech;
  /** 名次（全部技师、新人榜置顶的为 null） */
  rank: number | null;
  pinned: boolean;
  value: number | null;
}

/**
 * 一张榜上的人：名次、顺序照服务端（第 5 批）给的；工种筛选、只看空闲在名次之后（筛掉的人不让后面的人进位）。
 * 三张榜照列今天休息的（灰显，JF25）；「全部技师」只列今天在店的。
 */
export function seatBoardOf(view: Pick<SeatView, 'techs' | 'boards' | 'all'>, board: SeatBoard, f: { kind: string | null; idleOnly: boolean }): SeatBoardRow[] {
  const byId = new Map(view.techs.map((t) => [t.id, t]));
  const rows: SeatBoardRow[] =
    board === 'all'
      ? view.all.flatMap((id) => (byId.has(id) ? [{ tech: byId.get(id)!, rank: null, pinned: false, value: null }] : []))
      : view.boards[board].flatMap((e) => (byId.has(e.techId) ? [{ tech: byId.get(e.techId)!, rank: e.rank, pinned: e.pinned, value: e.value }] : []));
  return rows.filter((r) => (f.kind === null || r.tech.kind === f.kind) && (!f.idleOnly || r.tech.status === 'idle'));
}

/** 照片墙右上角的状态小字：空闲 / 约 n 分钟后 / 服务中 / 今天休息 */
export function seatStatusText(t: Pick<SeatTech, 'status' | 'freeInMinutes'>): string {
  if (t.status === 'busy' && t.freeInMinutes !== null) return t.freeInMinutes <= 1 ? '马上空' : `约 ${t.freeInMinutes} 分钟后`;
  return SEAT_STATUS_LABELS[t.status];
}

/** 能不能点「选这位」：今天休息的不能下单（JF25） */
export const seatOrderable = (t: Pick<SeatTech, 'status'>) => t.status !== 'off';
