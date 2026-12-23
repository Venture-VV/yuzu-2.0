/**
 * 房态右栏就地做的两步（店主 2026-12-21，docs/CRM_ROOM_FLOW.md 第 76 节）：棋牌房、轰趴房的「开房登记」（roomDeskOpenReg.tsx），
 * 开着的轰趴房「安排康美项目」先选给谁做（roomDeskArrangePick.tsx）。从 RoomDeskPage.tsx 拆出来（页面不过 1500 行）：
 * 页面只管把右栏换成 node、刷卡转进 swipe、光标不在这一栏时的按键转进 key；换了选中的房间这一步就收起
 */
import { useEffect, useRef, useState } from 'react';
import { presenceWho } from '@shared/desk-presence';
import type { RoomCard as Room, RoomGuestLookup } from '@shared/room-center';
import { useDeskHolds } from '../../lib/deskHold';
import type { CardMessage, DeskCardHit } from './deskCard';
import type { useAsk } from './deskKit';
import { askHeld, roomWant } from './roomDeskHolds';
import type { useHotelOps } from './roomDeskHotel';
import { ArrangePickBox } from './roomDeskArrangePick';
import { OpenRegBox, type SideHandle } from './roomDeskOpenReg';
import { roomName } from './roomDeskModel';
import { openRegFits } from './roomDeskRoster';

type Panel = { kind: 'open'; roomKey: string; first: string[] } | { kind: 'arrange'; roomKey: string };

export function useSidePanel(c: {
  sel: Room | null;
  now: number;
  hotel: ReturnType<typeof useHotelOps>;
  /** 能查手牌（钟房派钟、项目安排） */
  canLookup: boolean;
  canOperate: boolean;
  /** 先占住（防并发 BK19） */
  kit: ReturnType<typeof useAsk>;
  bad: (title: string, body?: string) => void;
  no: (title: string, body?: string) => void;
  /** 给这位客人开康美那一单，房间就是 into（按最新的页面走） */
  openGuest: (g: RoomGuestLookup, into: string) => boolean;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const handle = useRef<SideHandle | null>(null);
  const latest = useRef(c);
  latest.current = c;
  const selKey = c.sel?.key ?? null;
  const room = panel && c.sel?.key === panel.roomKey ? c.sel : null;
  const close = (why?: string) => {
    setPanel(null);
    handle.current = null;
    if (why) latest.current.no(why);
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  // 换了选中的房间：这一步收起
  useEffect(() => setPanel((p) => (p && p.roomKey !== selKey ? null : p)), [selKey]);
  // 开房登记时这间被别处开了、收拾了，安排康美项目时这间结束了：收起
  const stale = !!room && !!panel && (panel.kind === 'open' ? !(room.status === 'free' || room.status === 'booked') : !room.usage && !room.usageOpen);
  useEffect(() => {
    if (stale && room) closeRef.current(`${roomName(room)}刚有变化，这一步收起了`);
  }, [stale, room]);

  // 开房登记开着就替自己占着这间（防并发 BK19）；被接手、换一间时已经刷过的手牌留给下一间
  const carry = useRef<string[]>([]);
  const leave = () => {
    carry.current = handle.current?.tags?.() ?? [];
    close();
  };
  const take = useDeskHolds(room && panel?.kind === 'open' && !stale ? [roomWant(room, 'open')] : [], ([x]) => {
    const cur = latest.current;
    if (!room || c.hotel.ops.open.pending || c.hotel.ops.open.state.phase === 'busy') return;
    const rest = () => (carry.current.length ? `刷过的 ${carry.current.length} 张手牌留着：换一间点「开房」就带过去` : '换一间再开');
    if (x!.taken) return (leave(), cur.bad(`${roomName(room)} 被 ${presenceWho(x!.by)} 接手了`, rest()));
    void askHeld(cur.kit, room, x!.by).then((go) => (go ? take(x!.key) : (leave(), latest.current.no('换一间开', rest()))));
  });

  /** 空着的棋牌房、轰趴房开房：右栏换成开房登记；first 是刷了手牌再选这间时先登记的那一张 */
  const openForm = (r: Room, first?: string) => {
    if (!c.canOperate) return c.no('开单、入住要「客房入住、退房」权限');
    if (c.hotel.ops.open.pending) return c.no(`${roomName(r)}上一笔开单结果待确认`, '先在右边查回、重提或作废');
    setPanel({ kind: 'open', roomKey: r.key, first: [...new Set([...carry.current, ...(first ? [first] : [])])] });
    carry.current = [];
  };
  /** 开着的轰趴房安排康美项目：右栏列出房里登记的客人，选一位 */
  const arrange = (r: Room) => setPanel({ kind: 'arrange', roomKey: r.key });
  const node =
    room && panel && !stale ? (
      panel.kind === 'open' ? (
        <OpenRegBox key={`open:${panel.roomKey}`} room={room} now={c.now} first={panel.first} canLookup={c.canLookup} hotel={c.hotel} handle={handle} onClose={close} onOpened={() => close()} />
      ) : (
        <ArrangePickBox key={`arrange:${panel.roomKey}`} room={room} handle={handle} onPick={(g) => latest.current.openGuest(g, room.key)} onClose={close} />
      )
    ) : null;
  return {
    on: node !== null,
    node,
    /** 开房登记时右栏不列技师牌（店主 2026-12-21：「技师牌不应该在开房这里出现，应该是安排项目才有这个东西」） */
    hideTechs: node !== null && panel?.kind === 'open',
    fits: openRegFits,
    openForm,
    arrange,
    close,
    opKey: panel ? `side:${panel.kind}:${panel.roomKey}` : null,
    /** 页面读卡转进来：登记这一张 / 选这一位 */
    swipe: async (hit: DeskCardHit, say: (m: CardMessage) => void): Promise<boolean> => {
      const h = handle.current;
      if (!h) return false;
      const r = await h.swipe(hit.code);
      say({ tone: r.ok ? 'ok' : 'error', text: r.text });
      return r.ok;
    },
    /** 光标不在这一栏时页面的按键 */
    key: (e: KeyboardEvent) => handle.current?.key(e),
  };
}
