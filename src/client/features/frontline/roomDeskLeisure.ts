/**
 * 休闲娱乐「房间」页刷到手牌以后做什么（店主 2026-12-16，docs/CRM_ROOM_FLOW.md 第 59 节）：虫洞、电竞房「开台的流程还是跟台位那边的流程是一样的操作」，
 * 只有轰趴房能安排康美养生的项目，轰趴房先开房、开了房才给房里的客人安排（照康美那一单）。
 * 从 RoomDeskPage.tsx 拆出来（页面不过 1500 行）；不是 hook，每次画页面调一次，拿的都是这一次的选中、房间与动作。
 * 开、结束都先选中那一间、下一次画页面时再做（later）：房间动作认的是画页面时选中的那间，同一下里直接做会提交到原来选中的那间
 */
import type { RoomCard as Room, RoomCenterBoard, RoomGuestLookup } from '@shared/room-center';
import { toHalfWidth } from '@shared/halfwidth';
import { usagePrimary } from '@shared/usages';
import type { useAsk } from './deskKit';
import type { useHotelOps } from './roomDeskHotel';
import type { RoomHolds } from './roomDeskHolds';
import { opensLikeTable, partyOpen, roomName } from './roomDeskModel';
import { leaveWormhole, leisureChoices, leisureTagRoute, openWormhole, type WormholeCtx } from './roomDeskTableLike';

/** 刷到的手牌（不再问），虫洞按入场的区带上性别 */
export type LaterPreset = { tag?: string; zone?: RoomGuestLookup['zone'] | null };
/** 选中以后再做的：table = 跟台位一样开（电竞房、虫洞），leave = 结束这张手牌开着的那一间，party = 用刷到的手牌开单计时，end = 轰趴房结束计时 */
export type LeisureLater = 'table' | 'leave' | 'party' | 'end';

export interface LeisureCtx {
  kit: ReturnType<typeof useAsk>;
  rooms: Room[];
  /** 这一页现在列出来的（页签、筛选以后的） */
  shown: Room[];
  sel: Room | null;
  /** 按了 F8「安排康美项目」的那一间 */
  joinRoom: string | null;
  board: RoomCenterBoard | undefined;
  /** 钟房派钟 / 项目安排（能给轰趴房里的客人开这一单）；前台操作（虫洞下单） */
  dispatcher: boolean;
  arranger: boolean;
  frontdesk: boolean;
  bill: WormholeCtx['bill'];
  moves: WormholeCtx['moves'];
  hotel: ReturnType<typeof useHotelOps>;
  /** 先占住（防并发 BK19） */
  holds: RoomHolds;
  say: WormholeCtx['say'];
  no: WormholeCtx['no'];
  refresh: WormholeCtx['refresh'];
  select: (key: string) => void;
  /** 选中这一间、下一次画页面时再做 */
  later: (r: Room, act: LeisureLater, p?: LaterPreset) => void;
  /** 给这位客人开康美那一单，房间就是 into（按最新的页面走） */
  openGuest: (g: RoomGuestLookup, into: string) => boolean;
  /** 棋牌房、轰趴房开房用右栏的开房登记（店主 2026-12-21，第 76 节）：用了返回 true，刷到的手牌先登记上 */
  openForm: (r: Room, tag?: string) => boolean;
}

