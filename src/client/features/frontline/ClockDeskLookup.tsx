/**
 * 钟房看板的右栏（技师板块第 1 批，docs/TECH_1216.md 第 3.2、3.4 节）：
 *   · 提醒条点开的那件事：缺技师（各工种缺几位、等了多久、能补的人）、待接单与起钟超时、打白板、即将上班；
 *   · 选中技师的「技师查询」（F8）：今天的班（班次、几点上牌、早到迟到、每一钟）、近 7 天出勤、资料。只读。
 * 缺技师里 1 小时内上班的、今天排休的可以点「叫来加班」（第 3 批的接口，JF8）：推到技师手机、写钟房日志，带操作编号走「结果待确认」；
 * 叫过的写技师的回复（马上到 / 来不了 / 还没回）。
 */
import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import type { BoardTechnician, ClockroomBoard } from '@shared/clockroom';
import { CALL_IN_ANSWER_LABELS, type CallInList, type CallInRow } from '@shared/clockroom-alerts';
import { fillInsFor, kindName, PREP_STAGE_LABELS, roundsOf, shortMinutes, SHORT_ALERT_MINUTES, onBoardMinutesAt, type TechLookup } from '@shared/clockroom-board';
import { shiftTimeText } from '@shared/technician-admin';
import { CALL_TYPE_LABELS, gradeLabel, skillsLimited, skillsText } from '@shared/technicians';
import { api, errorMessage } from '../../lib/api';
import { useLivePoll } from '../../lib/livePoll';
import { useServerNow } from '../../lib/serverClock';
import { cn, formatTime } from '../../lib/utils';
import { BOARD_ALERT_LABELS, boardFacts, type BoardAlert } from './ClockDeskKanban';
import { clockText } from './clockDeskModel';
import { useToast } from '../../components/Toast';
import { frontdeskPendingNow, PendingPanel, pendingFor, useFrontdeskOp, useFrontdeskPending } from '../frontdesk/pending';

