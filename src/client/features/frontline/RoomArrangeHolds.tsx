/**
 * 「项目安排」页的先占住（防并发 BK19，店主 2026-12-23）：每一位选好的房间替这一批占着。
 *   · 选房弹窗里写着谁正在用哪间，自动排房跳过；
 *   · 自动排的那间别处先选了：这几位自动另排一间；手选的问「换一间 / 我来接手」；
 *   · 被接手了：只把房间空出来，手牌、项目、技师都留着。
 */
import { useRef, useState, type ReactNode } from 'react';
import { holdShort, holdText, type DeskHold } from '@shared/desk-hold';
import { presenceWho } from '@shared/desk-presence';
import type { RoomCard as Room } from '@shared/room-center';
import { Dialog } from '../../components/Overlay';
import { Button } from '../../components/ui';
import { useDeskHolds, useHoldsByKey } from '../../lib/deskHold';
import { serverNowMs } from '../../lib/serverClock';
import { isMultiRoom, type ArrangeRow } from './roomArrangeModel';
import { guestWant } from './roomDeskHolds';
import { canHostByHand, roomName } from './roomDeskModel';

/** 选好以后、出单以前这间变了样（别处进了客人、转待清）：在那一位上直接写，不等点出单才说 */
export function roomGone(r: Pick<ArrangeRow, 'join'>, room: Room | null): string | null {
  if (!room || r.join) return null;
  if (room.status === 'in_use') {
    const tags = room.guests.map((g) => g.tagCode).join('、');
    return `${roomName(room)} 刚有别的客人进了${tags ? `（手牌 ${tags}）` : ''}：${isMultiRoom(room) ? '换一间；要同房加人就重新点选这间' : '换一间'}`;
  }
  return canHostByHand(room) ? null : `${roomName(room)} 现在不是空房了：换一间`;
}

/** 「换一个 / 接着做」的窗口：默认换；关掉也算换 */
export function AskDialog(p: { open: boolean; title: string; swap: string; take: string; onSwap: () => void; onTake: () => void; testId: string; children: ReactNode }) {
  return (
    <Dialog
      open={p.open}
      onClose={p.onSwap}
      title={p.title}
      footer={
        <>
          <Button onClick={p.onTake} data-testid={`${p.testId}-take`}>
            {p.take}
          </Button>
          <Button variant="primary" onClick={p.onSwap} data-testid={`${p.testId}-swap`}>
            {p.swap}
          </Button>
        </>
      }
    >
      {p.children && (
        <p className="text-[14px]" data-testid={p.testId}>
          {p.children}
        </p>
      )}
    </Dialog>
  );
}

export function useArrangeHolds(c: {
  rooms: readonly Room[];
  rows: readonly ArrangeRow[];
  /** 正在提交、结果待确认 */
  locked: boolean;
  refetch: () => Promise<unknown>;
  /** 这几位的房间空出来，别的都留着；again：自动另排一间；why 写在提示上 */
  release: (ids: readonly string[], room: Room, again: boolean, why: string) => void;
  /** 换一间：打开这一位的选房 */
  pick: (id: string) => void;
}): { busy: (r: Room) => boolean; texts: ReadonlyMap<string, string>; dialog: ReactNode } {
  const latest = useRef(c);
  latest.current = c;
  const by = useHoldsByKey('room', c.refetch);
  const [asking, setAsking] = useState<{ room: Room; by: DeskHold } | null>(null);
  const used = c.rooms.flatMap((r) => {
    const n = c.rows.filter((x) => x.roomKey === r.key).length;
    return n ? [guestWant(r, n)] : [];
  });
  const rowsIn = (r: Room) => latest.current.rows.filter((x) => x.roomKey === r.key);
  const take = useDeskHolds(used, ([x]) => {
    const cur = latest.current;
    const room = cur.rooms.find((r) => r.key === x!.key);
    if (!room || cur.locked) return;
    const mine = rowsIn(room);
    const ids = mine.map((r) => r.id);
    if (x!.taken) {
      setAsking(null);
      return cur.release(ids, room, false, `${roomName(room)} 被 ${presenceWho(x!.by)} 接手了`);
    }
    if (mine.every((r) => r.autoRoom)) return cur.release(ids, room, true, `${roomName(room)} ${presenceWho(x!.by)} 先选了`);
    setAsking({ room, by: x!.by });
  });
  const swap = () => {
    if (!asking) return;
    const mine = rowsIn(asking.room);
    setAsking(null);
    if (!mine.length) return;
    c.release(
      mine.map((r) => r.id),
      asking.room,
      false,
      `${roomName(asking.room)} 让给 ${presenceWho(asking.by)} 了`,
    );
    if (mine.length === 1) c.pick(mine[0]!.id);
  };
  const dialog = (
    <AskDialog
      open={asking !== null}
      title={asking ? `${roomName(asking.room)} 别处先选了` : ''}
      swap="换一间"
      take="我来接手"
      onSwap={swap}
      onTake={() => {
        if (asking) take(asking.room.key);
        setAsking(null);
      }}
      testId="arrange-held"
    >
      {asking && `${holdText(asking.by, serverNowMs())}。换一间最快；他走开了、或者跟他说好了，再接手。接手以后他那边马上收到提示，填好的客人、项目都留着。`}
    </AskDialog>
  );
  return { busy: (r) => by.has(r.key), texts: new Map([...by].map(([k, hs]) => [k, holdShort(hs)] as const)), dialog };
}
