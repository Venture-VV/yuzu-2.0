/**
 * 房间先占住（防并发 BK19，店主 2026-12-23）：选中一间开始开房、入住、换进去，就先替自己占着；别处正在用的当场问「换一间 / 我来接手」。
 * 一问一答的流程（入住、开单、只开房、换房……）用 run 包起来；「这一单」跟着选中的房间走，见 useOrderHold。
 * 占不上、取不到、后台关了都照常往下走，服务端提交时照旧核对。
 */
import { Hand } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { ClockroomBoard } from '@shared/clockroom';
import { holdShort, holdText, type DeskHold, type HoldAct } from '@shared/desk-hold';
import { presenceWho } from '@shared/desk-presence';
import { ROOM_STATUS_LABELS, type RoomCard as Room, type RoomGuestLookup } from '@shared/room-center';
import { useDeskHolds, useHoldsByKey, type HoldWant } from '../../lib/deskHold';
import { serverNowMs } from '../../lib/serverClock';
import { askHeldBy, keepHeld, ROOM_WORDS, useHeldRun, type HeldKeep } from './deskHeld';
import type { useAsk } from './deskKit';
import { isMultiRoom } from './roomArrangeModel';
import { canHostByHand, isPartyHost, roomName } from './roomDeskModel';
import { seatsLeft } from './roomDeskCrm';
import { oneSeat } from './roomRandom';
import { useTechHolds, type TechHolds } from './techHolds';

type Kit = ReturnType<typeof useAsk>;
type Say = (title: string, body?: string) => void;
/** 先占住再做：别处占着的先问；选了「换一间」不做。做完、退出都放开 */
export type RunHeld = (r: Room, act: HoldAct, fn: () => Promise<unknown> | unknown, party?: number | null) => Promise<void>;

/** 这间还能进几位：不限的（开着的轰趴房、在用又没填核定人数的）为 null；空着又没填核定人数的按一位算 */
export const holdSeatsOf = (r: Room): number | null => {
  if (isPartyHost(r)) return null;
  if (oneSeat(r)) return 1;
  const left = seatsLeft(r);
  return left === null ? (r.guests.length ? null : 1) : Math.max(1, left);
};
export const roomWant = (r: Room, act: HoldAct, party: number | null = null): HoldWant => ({ kind: 'room', act, keys: [r.key], party, seats: party === null ? null : holdSeatsOf(r) });
/** 往这间安排几位客人：空着的是开房，有人的是再安排 */
export const guestWant = (r: Room, party = 1): HoldWant => roomWant(r, r.guests.length || isPartyHost(r) ? 'arrange' : 'open', party);

/** 别处占着这一间时先问一句；返回要不要接手 */
export const askHeld = (kit: Kit, r: Room, by: DeskHold): Promise<boolean> => askHeldBy(kit, roomName(r), by, ROOM_WORDS);

/** 右栏上面的一句：选中的这间别处正在用 */
export function HeldNote({ holds, room }: { holds: RoomHolds; room: Room | null }) {
  const list = room ? holds.of(room) : [];
  if (!room || !list.length) return null;
  return (
    <p className="flex items-start gap-2 rounded-[14px] border border-yuzu bg-yuzu-soft/50 px-3 py-2 text-[13px] font-medium text-yuzu-deep" data-testid="room-held-note">
      <Hand className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0">
        {roomName(room)}：{list.map((h) => holdText(h, serverNowMs())).join('；')}
      </span>
    </p>
  );
}

export interface RoomHolds {
  /** 别处占着这一间的（先占的在前） */
  of: (r: Pick<Room, 'key'>) => readonly DeskHold[];
  /** 别处占着、再进一位就放不下了：自动排房跳过 */
  busy: (r: Room) => boolean;
  /** 卡片上写的「小王 正在开房」；没有变化时是同一个对象 */
  texts: ReadonlyMap<string, string>;
  run: RunHeld;
  /** 一次填好几张床位的（大厅开单）：选一张占一张；别处占着的先问，不接手返回 false */
  keep: () => HeldKeep<Room>;
  /** 技师先占住（techHolds.ts） */
  tech: TechHolds;
}

