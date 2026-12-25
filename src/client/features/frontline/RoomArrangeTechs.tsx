/**
 * 「项目安排」页点名的技师先占住（防并发 BK25，店主 2026-12-23）：
 *   · 技师框的选项写着谁正在安排哪一位；别处先点名在排他的，选上以后问「换一位 / 我来接手」；
 *   · 点了正忙的：先说前面还有几位、大约几点轮到，确认客人愿意等才填上；
 *   · 被接手了：只把技师空出来（改回轮排），手牌、项目、房间都留着。
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { aheadOf, type BoardTechnician, type ClockroomBoard } from '@shared/clockroom';
import { holdShort, holdText, type DeskHold } from '@shared/desk-hold';
import { presenceWho } from '@shared/desk-presence';
import { AskDialog } from '../../components/RecordHold';
import { useDeskHolds, useHoldsByKey } from '../../lib/deskHold';
import { serverNowMs } from '../../lib/serverClock';
import type { ArrangeRow } from './roomArrangeModel';
import { techLabel } from './roomDeskModel';
import { aheadText, assignWant } from './techHolds';

type Asking = { kind: 'held'; tech: BoardTechnician; by: DeskHold } | { kind: 'wait'; tech: BoardTechnician; row: string; text: string };

export interface ArrangeTechs {
  /** 选项里写的「小王 正在安排」，按技师编号 */
  held: ReadonlyMap<string, string>;
  /** 选好的这位正忙：「正在上钟，前面还有 2 位，大约 15:40 轮到」 */
  ahead: (techId: number, visitId: number | null) => string | null;
  choose: (row: ArrangeRow, techId: number) => void;
  dialog: ReactNode;
}

export function useArrangeTechs(c: {
  clock: ClockroomBoard | undefined;
  rows: readonly ArrangeRow[];
  /** 正在提交、结果待确认 */
  locked: boolean;
  refetch: () => Promise<unknown>;
  set: (rowId: string, techId: number) => void;
  /** 这几位的技师空出来，别的都留着；why 写在提示上 */
  release: (ids: readonly string[], why: string) => void;
}): ArrangeTechs {
  const latest = useRef(c);
  latest.current = c;
  const by = useHoldsByKey('tech', c.refetch);
  const [asking, setAsking] = useState<Asking | null>(null);
  const ids = [...new Set(c.rows.flatMap((r) => (r.techId === null ? [] : [r.techId])))].sort((a, b) => a - b);
  const mine = (techId: number) => latest.current.rows.filter((r) => r.techId === techId).map((r) => r.id);
  const take = useDeskHolds(
    ids.map((id) => assignWant(id)),
    ([x]) => {
      const cur = latest.current;
      const tech = cur.clock?.technicians.find((t) => String(t.id) === x!.key);
      if (!tech || cur.locked) return;
      if (x!.taken) {
        setAsking(null);
        return cur.release(mine(tech.id), `${techLabel(tech)} 被 ${presenceWho(x!.by)} 接手了`);
      }
      setAsking({ kind: 'held', tech, by: x!.by });
    },
  );
  const ahead: ArrangeTechs['ahead'] = (techId, visitId) => {
    if (!c.clock) return null;
    const a = aheadOf(techId, c.clock.sessions, serverNowMs(), visitId);
    return a.n ? aheadText(a) : null;
  };
  const choose: ArrangeTechs['choose'] = (row, techId) => {
    const tech = c.clock?.technicians.find((t) => t.id === techId);
    const text = tech && c.clock?.rules.askQueued ? ahead(techId, row.guest?.visitId ?? null) : null;
    if (tech && text) return setAsking({ kind: 'wait', tech, row: row.id, text });
    c.set(row.id, techId);
  };
  const swap = () => {
    const a = asking;
    setAsking(null);
    if (!a) return;
    if (a.kind === 'held') c.release(mine(a.tech.id), `${techLabel(a.tech)} 让给 ${presenceWho(a.by)} 了`);
    const row = a.kind === 'wait' ? a.row : mine(a.tech.id)[0];
    if (row) window.setTimeout(() => document.getElementById(`arrange-tech-${row}`)?.focus());
  };
  const dialog = (
    <AskDialog
      open={asking !== null}
      title={!asking ? '' : asking.kind === 'held' ? `${techLabel(asking.tech)} 别处先选了` : `${techLabel(asking.tech)} 现在不空`}
      swap="换一位"
      take={asking?.kind === 'wait' ? '客人愿意等，排上' : '我来接手'}
      onSwap={swap}
      onTake={() => {
        if (asking?.kind === 'held') take(String(asking.tech.id));
        if (asking?.kind === 'wait') c.set(asking.row, asking.tech.id);
        setAsking(null);
      }}
      testId="arrange-tech-held"
    >
      {asking?.kind === 'held'
        ? `${holdText(asking.by, serverNowMs())}。换一位最快；他走开了、或者跟他说好了，再接手。接手以后他那边马上收到提示，填好的客人、项目、房间都留着。`
        : asking && `${asking.text}。客人愿意等就排上，不愿意等换一位，或者不填按轮排。`}
    </AskDialog>
  );
  const held = useMemo(() => new Map([...by].map(([k, hs]) => [k, holdShort(hs)] as const)), [by]);
  return { held, ahead, choose, dialog };
}
