// 座位屏：对客技师照片墙与刷手牌下单（技师板块第 6 批，店主 2026-12-16，docs/TECH_1216.md 第 5 节；JF14–JF17、JF21、JF23–JF25）。
// 座位屏就是绑在休息大厅床位上的包房终端（同一个终端号、同一套设备绑定，JF17）；页面固定浅色、以照片为主（1920 × 1080 横屏触摸）。
// 服务端与页面共用：几张榜怎么排、谁上墙、空闲多久回首页、钟房几分钟内能撤。
//
// 第 5 批（三张榜按近 7 个营业日、新人置顶、名册对客资料与 3 张照片）合并前的过渡口径（PR 里标「待确认」）：
//   · 人气榜按现有技师榜单的人气值（近 30 天点钟钟数，TR3）；综合榜按现有技师榜单的综合名次（钟房排位顺序）；
//   · 新人榜：入职 SEAT_NEW_DAYS 天以内的，人气值高的在前、同分入职晚的在前；
//   · 照片只有名册上那 1 张；没有简介、擅长标签，详情里不显示这两块。
// 第 5 批合并后，服务端把它的榜单与对客资料填进同一个 SeatTech 形状，页面不用改。

/** 顶部分段：新人 / 人气 / 综合 / 全部技师 */
export const SEAT_BOARDS = ['new', 'popular', 'overall', 'all'] as const;
export type SeatBoard = (typeof SEAT_BOARDS)[number];
export const SEAT_BOARD_LABELS: Record<SeatBoard, string> = { new: '新人', popular: '人气', overall: '综合', all: '全部技师' };
/** 每张榜下面那一句口径 */
export const SEAT_BOARD_NOTES: Record<SeatBoard, string> = {
  new: '入职不久、手法认真的新面孔',
  popular: '客人点名最多的技师',
  overall: '综合出单量排名',
  all: '今天在店的技师，空闲的在前',
};

/** 每张榜显示几位（「全部技师」不限） */
export const SEAT_BOARD_SIZE = 10;
/** 入职多少天以内算新人 */
export const SEAT_NEW_DAYS = 90;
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
  /** 入职第几天（没填入职日期为 null） */
  hiredDays: number | null;
  /** 新人（入职 SEAT_NEW_DAYS 天以内） */
  isNew: boolean;
  /** 人气值、综合名次（1 起）：过渡口径见文件开头 */
  popularity: number;
  overallRank: number;
}

/** GET /api/room-terminal/seat：座位屏整页 */
export interface SeatView {
  serverTime: string;
  /** 绑的床位（休息大厅） */
  bed: { spaceId: number; label: string };
  /** 工种筛选：名册的工种字典顺序，只列墙上有人的 */
  kinds: string[];
  techs: SeatTech[];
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

/**
 * 一张榜上的人（JF25：三张榜照列今天休息的、灰显；「全部技师」只列今天在店的、空闲的在前）。
 * 筛选（工种、只看空闲）在排名之后：名次是这张榜里的名次，筛掉的人不让后面的人进位。
 */
export function seatBoardOf(techs: readonly SeatTech[], board: SeatBoard, f: { kind: string | null; idleOnly: boolean }): { tech: SeatTech; rank: number | null }[] {
  const byKind = techs.filter((t) => f.kind === null || t.kind === f.kind);
  let ranked: { tech: SeatTech; rank: number | null }[];
  if (board === 'all') {
    const order: Record<SeatTechStatus, number> = { idle: 0, busy: 1, off: 2 };
    ranked = byKind
      .filter((t) => t.status !== 'off')
      .sort((a, b) => order[a.status] - order[b.status] || a.overallRank - b.overallRank)
      .map((tech) => ({ tech, rank: null }));
  } else {
    const pool = board === 'new' ? byKind.filter((t) => t.isNew) : [...byKind];
    const sorted =
      board === 'overall'
        ? pool.sort((a, b) => a.overallRank - b.overallRank)
        : board === 'popular'
          ? pool.sort((a, b) => b.popularity - a.popularity || a.overallRank - b.overallRank)
          : pool.sort((a, b) => b.popularity - a.popularity || (a.hiredDays ?? 1e9) - (b.hiredDays ?? 1e9) || a.overallRank - b.overallRank);
    ranked = sorted.slice(0, SEAT_BOARD_SIZE).map((tech, i) => ({ tech, rank: i + 1 }));
  }
  return f.idleOnly ? ranked.filter((r) => r.tech.status === 'idle') : ranked;
}

/** 照片墙右上角的状态小字：空闲 / 约 n 分钟后 / 服务中 / 今天休息 */
export function seatStatusText(t: Pick<SeatTech, 'status' | 'freeInMinutes'>): string {
  if (t.status === 'busy' && t.freeInMinutes !== null) return t.freeInMinutes <= 1 ? '马上空' : `约 ${t.freeInMinutes} 分钟后`;
  return SEAT_STATUS_LABELS[t.status];
}

/** 能不能点「选这位」：今天休息的不能下单（JF25） */
export const seatOrderable = (t: Pick<SeatTech, 'status'>) => t.status !== 'off';
