/**
 * 棋牌房、轰趴房的房内登记名单与开房登记（店主 2026-12-21，docs/CRM_ROOM_FLOW.md 第 76 节）里不画页面的那几条：
 * 哪种空房开房用登记右栏、开房还差哪几样、房里登记着谁（主手牌排第一）、超过四位收起只列四位（主手牌照旧第一位）、
 * 轰趴房里谁在做康美项目（安排康美项目时这位在他那一单里加钟、加项目）。秒级用例见 tests/room-open-reg-unit.test.ts
 */
import type { RoomCard as Room } from '@shared/room-center';
import { usageHostsGuests } from '@shared/usages';
import { opensLikeTable } from './roomDeskModel';

/** 这间空房开房用登记右栏：开单即占用、不像台位那样开、能登记几位（不是按人按小时各算的） */
export const openRegFits = (r: Pick<Room, 'kind' | 'spaceId' | 'hotel' | 'businessType' | 'department' | 'usagePerson' | 'status'> & { wormhole?: unknown }) =>
  r.kind === 'party' && r.spaceId !== null && !r.hotel && !opensLikeTable(r) && !r.usagePerson && usageHostsGuests(r.businessType, []) && (r.status === 'free' || r.status === 'booked');

/** 开房还差哪几样（按顺序；空的就是填齐了，开房按钮才变成主色） */
export function openRegMissing(x: { tags: number; guests: number | null; primary: boolean; tierNeeded: boolean; tier: boolean; bookingNeeded: boolean; booking: boolean }): string[] {
  const out: string[] = [];
  if (x.tags === 0) out.push('客人手牌');
  // 待确认（第 76 节）：人数不少于登记的手牌数
  if (x.guests === null || x.guests < Math.max(1, x.tags)) out.push('人数');
  if (!x.primary) out.push('主手牌');
  if (x.tierNeeded && !x.tier) out.push('档位');
  if (x.bookingNeeded && !x.booking) out.push('确认占用预订');
  return out;
}

export interface RosterEntry {
  visitId: number;
  tagCode: string;
  /** 主手牌（房费挂他） */
  primary: boolean;
  joinedAt: string;
  /** 轰趴房里这位正在做的康美项目（没做完的钟、候排的项目）；没有为空 */
  doing: { itemName: string; text: string }[];
  /** 这位登记在这间做康美项目（加钟、加项目在他那一单里，安排康美项目时不再选他） */
  busy: boolean;
}

const STATUS_TEXT = { waiting: '等技师到房', serving: '服务中', done: '做完了' } as const;

/**
 * 房里登记着的客人（还没移出的），主手牌排第一、别的按登记先后。没加过人的使用单只有开单那一位（他就是主手牌）；
 * 看不到使用单的账户（只看房态）为空
 */
export function rosterOf(r: Pick<Room, 'usage' | 'guests'>): RosterEntry[] {
  const u = r.usage;
  if (!u) return [];
  const here = u.people?.filter((p) => p.leftAt === null) ?? [];
  const list = here.length ? here : [{ visitId: u.visitId, tagCode: u.tagCode, payer: true, joinedAt: u.openedAt }];
  const entries = list.map((p): RosterEntry => {
    const g = r.guests.find((x) => x.visitId === p.visitId);
    const doing = [
      ...(g?.sessions ?? [])
        .filter((s) => s.status !== 'done')
        .map((s) => ({ itemName: s.itemName, text: `${s.itemName} · ${s.techNo} 号${s.techName ? s.techName : ''} · ${STATUS_TEXT[s.status]}` })),
      ...(g?.pending ? [{ itemName: g.pending.itemName, text: `${g.pending.itemName} · 候排` }] : []),
    ];
    return { visitId: p.visitId, tagCode: p.tagCode, primary: p.payer, joinedAt: p.joinedAt, doing, busy: !!g };
  });
  return [...entries.filter((e) => e.primary), ...entries.filter((e) => !e.primary)];
}

/**
 * 人数框旁边的提醒（店主 2026-12-21：「人数1-99有点夸张了，这个直接去掉不显示好了，如果输入的人数过大再显示提醒就好了」）：
 * 平时不写；少于登记的手牌数写要至少几位（开房按钮灰着，RF150）；超过房间核定人数只提醒、照样能开（FJ34、RF144）。
 */
export function guestsNote(guests: number | null, tags: number, capacity: number | null): { tone: 'bad' | 'warn'; text: string } | null {
  if (guests === null) return null;
  if (guests < tags) return { tone: 'bad', text: `登记了 ${tags} 张手牌，人数至少 ${tags}` };
  if (capacity !== null && capacity > 0 && guests > capacity) return { tone: 'warn', text: `超过核定 ${capacity} 人，照样能开，不多收` };
  return null;
}

/** 收起时列几位（店主 2026-12-21：超过四位收起只列四位） */
export const ROSTER_FOLD = 4;

/** 名单列哪几位：不超过 fold 位全列；超过的收起只列前 fold 位（主手牌已经排第一，收起、展开都在第一位），hidden 是收起了几位 */
export function rosterShown<T>(list: readonly T[], expanded: boolean, fold = ROSTER_FOLD): { shown: T[]; hidden: number } {
  if (list.length <= fold || expanded) return { shown: [...list], hidden: 0 };
  return { shown: list.slice(0, fold), hidden: list.length - fold };
}

/** 右栏列「房内登记」名单的房：开着的开房计时房（棋牌房、轰趴房……，不是按人按小时各算的、不是台位那样一台一张手牌的） */
export const rosterFits = (r: Pick<Room, 'usage' | 'kind' | 'spaceId' | 'businessType' | 'department'> & { wormhole?: unknown }) =>
  r.usage?.perPerson === false && !opensLikeTable(r) && usageHostsGuests(r.businessType, []);
