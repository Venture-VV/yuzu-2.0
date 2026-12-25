// 先占住（防并发第三期 BK19，店主 2026-12-23「要提前告诉操作员有其他人正在进行操作」「可以接手」）：谁先选中一间房、一张手牌、一张桌、一位技师就先替谁占着，
// 别人点到时当场说、能换一个也能接手，不用等到提交才失败。只提醒、不锁：占不上、取不到、关掉了，操作照常，提交时原来的核对照旧兜底。

import { presenceWho, type DeskPresence } from './desk-presence';

export const HOLD_KINDS = ['room', 'tag', 'table', 'tech', 'booking', 'wait', 'complaint', 'member'] as const;
export type HoldKind = (typeof HOLD_KINDS)[number];
/** open 开房（安排项目、只开房、开单、安排休息），arrange 往有人的多人间再安排，checkin 客房入住，move 换房到这间，close 设维修、占用，issue 发手牌；
 * seat 开台（桌台、休闲娱乐的台），shift 转台转到这桌，assign 安排这位技师，
 * handle 处理一条记录（预约、排队等房、客诉），recharge 给这位会员充值 */
export const HOLD_ACTS = ['open', 'arrange', 'checkin', 'move', 'close', 'issue', 'seat', 'shift', 'assign', 'handle', 'recharge'] as const;
export type HoldAct = (typeof HOLD_ACTS)[number];
const HOLD_ACT_TEXT: Record<HoldAct, string> = {
  open: '开这间房',
  arrange: '往这间安排客人',
  checkin: '办这间的入住',
  move: '换到这间',
  close: '停用这间',
  issue: '发这张牌',
  seat: '开这一桌',
  shift: '转台到这桌',
  assign: '安排这位技师',
  handle: '处理这一条',
  recharge: '给这位会员充值',
};
/** 卡片上、选项下面的短说法 */
const HOLD_ACT_SHORT: Record<HoldAct, string> = {
  open: '开房',
  arrange: '安排',
  checkin: '办入住',
  move: '换房到这间',
  close: '停用',
  issue: '发牌',
  seat: '开台',
  shift: '转台到这桌',
  assign: '安排',
  handle: '处理',
  recharge: '充值',
};

/** 页面在看房态、发牌，或者占着东西时多久报到一次（别的页面照旧 10 秒） */
export const HOLD_PING_MS = 3_000;
/** 选中以后最多等多久的回话：等不到就照没人占着往下走 */
export const HOLD_WAIT_MS = 1_200;
export const MAX_HOLD_CLAIMS = 40;

/** 页面报到时带的一件占位 */
export interface HoldClaim {
  /** 这一次占位的编号：换一间、换一批牌、接手都是新的一次 */
  id: string;
  kind: HoldKind;
  act: HoldAct;
  keys: string[];
  /** 进几位；整间都要的（入住、开单、换整间房）为 null */
  party: number | null;
  /** 页面看到的这间还能进几位；不限的为 null */
  seats: number | null;
  /** 系统自动挑的（自动分牌、轮钟轮到的那位）：别处手工要这一张（这一位）时让给别处 */
  auto: boolean;
  /** 我来接手 */
  take: boolean;
}

/** 别处占着的一件 */
export interface DeskHold extends Pick<DeskPresence, 'id' | 'by' | 'device' | 'sameStaff'> {
  kind: HoldKind;
  act: HoldAct;
  keys: string[];
  party: number | null;
  /** 系统自动挑的（自动分牌、轮钟轮到的那位），不是人点的 */
  auto: boolean;
  /** 什么时候占的（服务端的毫秒数） */
  since: number;
}

/** 这一件里没占上、或被别处接手了的一间（一张） */
export interface HoldClash {
  claim: string;
  key: string;
  /** 原来是自己占着的，刚被接手 */
  taken: boolean;
  by: DeskHold;
}

export interface HoldReply {
  /** 后台关掉了没有 */
  holdOn: boolean;
  holds: DeskHold[];
  clashes: HoldClash[];
}

/** 别处的几件加上自己这一件放不放得下：整间都要的和谁都放不下 */
export function holdsClash(mine: Pick<HoldClaim, 'party' | 'seats'>, theirs: readonly Pick<HoldClaim, 'party'>[]): boolean {
  if (!theirs.length) return false;
  if (mine.party === null || theirs.some((x) => x.party === null)) return true;
  return mine.seats !== null && theirs.reduce((n, x) => n + (x.party ?? 0), mine.party) > mine.seats;
}

const agoText = (since: number, now: number) => {
  const m = Math.floor((now - since) / 60_000);
  return m < 1 ? '刚刚' : `${m} 分钟前`;
};
type Said = Pick<DeskHold, 'by' | 'device' | 'sameStaff' | 'act' | 'since' | 'party'>;
/** 「小王 · 收银台1 正在开这间房（2 分钟前开始）」 */
export const holdText = (h: Said, now: number) => `${presenceWho(h)} 正在${HOLD_ACT_TEXT[h.act]}${h.act === 'arrange' && h.party ? `（${h.party} 位）` : ''}（${agoText(h.since, now)}开始）`;
/** 「小王 正在开房」：卡片上、选项下面用 */
export const holdShort = (hs: readonly Said[]) =>
  hs.length === 0 ? '' : `${hs[0]!.by} 正在${HOLD_ACT_SHORT[hs[0]!.act]}${hs[0]!.act === 'arrange' && hs[0]!.party ? ` ${hs[0]!.party} 位` : ''}${hs.length > 1 ? `，另有 ${hs.length - 1} 处` : ''}`;
