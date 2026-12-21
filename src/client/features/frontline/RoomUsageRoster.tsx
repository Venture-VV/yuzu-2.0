/**
 * 右栏「房内登记」名单（店主 2026-12-21，docs/CRM_ROOM_FLOW.md 第 76 节）：开着的棋牌房、轰趴房里登记着的手牌，主手牌排第一、挂房费，
 * 别的客人登记了不挂房费；每位能「设为主手牌」（当场再确认一次）、「移出」，底下「刷手牌加登记」。超过四位收起只列四位，主手牌收起、展开都在第一位。
 * 轰趴房里在做康美项目的写在他那一行下面（挂他自己的手牌）。按钮走 roomDeskHotel.ts 的 rosterAct（usage_guest 同一笔，结果待确认照前台）
 */
import { useState } from 'react';
import type { RoomCard as Room } from '@shared/room-center';
import { Badge, Button } from '../../components/ui';
import { cn, formatTime } from '../../lib/utils';
import { isPartyHost } from './roomDeskModel';
import { ROSTER_FOLD, rosterOf, rosterShown, type RosterEntry } from './roomDeskRoster';

export type RosterAct = (act: 'join' | 'payer' | 'leave', who?: Pick<RosterEntry, 'visitId' | 'tagCode'>) => void;

export function RoomUsageRoster({ room, act, busy = false }: { room: Room; act?: RosterAct; busy?: boolean }) {
  const list = rosterOf(room);
  const [expanded, setExpanded] = useState(false);
  const [confirm, setConfirm] = useState<number | null>(null);
  if (!room.usage || !list.length) return null;
  const { shown, hidden } = rosterShown(list, expanded);
  const primary = list.find((e) => e.primary);
  const party = isPartyHost(room);
  return (
    <section className="mt-1 rounded-md border border-line px-3 py-2" data-testid="room-roster">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-[13px] font-bold text-ink">房内登记</h3>
        <span className="text-[12px] text-ink-3">
          {list.length} 张手牌 · {room.usage.guests} 人 · 房费只挂主手牌，其他人不挂
        </span>
      </div>
      <ul className="mt-1.5 grid grid-cols-[minmax(0,1fr)] gap-1">
        {shown.map((e) => (
          <li key={e.visitId} className="rounded-md bg-paper-2 px-2.5 py-1.5 text-[13px]" data-testid={`room-roster-${e.tagCode}`}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="shrink-0 font-bold whitespace-nowrap text-ink">手牌 {e.tagCode}</span>
              {e.primary && <Badge tone="pine">主手牌</Badge>}
              <span className="min-w-0 flex-1 text-[12px] text-ink-3">
                {formatTime(e.joinedAt)} 登记{e.primary ? ' · 挂房费' : ''}
              </span>
              {act && !e.primary && confirm !== e.visitId && (
                <span className="flex gap-1">
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(e.visitId)} data-testid={`room-roster-primary-${e.tagCode}`}>
                    设为主手牌
                  </Button>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => act('leave', e)} data-testid={`room-roster-leave-${e.tagCode}`}>
                    移出
                  </Button>
                </span>
              )}
            </div>
            {e.doing.map((d, i) => (
              <p key={i} className="mt-0.5 flex items-center gap-1.5 text-[12px] font-semibold text-lake">
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-lake" />
                {d.text} · 挂 {e.tagCode}
              </p>
            ))}
            {act && confirm === e.visitId && (
              <div className="mt-1.5 rounded-md border border-yuzu bg-yuzu-soft px-2.5 py-2" role="group" aria-label={`主手牌换成 ${e.tagCode}`} data-testid={`room-roster-confirm-${e.tagCode}`}>
                <p className="text-[12.5px] font-semibold text-ink">
                  主手牌从 {primary?.tagCode ?? '—'} 换成 {e.tagCode}？
                </p>
                <p className="text-[12px] text-ink-2">房费结束计费时挂 {e.tagCode}，现在不转钱</p>
                <div className="mt-1.5 flex gap-1.5">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy}
                    onClick={() => {
                      setConfirm(null);
                      act('payer', e);
                    }}
                    data-testid={`room-roster-confirm-go-${e.tagCode}`}
                  >
                    确认换成 {e.tagCode}
                  </Button>
                  <Button size="sm" variant="quiet" onClick={() => setConfirm(null)}>
                    不换
                  </Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {list.length > ROSTER_FOLD && (
        <button
          type="button"
          onClick={() => setExpanded((x) => !x)}
          aria-expanded={expanded}
          className="tap relative mt-1 text-[12.5px] font-semibold text-pine underline-offset-2 hover:underline"
          data-testid="room-roster-toggle"
        >
          {expanded ? '收起，只列 4 位' : `展开全部 ${list.length} 位（还有 ${hidden} 位）`}
        </button>
      )}
      {act && (
        <button
          type="button"
          onClick={() => act('join')}
          disabled={busy}
          className={cn(
            'tap relative mt-1.5 flex h-10 w-full items-center justify-center rounded-md border border-dashed border-line-strong text-[13px] font-semibold text-ink-2 transition-colors',
            'hover:border-pine hover:text-pine disabled:cursor-not-allowed disabled:text-ink-4',
          )}
          data-testid="room-roster-join"
        >
          ＋ 刷手牌加登记（不挂房费）
        </button>
      )}
      <p className="mt-1.5 text-[12px] text-ink-3" data-testid="room-roster-kind">
        {party ? '康美项目挂做项目那位自己的手牌，跟康美房间一样' : `${room.businessType}只开房计时，不安排康美项目；客人要做项目，请到技师房间另开一单`}
      </p>
    </section>
  );
}