export function leisureDesk(c: LeisureCtx) {
  const { kit, sel, no } = c;
  const worm: WormholeCtx = {
    kit,
    canOpen: c.frontdesk,
    canLeave: c.frontdesk || c.dispatcher,
    fee: c.board?.wormholeFee ?? null,
    bill: c.bill,
    moves: c.moves,
    say: c.say,
    no,
    refresh: c.refresh,
  };
  /** 开空着的这一间：虫洞下单，电竞房开台（不问人数），轰趴房、娱乐室等开房登记（第 76 节；按人按小时的照旧一句句问） */
  const openHere = async (r: Room, p: LaterPreset = {}) =>
    r.wormhole
      ? c.holds.run(r, 'open', () => openWormhole(worm, r, p))
      : opensLikeTable(r)
        ? c.hotel.openUsage(r, { tag: p.tag, table: true })
        : c.openForm(r, p.tag)
          ? undefined
          : c.hotel.openUsage(r, { tag: p.tag });
  /** 结束：虫洞离开，别的结束计时 */
  const leave = (r: Room) => (r.wormhole ? leaveWormhole(worm, r) : c.hotel.endUsage(r));
  /** 刷了手牌要给开着的轰趴房里的客人安排康美项目：要「钟房派钟」或「项目安排」（与这一页开单同一组）；房间就是那一间 */
  const itemsIn = (r: Room, g: RoomGuestLookup | null): boolean => {
    if (!c.dispatcher && !c.arranger) {
      no(`给 ${roomName(r)} 的客人安排康美项目要「钟房派钟」或「项目安排」权限`, '请钟房或康美部安排');
      return false;
    }
    if (!g) return false;
    c.select(r.key);
    const ok = c.openGuest(g, r.key);
    if (ok && !g.registeredIn) no(`给 ${roomName(r)} 的手牌 ${g.tagCode} 安排康美项目`, '敲项目名或首字母，回车；房间就是这一间');
    return ok;
  };
  /**
   * 刷到（敲了）一张手牌、没在安排时（照台位）：这张手牌开着的电竞房、虫洞问结束；开着的轰趴房问安排项目还是结束；
   * 选中的是开着的轰趴房就给这位客人安排项目；选中空着的就开它；别的问「开哪一间」。返回 false 是没接这张手牌
   */
  const tag = (code: string, g: RoomGuestLookup | null): boolean => {
    // 按了 F8「安排康美项目」的轰趴房：刷谁的手牌就给谁安排（开房的那位也一样）
    const joined = c.joinRoom ? c.rooms.find((x) => x.key === c.joinRoom) : undefined;
    if (joined && partyOpen(joined)) return itemsIn(joined, g);
    const route = leisureTagRoute(c.rooms, sel, code);
    if (route.kind === 'end') return (c.later(route.room, 'leave'), true);
    if (route.kind === 'items') return itemsIn(route.room, g);
    if (route.kind === 'open') return (c.later(route.room, 'table', { tag: code, zone: g?.zone }), true);
    if (route.kind === 'party') return (c.later(route.room, 'party', { tag: code }), true);
    if (route.kind === 'opener') {
      const r = route.room;
      c.select(r.key);
      void kit
        .askFor({
          title: `手牌 ${code} · ${roomName(r)}`,
          prompt: '这张手牌开着这间轰趴房：给这位客人安排康美项目，还是结束计时？',
          options: [
            { label: '安排康美项目', sub: '房间就是这一间，敲项目名或首字母', value: 'items' },
            { label: '结束计时', sub: '费用按店里的规则算，挂到手牌；房间转待清', value: 'end' },
          ],
        })
        .then((v) => (v === 'items' ? void itemsIn(r, g) : v === 'end' ? c.later(r, 'end') : undefined));
      return true;
    }
    const mine = leisureChoices(c.shown, sel);
    const list = mine.length
      ? mine
      : leisureChoices(
          c.rooms.filter((x) => x.department === 'leisure'),
          sel,
        );
    if (!list.length) {
      no('没有空着的电竞房、虫洞，也没有开着的轰趴房', '轰趴房：选中空着的那一间回车开单计时，开了再刷手牌安排康美项目');
      return false;
    }
    void kit
      .askFor({
        title: `开台 · 手牌 ${code}`,
        prompt: `开哪一间？回车开第一间${list.length > 1 ? '，或按数字键选' : ''}；敲房号也行`,
        options: list.map((x) => ({
          label: roomName(x.room),
          sub:
            x.act === 'items'
              ? `轰趴房开着${x.room.usage ? `（主手牌 ${usagePrimary(x.room.usage).tagCode}）` : ''}：安排康美项目`
              : x.room.status === 'booked'
                ? '已预订'
                : x.room.wormhole
                  ? '虫洞 · 空闲'
                  : '空闲',
          value: x.room.key,
        })),
        placeholder: '回车开第一间，或敲房号',
      })
      .then((v) => {
        if (v === null) return;
        const hit = list.find((x) => x.room.key === v) ?? list.find((x) => x.room.code.toUpperCase() === toHalfWidth(v).trim().toUpperCase());
        if (!hit) return no(`「${v.trim()}」不在可开的这几间里`, '按数字键选，或敲列出来的房号');
        if (hit.act === 'items') return void itemsIn(hit.room, g);
        c.later(hit.room, 'table', { tag: code, zone: g?.zone });
      });
    return true;
  };
  return { tag, openHere, leave };
}