export function useRoomHolds(c: {
  kit: Kit;
  rooms: readonly Room[];
  clock: ClockroomBoard | undefined;
  no: Say;
  bad: Say;
  refetch: () => Promise<unknown>;
  refetchClock: () => Promise<unknown>;
  join: { key: string | null; clear: () => void };
}): RoomHolds {
  const latest = useRef(c);
  latest.current = c;
  const all = useHoldsByKey('room', c.refetch);
  const texts = useMemo(() => new Map([...all].map(([k, hs]) => [k, holdShort(hs)] as const)), [all]);
  const of = (r: Pick<Room, 'key'>) => all.get(r.key) ?? [];
  const nameOf = (key: string) => {
    const r = latest.current.rooms.find((x) => x.key === key);
    return r ? roomName(r) : '这间房';
  };

  // 按了「同房加人」「安排项目」、还没刷手牌：这时就占着
  const joinRoom = c.join.key ? c.rooms.find((r) => r.key === c.join.key) : undefined;
  const takeJoin = useDeskHolds(joinRoom ? [guestWant(joinRoom)] : [], ([x]) => {
    const cur = latest.current;
    const r = cur.rooms.find((y) => y.key === x!.key);
    if (x!.taken || !r) {
      cur.join.clear();
      return cur.bad(`${nameOf(x!.key)} 被 ${presenceWho(x!.by)} 接手了`, '换一间再安排');
    }
    void askHeld(cur.kit, r, x!.by).then((take) => (take ? takeJoin(x!.key) : latest.current.join.clear()));
  });

  const go = useHeldRun(c);
  const run: RunHeld = async (r, act, fn, party = null) => {
    await go({ name: roomName(r), want: roomWant(r, act, party), known: of(r), words: ROOM_WORDS }, fn);
  };
  const keep = () =>
    keepHeld<Room>({
      of,
      want: (r) => roomWant(r, 'open'),
      key: (r) => r.key,
      name: roomName,
      words: ROOM_WORDS,
      lost: '填好的还在：删掉这一行，换一张床位',
      kit: () => latest.current.kit,
      no: (a, b) => latest.current.no(a, b),
      bad: (a, b) => latest.current.bad(a, b),
    });
  const tech = useTechHolds({ kit: c.kit, clock: c.clock, no: c.no, bad: c.bad, refetch: c.refetchClock });
  return { of, keep, busy: (r) => of(r).length > 0, texts, run, tech };
}

/**
 * 「这一单」占着的房间：选中哪间就占哪间。
 *   · 别处先选了：问「换一间 / 我来接手」；换一间的，客人、项目都留着，接着排别的房；
 *   · 被别处接手了、或者还没派别处就用上了：房间空出来，别的都留着；多人间还有位置的问要不要一起进。
 */
export function useOrderHold(c: {
  kit: Kit;
  rooms: readonly Room[];
  order: { guest: RoomGuestLookup; roomKey: string | null; join: boolean } | null;
  /** 正在提交、结果待确认：房态变了是自己派进去的 */
  sending: boolean;
  no: Say;
  bad: Say;
  /** 房间空出来（客人、项目、技师都留着）；again：接着排别的房 */
  drop: (again: boolean) => void;
  /** 改成同房加人 */
  joinIn: () => void;
}): void {
  const latest = useRef(c);
  latest.current = c;
  const { order } = c;
  const room = order?.roomKey ? (c.rooms.find((r) => r.key === order.roomKey) ?? null) : null;
  const take = useDeskHolds(room ? [guestWant(room)] : [], ([x]) => {
    const cur = latest.current;
    const r = cur.rooms.find((y) => y.key === x!.key);
    if (!r || cur.order?.roomKey !== x!.key) return;
    if (x!.taken) {
      if (cur.sending) return;
      cur.drop(false);
      return cur.bad(`${roomName(r)} 被 ${presenceWho(x!.by)} 接手了`, '这一单的客人、项目都还在：换一间再派');
    }
    if (cur.kit.ask) cur.kit.done(null);
    void askHeld(cur.kit, r, x!.by).then((go) => (go ? take(x!.key) : latest.current.drop(true)));
  });

  // 选中以后、还没派之前，别处把这间用上了（或收拾、占用了）：不等提交才说
  const status = room?.status ?? null;
  const people = room?.guests.length ?? 0;
  const asked = useRef<string | null>(null);
  useEffect(() => {
    const cur = latest.current;
    if (!cur.order || !room || cur.order.join || cur.sending || canHostByHand(room)) {
      asked.current = null;
      return;
    }
    if (room.guests.some((g) => g.visitId === cur.order!.guest.visitId) || asked.current === room.key) return;
    asked.current = room.key;
    const tags = room.guests.map((g) => g.tagCode).join('、');
    const left = seatsLeft(room);
    if (room.status !== 'in_use' || !isMultiRoom(room) || !left) {
      cur.drop(false);
      return cur.bad(`${roomName(room)} 刚变成「${ROOM_STATUS_LABELS[room.status]}」${tags ? `（手牌 ${tags}）` : ''}`, '这一单的客人、项目都还在：换一间再派');
    }
    if (cur.kit.ask) cur.kit.done(null);
    void cur.kit
      .askFor({
        title: `${roomName(room)} 刚进了别的客人`,
        prompt: `手牌 ${tags} 刚排进这间，还能进 ${left} 位。要和他们一起，还是换一间？`,
        options: [
          { label: '换一间', sub: '客人、项目都留着', value: 'swap' },
          { label: '一起进这间', sub: '同房加人', value: 'join' },
        ],
      })
      .then((v) => (v === 'join' ? latest.current.joinIn() : latest.current.drop(true)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order?.roomKey, order?.join, status, people, c.sending]);
}