const ROSTER_PATH = '/crm/technicians';
const who = (t: Pick<BoardTechnician, 'techNo' | 'name'>) => `${t.techNo} 号 ${t.name}`;
const hours = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}` : `${m} 分钟`);

function Row({ onClick, children, testId }: { onClick: () => void; children: ReactNode; testId?: string }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="tap relative w-full rounded-[8px] px-2 py-1.5 text-left text-[13px] hover:bg-paper-3" data-testid={testId}>
        {children}
      </button>
    </li>
  );
}

const CALL_INS_KEY = ['clockroom', 'call-ins'] as const;
const CALL_IN_URL = /^\/api\/clockroom\/technicians\/(\d+)\/call-in$/;
const callInTechOf = (url: string | undefined) => {
  const m = CALL_IN_URL.exec(url ?? '');
  return m ? Number(m[1]) : null;
};

/**
 * 叫来加班（JF8）：一次叫一位，带操作编号；没收到结果的在面板里查回或按原内容重提。
 * 本机还存着没确认的一笔叫来加班时（关了面板再开、刷新页面），面板照那一笔的技师认，先处理完才能再叫；
 * 点的那位身上有没确认的别的操作（停牌、暂离……）也先处理那一笔，不另起新编号（结果待确认，Codex P1）
 */
function useCallIn(staffName: string, enabled: boolean) {
  const qc = useQueryClient();
  const toast = useToast();
  const [target, setTarget] = useState<BoardTechnician | null>(null);
  const stale = useFrontdeskPending().find((p) => p.type === 'technician_state' && callInTechOf(p.url) !== null);
  const op = useFrontdeskOp<{ id: number; pushed: boolean } | true>({
    type: 'technician_state',
    visitId: null,
    technicianId: callInTechOf(stale?.url) ?? target?.id ?? null,
    staffName,
    pick: () => true as const,
  });
  const list = useQuery({ queryKey: CALL_INS_KEY, queryFn: () => api.get<CallInList>('/api/clockroom/call-ins'), enabled });
  // 技师在手机上回了，30 秒内写到这里（后台、断网不取）
  useLivePoll(
    async () => {
      if (enabled) await list.refetch();
    },
    [enabled],
    { intervalMs: 30_000 },
  );
  const lastOf = (id: number): CallInRow | undefined => list.data?.rows.filter((r) => r.technicianId === id).at(-1);
  const call = async (t: BoardTechnician) => {
    if (op.locked) return toast({ tone: 'info', title: '上一次叫来加班结果待确认', body: '先在下面处理完' });
    setTarget(t);
    // 按本机此刻存着的认（不靠上一次渲染）：连点两下、或这位身上有别的没确认的操作，都先处理那一笔
    const had = frontdeskPendingNow();
    if (had.some((p) => callInTechOf(p.url) !== null && p.type === 'technician_state') || pendingFor(had, 'technician_state', null, { technicianId: t.id })) {
      return toast({ tone: 'info', title: `${who(t)} 有一笔结果待确认`, body: '先在下面查回或按原内容重提' });
    }
    const done = await op.submit((key) => ({
      url: `/api/clockroom/technicians/${t.id}/call-in`,
      body: { clientKey: key },
      tagCodes: [who(t)],
      summary: '叫来加班',
      amount: null,
      technicianIds: [t.id],
    }));
    if (!done) return;
    void qc.invalidateQueries({ queryKey: CALL_INS_KEY });
    toast({ tone: 'success', title: `叫 ${who(t)} 来加班`, body: done !== true && !done.pushed ? '他没开手机端，只记在钟房日志里，请打电话叫' : '已推到他的手机，回复了这里会写' });
  };
  return { op, call, lastOf, refetch: () => void qc.invalidateQueries({ queryKey: CALL_INS_KEY }) };
}

const answerText = (r: CallInRow) => (r.signedInAt ? `已到 ${formatTime(r.signedInAt)}` : r.answer ? CALL_IN_ANSWER_LABELS[r.answer] : '还没回');

/** 提醒条点开的那件事 */
export function BoardAlertPanel({
  board,
  alert,
  staffName,
  onPickTech,
  onClose,
}: {
  board: ClockroomBoard;
  alert: BoardAlert;
  staffName: string;
  onPickTech: (id: number) => void;
  onClose: () => void;
}) {
  const now = useServerNow(board.serverTime, 1000);
  const f = boardFacts(board, now);
  const callIn = useCallIn(staffName, alert === 'short');
  const shortage = [...(board.shortage ?? [])].sort((a, b) => b.short - a.short);
  return (
    <div className="rounded-[14px] border border-line bg-card px-4 py-3" data-testid={`board-panel-${alert}`}>
      <div className="flex items-baseline gap-2">
        <h2 className="flex-1 text-[15px] font-bold">{BOARD_ALERT_LABELS[alert]}</h2>
        <button type="button" onClick={onClose} className="text-[12.5px] font-semibold text-pine hover:underline">
          回到技师查询
        </button>
      </div>
      {alert === 'short' && (
        <div className="mt-2 grid gap-3">
          {!shortage.length && <p className="text-[13px] text-ink-3">现在没有在等技师的单</p>}
          {shortage.map((s) => {
            const m = shortMinutes(s, now);
            const fill = s.short > 0 ? fillInsFor(s.kind, board.technicians, board.sessions, now, f.nowMinute, f.alerts.upcomingShiftMinutes) : [];
            return (
              <section key={s.kind} data-testid={`board-short-row-${s.kind}`}>
                <p className={cn('text-[13.5px] font-bold', s.short > 0 && m >= SHORT_ALERT_MINUTES ? 'text-clay' : 'text-ink')}>
                  {s.kind}
                  {s.short > 0 ? ` 缺 ${s.short} 位` : ' 够派'}
                  <span className="ml-1.5 text-[12.5px] font-normal text-ink-2">
                    {s.orders} 单在等 · 空闲 {s.idle} 位{s.since ? ` · 等了 ${m} 分钟` : ''}
                  </span>
                </p>
                {s.short > 0 && (
                  <>
                    <p className="mt-1 text-[12px] text-ink-3">能补的人：① 10 分钟内下钟的 ② {f.alerts.upcomingShiftMinutes} 分钟内上班的 ③ 今天排休的；后两种可以叫来加班</p>
                    <ul className="mt-0.5 grid">
                      {fill.map((x) => {
                        const last = x.why === 'back' ? undefined : callIn.lastOf(x.t.id);
                        return (
                          <li key={x.t.id} className="flex min-w-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onPickTech(x.t.id)}
                              className="tap relative min-w-0 flex-1 rounded-[8px] px-2 py-1.5 text-left text-[13px] hover:bg-paper-3"
                              data-testid={`board-fill-${x.t.id}`}
                            >
                              <span className="font-semibold">{who(x.t)}</span>
                              <span className="ml-1.5 text-ink-2">
                                {x.why === 'back' ? `${x.minutes} 分钟内下钟` : x.why === 'shift' ? `${x.minutes} 分钟后上班（${x.t.shiftToday?.name ?? ''}）` : '今天排休'}
                              </span>
                              {last && (
                                <span
                                  className={cn('ml-1.5 font-semibold', last.answer === 'cannot' ? 'text-clay' : last.answer || last.signedInAt ? 'text-pine' : 'text-ember-deep')}
                                  data-testid={`board-callin-state-${x.t.id}`}
                                >
                                  · {formatTime(last.calledAt)} 叫过，{answerText(last)}
                                </span>
                              )}
                            </button>
                            {x.why !== 'back' && (
                              <button
                                type="button"
                                disabled={callIn.op.locked || callIn.op.busy}
                                onClick={() => void callIn.call(x.t)}
                                className="tap relative h-8 shrink-0 rounded-full border border-pine bg-paper px-3 text-[12.5px] font-semibold text-pine hover:bg-pine-tint disabled:opacity-50"
                                data-testid={`board-callin-${x.t.id}`}
                              >
                                {last ? '再叫一次' : '叫来加班'}
                              </button>
                            )}
                          </li>
                        );
                      })}
                      {!fill.length && <li className="px-2 text-[12.5px] text-ink-3">这个工种暂时没有能补的人</li>}
                    </ul>
                  </>
                )}
              </section>
            );
          })}
          <PendingPanel op={callIn.op} onResolved={callIn.refetch} />
          {callIn.op.state.phase === 'error' && <p className="text-[12.5px] text-clay">{callIn.op.state.message}</p>}
          {(board.awaiting?.length ?? 0) > 0 && (
            <p className="text-[12px] text-ink-3">
              房态候排 {board.awaiting!.length} 位：{board.awaiting!.map((a) => `${a.room} ${a.itemName}`).join('、')}
            </p>
          )}
        </div>
      )}
      {(alert === 'accept' || alert === 'late') && (
        <ul className="mt-2 grid">
          {f.preps
            .filter((x) => (alert === 'late' ? x.p.tone === 'over' : x.p.stage === 'accept' && x.p.tone !== 'over'))
            .sort((a, b) => a.p.left - b.p.left)
            .map(({ t, p }) => (
              <Row key={t.id} onClick={() => onPickTech(t.id)} testId={`board-prep-${t.id}`}>
                <span className="font-semibold">{who(t)}</span>
                <span className={cn('ml-1.5', p.tone === 'over' ? 'font-semibold text-clay' : p.tone === 'soon' ? 'font-semibold text-ember-deep' : 'text-ink-2')}>
                  {PREP_STAGE_LABELS[p.stage]} · {p.tone === 'over' ? `超时 ${clockText(p.left)}` : `还剩 ${clockText(p.left)}`}
                </span>
              </Row>
            ))}
          {!f.preps.some((x) => (alert === 'late' ? x.p.tone === 'over' : x.p.stage === 'accept' && x.p.tone !== 'over')) && (
            <li className="text-[13px] text-ink-3">{alert === 'late' ? '没有超时的' : '没有在等接单的'}</li>
          )}
        </ul>
      )}
      {alert === 'white' && (
        <ul className="mt-2 grid">
          {f.whites.map((t) => (
            <Row key={t.id} onClick={() => onPickTech(t.id)} testId={`board-white-row-${t.id}`}>
              <span className="font-semibold">{who(t)}</span>
              <span className="ml-1.5 text-ink-2">
                {kindName(t.kind)} · 上牌 {hours(Math.floor(onBoardMinutesAt(t, f.serverMs, now)))}，0 轮
              </span>
            </Row>
          ))}
          {!f.whites.length && <li className="text-[13px] text-ink-3">没有打白板的（上牌满 3 小时还是 0 轮算白板）</li>}
        </ul>
      )}
      {alert === 'upcoming' && (
        <ul className="mt-2 grid">
          {f.upcoming.map(({ t, inMinutes }) => (
            <Row key={t.id} onClick={() => onPickTech(t.id)} testId={`board-up-row-${t.id}`}>
              <span className="font-semibold">{who(t)}</span>
              <span className="ml-1.5 text-ink-2">
                {inMinutes} 分钟后上班（{t.shiftToday!.name} {shiftTimeText(t.shiftToday!)}）
              </span>
            </Row>
          ))}
          {!f.upcoming.length && <li className="text-[13px] text-ink-3">1 小时内没有要上班的</li>}
        </ul>
      )}
    </div>
  );
}

const STATUS_TEXT: Record<TechLookup['clocks'][number]['status'], string> = { waiting: '派了没上', serving: '在钟上', done: '已下钟', cancelled: '取消', rejected: '退钟' };

/** 选中技师的「技师查询」（F8）：今天的班、近 7 天出勤、资料 */
export function TechLookupPanel({ t, board }: { t: BoardTechnician; board: ClockroomBoard }) {
  const q = useQuery({ queryKey: ['clockroom', 'lookup', t.id], queryFn: () => api.get<TechLookup>(`/api/clockroom/technicians/${t.id}/lookup`), staleTime: 15_000 });
  const d = q.data;
  const r = roundsOf(t);
  const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const hired = d?.profile.hiredOn ? Math.max(0, Math.floor((Date.parse(board.businessDate) - Date.parse(d.profile.hiredOn)) / 86_400_000)) : null;
  return (
    <div className="rounded-[14px] border border-line bg-card px-4 py-3" data-testid="clock-lookup">
      <h2 className="text-[13px] font-bold">技师查询 · {who(t)}</h2>
      {q.isError && <p className="mt-1 text-[12.5px] text-clay">没取到：{errorMessage(q.error)}</p>}
      <section className="mt-1.5" aria-label="今天的班">
        <h3 className="text-[12px] font-semibold text-ink-3">今天的班</h3>
        <ul className="mt-0.5 grid gap-0.5 text-[12.5px] text-ink-2">
          <li data-testid="lookup-shift">
            {d ? (d.restToday ? '排休' : d.shift ? `${d.shift.name}（${shiftTimeText(d.shift)}）` : '没排班') : '…'}
            {d?.signedInAt && (
              <>
                {' · '}
                {formatTime(d.signedInAt)} 上牌
                {d.lateMinutes !== null && d.lateMinutes !== 0 && (
                  <span className={cn('ml-1 font-semibold', d.lateMinutes > 0 ? 'text-ember-deep' : 'text-pine')}>{d.lateMinutes > 0 ? `迟到 ${d.lateMinutes} 分` : `早到 ${-d.lateMinutes} 分`}</span>
                )}
              </>
            )}
          </li>
          <li>
            {t.position ? `${kindName(t.kind)}第 ${t.position} 位 · ` : ''}今天 {r.total} 轮（点钟、扩钟 {r.picked} 轮）· {t.todayClocks} 钟
          </li>
        </ul>
        {d && d.clocks.length > 0 && (
          <ul className="mt-1 grid gap-0.5 text-[12.5px]" data-testid="lookup-clocks">
            {d.clocks.map((c) => (
              <li key={c.sessionNo} className="flex min-w-0 gap-2">
                <span className="num shrink-0 text-ink-3">
                  {c.startedAt ? formatTime(c.startedAt) : formatTime(c.createdAt)}
                  {c.endedAt ? `–${formatTime(c.endedAt)}` : ''}
                </span>
                {/* 项目名长的换行（不截断）：右栏 405 宽时一行放不下，截断的话后半截超出屏幕右边 */}
                <span className="min-w-0 break-words">
                  {c.room ? `${c.room} · ` : ''}
                  {c.itemName} × {c.clocks} · <span className={cn(c.callType === 'rotation' ? 'text-ink-2' : 'font-semibold text-lake')}>{CALL_TYPE_LABELS[c.callType]}</span>
                  <span className="text-ink-3"> · {STATUS_TEXT[c.status]}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {d && (
        <section className="mt-2" aria-label="近 7 天出勤">
          <h3 className="text-[12px] font-semibold text-ink-3">近 7 天出勤</h3>
          <ol className="mt-1 grid grid-cols-7 gap-1" data-testid="lookup-days">
            {d.days.map((x, i) => {
              const today = i === d.days.length - 1;
              const off = x.rest || x.leave;
              const late = (x.lateMinutes ?? 0) > 0;
              return (
                <li
                  key={x.date}
                  className={cn('flex flex-col items-center rounded-[8px] border py-1 text-[12px]', today ? 'border-pine' : 'border-line', late && 'bg-ember-soft/60')}
                  title={`${x.date}${x.rest ? ' 排休' : x.leave ? ' 请假' : ''}${late ? ` 迟到 ${x.lateMinutes} 分` : ''}`}
                >
                  <span className="text-ink-3">{md(x.date)}</span>
                  <span className={cn('num font-bold', off ? 'text-ink-4' : late ? 'text-ember-deep' : 'text-ink')}>{off && !x.rounds ? '休' : x.rounds}</span>
                </li>
              );
            })}
          </ol>
        </section>
      )}
      <section className="mt-2" aria-label="资料">
        <h3 className="text-[12px] font-semibold text-ink-3">资料</h3>
        <ul className="mt-0.5 grid gap-0.5 text-[12.5px] text-ink-2">
          <li>
            {kindName(t.kind)} · {gradeLabel(t.grade)}
            {d?.profile.star ? ` · ${d.profile.star} 星` : ''}
            {d?.profile.hiredOn ? ` · ${d.profile.hiredOn} 入职${hired !== null ? `（${hired} 天）` : ''}` : ''}
          </li>
          <li>会做：{skillsLimited(t) ? skillsText(t) : '全部'}</li>
          {d?.profile.phoneMasked && <li data-testid="lookup-phone">电话：{d.profile.phoneMasked}</li>}
          <li>
            <Link to={ROSTER_PATH} className="font-semibold text-pine underline-offset-2 hover:underline">
              到技师管理看完整资料 →
            </Link>
          </li>
        </ul>
      </section>
    </div>
  );
}
