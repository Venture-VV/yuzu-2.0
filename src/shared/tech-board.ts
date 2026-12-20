// 回测整改 P09（回测 4-2，docs/YUZU_REQ_V820.md 第 10 节）：技师上钟轮播（大屏，只读）。
// 技师第 2 批（docs/TECH_1216.md 第 4 节）起页面改成候钟大屏（每个工种一列、倒计时、字幕，shared/waiting-screen.ts），
// 下面四行说的是原来的看板，接口照旧给这些（项目、区域、下一位），页面不再按项目 / 区域分列、不再筛选。
//   · 最左一列固定：排钟顺序（序号、技师号与花名、现在的状态），不跟着轮播；
//   · 右边一列一个「指标」：按项目看是一个项目一列，按区域看是一个区域一列；列里的卡片写房间、开始时间、已上钟、预计下钟，列头写下一位排钟；
//   · 列多了一屏放不下就自动翻页轮播（间隔 5–15 秒可调），能暂停、继续、手动左右翻，鼠标停在上面暂停；
//   · 数据与钟房同一份（clockroomBoard），几秒取一次；只读，没有任何改钟的入口。

import type { TechFilter } from './clockroom';
import type { ClockroomAlerts } from './clockroom-alerts';

/** 大屏多久取一次数 */
export const TECH_BOARD_REFRESH_MS = 5_000;

/** 大屏上列的技师状态（不列休假、未上牌的） */
export type TechBoardStatus = Exclude<TechFilter, 'all' | 'leave' | 'off' | 'brought'>;

/** 没选房间的钟归到哪个区域 */
export const NO_AREA = '未选房间';

export interface TechBoardTech {
  id: number;
  techNo: string;
  /** 有花名的写花名 */
  name: string;
  kind: string;
  status: TechBoardStatus;
  /** 在主工种队列里的位置（1 起）；不在队列里（休息、停牌）为 null */
  position: number | null;
  /** 技师板块第 4 批（JF1）：全店总排位；不在队列里为 null */
  totalPosition?: number | null;
  /** 兼做的工种（大屏在这几列也放他，带「兼」字）与各工种排位 */
  extraKinds?: string[];
  kindPositions?: Record<string, number>;
}

export interface TechBoardSession {
  id: number;
  technicianId: number;
  itemName: string;
  status: 'waiting' | 'serving';
  /** 房间号；没选房间为 null */
  room: string | null;
  /** 房间所在的区域（空间台账的区域，没有区域的写楼层）；没选房间为 null */
  area: string | null;
  startedAt: string | null;
  plannedEnd: string | null;
  minutes: number;
  clocks: number;
  /** 第一次叫号的时刻（8.3.44，大屏第 7 项）：待上钟的格子写「叫了 n 分钟没到」；没有叫号记录的为派钟时刻 */
  calledAt: string;
  /** 最后一次叫号的时刻（技师第 2 批跟进）；没有叫号记录的为派钟时刻；升级前的服务端没有 */
  lastCalledAt?: string;
  /**
   * 没开手机端的「叫号 → 到房」从哪一刻起算（技师板块收尾，与钟房看板、服务端起钟超时同一个起算点，见 @shared/clockroom 的 BoardSession.arriveFrom）；
   * 上钟了的为 null；升级前的服务端没有（照最后一次叫号）
   */
  arriveFrom?: string | null;
  /** 准备截止（泡池准备期派的）；没有为 null。候钟大屏（技师第 2 批）当起钟截止 */
  prepUntil: string | null;
  /** 技师手机端接单（迁移 686）：待接、已接、超时没接，与服务端记的接单、起钟截止；没走手机端的为 null */
  mobile: { status: 'pending' | 'accepted' | 'expired'; acceptDeadline: string | null; startDeadline: string | null } | null;
}

/**
 * 休息区屏顶上的最新叫号（8.3.44，大屏第 5、6 项）：今天最近叫过、钟单还在等技师到房的那一张。
 * text 是最近那一次念的那一句；firstCalledAt 是第一次叫的时刻（已叫几分钟从这里算）；recalled 为最近那一次是重叫
 */
export interface TechBoardCall {
  sessionId: number;
  text: string;
  at: string;
  firstCalledAt: string;
  recalled: boolean;
  itemName: string;
  /** 客人的手牌号（大屏只在这一行写手牌） */
  tagCode: string;
  room: string | null;
}

export interface TechBoardView {
  serverTime: string;
  businessDate: string;
  /** 排钟顺序：队列里的按位置在前，其余（休息、停牌）按技师号在后 */
  techs: TechBoardTech[];
  sessions: TechBoardSession[];
  /** 下一位排钟：队列里最靠前的空闲技师；没有为 null */
  next: { techNo: string; name: string } | null;
  /** 最新叫号（8.3.44）：没有在等到房的叫号为 null */
  latestCall: TechBoardCall | null;
  /** 筛选用：技师类型、项目、区域的清单 */
  kinds: string[];
  items: string[];
  areas: string[];
  /** 技师第 2 批跟进：各工种缺技师（第 1 批看板的 shortage，只带缺人的工种与从什么时候起等）；升级前的服务端没有 */
  shortage?: { kind: string; short: number; since: string | null }[];
  /** 技师第 3 批「技师规则 → 钟房提醒」：时限、再提醒与播报开关（候钟大屏只用这几样）；升级前的服务端没有，用默认值 */
  alerts?: Pick<ClockroomAlerts, 'acceptMinutes' | 'acceptWarnMinutes' | 'startMinutes' | 'startWarnMinutes' | 'startRepeatMinutes' | 'startRepeatTimes' | 'announce'>;
  /** 没开手机端的钟单「叫号 → 到房」的时限（分钟，第 1 批跟进 #735 照 JF5 定：开了接钟用起钟时限，没开用叫号超时）；升级前的服务端没有 */
  arriveMinutes?: number;
  /** 近 10 分钟手机端接单超时被系统处理的（第 3 批）：改派给谁、没人可派转缺技师；大屏据此念一次 */
  reassigns?: TechBoardReassign[];
}

/** 一次接单超时的系统处理（钟房日志 to_end，detail.auto = mobile_accept_timeout） */
export interface TechBoardReassign {
  id: number;
  at: string;
  /** 原技师「12 号 阿杰」 */
  from: string;
  /** 改派给的「18 号 小美」；没改派为 null */
  to: string | null;
  /** 轮钟单没人可派、转成缺技师 */
  shortage: boolean;
}
