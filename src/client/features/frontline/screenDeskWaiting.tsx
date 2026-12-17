// 技师板块第 2 批（docs/TECH_1216.md 第 4 节，店主 2026-12-16）：候钟室电视，替换「上钟轮播」那块屏（地址 /crm/tech-board、岗位不变）。
// 深色底（候钟室暗、电视远看），1920 × 1080 全屏投屏为主；在大屏页里不全屏时同一块缩小看。
//   · 顶上一行大字最新叫号（8.3.44 起的那一行照旧）；
//   · 每个工种一列本工种排位：准备中的（待接单 / 待起钟）在最上面带倒计时，快超时橙、超时红；接着排队前 3 位钉住（第一位放大写「准备」），
//     后面的匀速向上滚，不满一屏不滚；在钟上、暂离的不上卡，列尾写人数和 10 分钟内回队的（JF10）；
//   · 底部字幕：超时、快超时、新派单一条条走；
//   · 系统开了「减少动态效果」：列表不滚、每 10 秒翻一页，字幕不走（整条摆出来）。F5 暂停时列表、字幕都停。
// 「总排位」一列（kind 为 null 的列，画得宽一点）与「兼」字归第 4 批；列是通用的，那一批多给一列就行。
// 算法都在 shared/waiting-screen.ts；时刻按门店系统的钟（useServerNow），不按电视的钟。只读，没有任何改钟的入口。
import { useEffect, useMemo, useState } from 'react';
import type { TechBoardView } from '@shared/tech-board';
import {
  countdownText,
  laneFootText,
  WAITING_PAGE_SECONDS,
  WAITING_PIN,
  WAITING_ROLL_SECONDS_PER_ROW,
  waitingLanes,
  waitingRulesOf,
  waitingTicker,
  type WaitingCard,
  type WaitingLane,
} from '@shared/waiting-screen';
import { SHORT_ALERT_MINUTES } from '@shared/clockroom-board';
import { prefersReducedMotion } from '../../lib/motion';
import { useServerNow } from '../../lib/serverClock';
import { cn, formatTime } from '../../lib/utils';
import { LATE_MINUTES, minutesSince, type TopCall } from './screenDeskModel';

/** 一张卡多高（em）：滚动、翻页按它算一屏几张 */
const ROW_EM = 3.4;
/** 一列至少多宽（em）：放不下的列分几组、每 15 秒换一组 */
const LANE_EM = 13;
const LANE_PAGE_SECONDS = 15;

/** 系统「减少动态效果」，跟着系统设置变 */
function useReducedMotion(): boolean {
  const [reduce, setReduce] = useState(prefersReducedMotion);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const on = () => setReduce(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduce;
}

/** 量一块的宽高与字号（em 换像素） */
function useBox() {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0, font: 16 });
  useEffect(() => {
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight, font: parseFloat(getComputedStyle(el).fontSize) || 16 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, box] as const;
}

export interface WaitingStageProps {
  view: TechBoardView | null;
  /** 顶上大字的最新叫号（screenDeskModel.topCall）：没有在等到房的为 null，读不到为 undefined */
  top: TopCall | null | undefined;
  full: boolean;
  /** F5 暂停：列表不滚、不翻页，字幕停 */
  paused: boolean;
}

export function WaitingStage({ view, top, full, paused }: WaitingStageProps) {
  const now = useServerNow(view?.serverTime, 1_000);
  const reduced = useReducedMotion();
  // 时限、变橙的提前量照「技师规则 → 钟房提醒」（第 3 批）
  const lanes = useMemo(() => (view ? waitingLanes(view, now, waitingRulesOf(view.alerts, view.arriveMinutes)) : []), [view, now]);
  const ticker = useMemo(() => (view ? waitingTicker(view, lanes, now) : []), [view, lanes, now]);
  const [setLanesEl, lanesBox] = useBox();
  const perPage = Math.max(1, Math.floor(lanesBox.w / (LANE_EM * lanesBox.font)) || lanes.length || 1);
  const groups = Math.max(1, Math.ceil(lanes.length / perPage));
  const [group, setGroup] = useState(0);
  const g = group % groups;
  useEffect(() => {
    if (groups < 2 || paused) return;
    const t = window.setTimeout(() => setGroup((x) => (x + 1) % groups), LANE_PAGE_SECONDS * 1000);
    return () => window.clearTimeout(t);
  }, [groups, g, paused]);
  const shown = lanes.slice(g * perPage, g * perPage + perPage);
  // 工种少的时候几列铺满屏宽（至少按 3 列宽算，一两列不拉得太宽）
  const cols = Math.min(perPage, Math.max(lanes.length, 3));
  const latestMin = top ? minutesSince(top.firstCalledAt, now) : 0;
  const late = latestMin >= LATE_MINUTES;
  const prepCount = lanes.reduce((n, l) => n + l.prep.length, 0);
  return (
    <div
      data-surface="tv"
      className="flex h-full min-h-0 flex-col overflow-hidden bg-paper text-ink"
      style={{ fontSize: full ? 'clamp(15px, 1.05vw, 46px)' : 'clamp(13px, 0.85vw, 22px)' }}
      data-testid="screens-board"
      data-motion={reduced ? 'reduced' : 'full'}
    >
      <div className="flex flex-wrap items-center gap-x-[1em] gap-y-1 px-[1em] pt-[0.6em] pb-[0.3em]">
        <span className="text-[1.15em] font-bold text-ink-2">候钟区 · 排队与准备</span>
        <span className="text-ink-3" data-testid="screens-board-sum">
          准备中 {prepCount} 位 · {groups > 1 ? `第 ${g + 1} / ${groups} 组工种` : `${lanes.length} 个工种`}
          {paused ? ' · 已暂停' : ''}
        </span>
        <span className="num ml-auto text-[1.4em] font-bold">{formatTime(new Date(now).toISOString())}</span>
      </div>
      {/* 顶上一行大字：最新叫号（店主 TC-35；8.3.44） */}
      <div
        className={cn('mx-[1em] rounded-[0.6em] border px-[1em] py-[0.4em]', late ? 'border-clay bg-clay-soft' : top ? 'border-ember bg-ember-soft' : 'border-line bg-card')}
        data-testid="screens-board-call"
        data-late={late ? 'true' : undefined}
      >
        {top === undefined ? (
          <p className="text-[1.05em] text-ink-3">最新叫号：你的岗位读不到叫号（要「上钟播报」或「钟房派钟」），暂未开放给只看候钟大屏的岗位</p>
        ) : top ? (
          <>
            <p className={cn('truncate text-[1.8em] leading-tight font-bold', late ? 'text-clay' : 'text-ink')}>{top.text}</p>
            <p className={cn('truncate font-semibold', late ? 'text-clay' : 'text-ember-deep')}>
              {top.itemName} · 手牌 {top.tagCode} · 已叫 {latestMin} 分钟{late ? '（超时）' : ''}
              {top.recalled ? ' · 重叫过' : ''}
            </p>
          </>
        ) : (
          <p className="text-[1.4em] leading-tight font-bold text-ink-3">现在没有叫号</p>
        )}
      </div>
      {!view ? (
        <p className="m-auto p-6 text-ink-3">正在取…</p>
      ) : lanes.length === 0 ? (
        <p className="m-auto p-6 text-center text-[1.05em] text-ink-3" data-testid="screens-board-empty">
          现在没有在岗的技师（休假、未上牌、停牌的不列）
        </p>
      ) : (
        <div ref={setLanesEl} className="grid min-h-0 flex-1 gap-[0.6em] px-[1em] py-[0.6em]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} data-testid="screens-lanes">
          {shown.map((l) => (
            <Lane key={l.title} lane={l} reduced={reduced} paused={paused} />
          ))}
        </div>
      )}
      <Ticker items={ticker} still={reduced || paused} />
    </div>
  );
}

function Lane({ lane, reduced, paused }: { lane: WaitingLane; reduced: boolean; paused: boolean }) {
  const pinned = lane.queue.slice(0, WAITING_PIN);
  const rest = lane.queue.slice(WAITING_PIN);
  return (
    <section
      className={cn('flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[0.6em] border bg-card', lane.kind === null ? 'border-line-strong' : 'border-line')}
      data-testid="screens-lane"
      data-kind={lane.title}
      aria-label={`${lane.title}排位`}
    >
      <header className="border-b border-line px-[0.7em] py-[0.4em]">
        <span className="flex min-w-0 items-baseline gap-[0.4em]">
          <b className="truncate text-[1.35em] leading-tight">{lane.title}</b>
          {lane.short && (
            // 缺技师（第 1 批）：客人等满 5 分钟变实心红
            <span
              className={cn('shrink-0 rounded-[0.3em] px-[0.35em] font-bold', lane.short.minutes >= SHORT_ALERT_MINUTES ? 'bg-clay text-paper' : 'bg-clay-soft text-clay')}
              data-testid="screens-lane-short"
            >
              缺 {lane.short.count}
            </span>
          )}
        </span>
        <span className="block truncate text-[length:max(12px,0.85em)] text-ink-3">
          排队 {lane.queue.length} · 准备 {lane.prep.length}
          {lane.short ? ` · 客人已等 ${lane.short.minutes} 分钟` : ''}
        </span>
      </header>
      <div className="flex flex-col gap-[0.3em] p-[0.35em]">
        {lane.prep.map((c) => (
          <Card key={`p:${c.prep!.sessionId}`} card={c} />
        ))}
        {pinned.map((c) => (
          <Card key={c.techId} card={c} />
        ))}
        {lane.queue.length === 0 && lane.prep.length === 0 && <p className="px-[0.3em] py-[0.6em] text-ink-3">没有在排队的</p>}
      </div>
      <Roll cards={rest} reduced={reduced} paused={paused} />
      <footer className="truncate border-t border-line px-[0.7em] py-[0.35em] text-[length:max(12px,0.85em)] text-lake" data-testid="screens-lane-foot" title={laneFootText(lane)}>
        {laneFootText(lane)}
      </footer>
    </section>
  );
}

const PREP_TONE = {
  ok: 'border-pine/50 bg-pine-soft',
  warn: 'border-ember bg-ember-soft',
  late: 'border-clay bg-clay-soft',
} as const;
const PREP_INK = { ok: 'text-pine', warn: 'text-ember-deep', late: 'text-clay' } as const;

function Card({ card, ghost }: { card: WaitingCard; ghost?: boolean }) {
  const p = card.prep;
  const first = card.rank === 1;
  const tone = p?.clock.tone;
  return (
    <div
      className={cn(
        'flex min-w-0 items-center gap-[0.5em] rounded-[0.5em] border px-[0.5em]',
        p ? PREP_TONE[tone!] : first ? 'border-yuzu bg-yuzu-soft' : 'border-transparent bg-paper-3',
        first && !p ? 'h-[4.2em]' : 'h-[3.1em]',
      )}
      data-testid={ghost ? undefined : `screens-lane-card-${card.techNo}`}
      data-rank={card.rank ?? undefined}
      data-stage={p?.clock.stage}
      data-tone={tone}
      aria-hidden={ghost || undefined}
    >
      <span className={cn('num w-[1.6em] shrink-0 text-center leading-none font-extrabold', p ? cn('text-[1.2em]', PREP_INK[tone!]) : first ? 'text-[2em] text-yuzu-deep' : 'text-[1.5em] text-ink-3')}>
        {p ? (tone === 'late' ? '超' : p.clock.stage === 'accept' ? '接' : '起') : card.rank}
      </span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className={cn('flex min-w-0 items-baseline gap-[0.35em] font-bold', first && !p ? 'text-[1.35em]' : 'text-[1.1em]')}>
          <span className="num shrink-0 text-ink-2">{card.techNo}</span>
          <span className="truncate">{card.name}</span>
          {first && !p && <span className="shrink-0 rounded-[0.3em] bg-yuzu px-[0.3em] text-[length:max(12px,0.65em)] text-on-bright">准备</span>}
          {/* 第 4 批：这一列的工种是他兼做的 */}
          {card.secondary && (
            <span className="shrink-0 rounded-[0.3em] bg-lake-soft px-[0.3em] text-[length:max(12px,0.65em)] text-lake" data-testid={ghost ? undefined : 'screens-lane-secondary'}>
              兼
            </span>
          )}
        </span>
        {!p && card.totalRank != null && (
          <span className="block truncate text-[length:max(12px,0.8em)] text-ink-3" data-testid={ghost ? undefined : 'screens-lane-total'}>
            总第 {card.totalRank}
          </span>
        )}
        {p && (
          <span className={cn('block truncate text-[length:max(12px,0.85em)] font-semibold', PREP_INK[tone!])}>
            {tone === 'late' ? (p.clock.stage === 'accept' ? '超时没接' : '超时，请立即起钟') : p.clock.stage === 'accept' ? '请接单' : '请到房起钟'}
            {p.room ? ` · ${p.room}` : ''}
          </span>
        )}
      </span>
      {p && (
        <span className={cn('num shrink-0 text-[1.25em] font-extrabold', PREP_INK[tone!])} data-testid={ghost ? undefined : 'screens-lane-countdown'}>
          {countdownText(p.clock.leftMs)}
        </span>
      )}
    </div>
  );
}

/** 排在前 3 位后面的：放得下不动；放不下的匀速向上滚（两份接起来循环），减少动态效果时每 10 秒翻一页 */
function Roll({ cards, reduced, paused }: { cards: WaitingCard[]; reduced: boolean; paused: boolean }) {
  const [setEl, box] = useBox();
  const rowPx = ROW_EM * box.font;
  const perPage = Math.max(1, Math.floor(box.h / rowPx));
  const fits = box.h === 0 || cards.length <= perPage;
  const mode = cards.length === 0 ? 'none' : fits ? 'still' : reduced ? 'page' : 'roll';
  const pages = Math.max(1, Math.ceil(cards.length / perPage));
  const [page, setPage] = useState(0);
  const at = page % pages;
  useEffect(() => {
    if (mode !== 'page' || paused) return;
    const t = window.setTimeout(() => setPage((x) => (x + 1) % pages), WAITING_PAGE_SECONDS * 1000);
    return () => window.clearTimeout(t);
  }, [mode, paused, pages, at]);
  const row = (c: WaitingCard, ghost = false, k = '') => (
    <div key={`${k}${c.techId}`} className="pb-[0.3em]" style={{ height: `${ROW_EM}em` }}>
      <Card card={c} ghost={ghost} />
    </div>
  );
  // 「后面排队」一行不跟着滚：量的是它下面那一块，滚的内容只在那一块里露出来
  return (
    <div className="flex min-h-0 flex-1 flex-col px-[0.35em]" data-testid="screens-lane-roll" data-mode={mode} data-page={mode === 'page' ? at + 1 : undefined}>
      {mode !== 'none' && <p className="shrink-0 border-t border-dashed border-line px-[0.2em] pt-[0.3em] pb-[0.2em] text-[length:max(12px,0.8em)] text-ink-3">后面排队</p>}
      <div ref={setEl} className="min-h-0 flex-1 overflow-hidden">
        {mode === 'roll' ? (
          <div style={{ animation: `waiting-roll ${cards.length * WAITING_ROLL_SECONDS_PER_ROW}s linear infinite`, animationPlayState: paused ? 'paused' : 'running' }}>
            {cards.map((c) => row(c))}
            {cards.map((c) => row(c, true, 'g:'))}
          </div>
        ) : mode === 'page' ? (
          cards.slice(at * perPage, at * perPage + perPage).map((c) => row(c))
        ) : (
          cards.map((c) => row(c))
        )}
      </div>
    </div>
  );
}

const TICKER_TONE = { late: 'text-clay', warn: 'text-ember-deep', new: 'text-ink' } as const;

/** 底部字幕：一条条从右往左走；减少动态效果、暂停时不走，整条摆出来（放不下的截掉） */
function Ticker({ items, still }: { items: { key: string; tone: keyof typeof TICKER_TONE; text: string }[]; still: boolean }) {
  const body = items.map((t, i) => (
    <span key={t.key} className={cn('font-semibold', TICKER_TONE[t.tone])}>
      {i > 0 && <span className="px-[0.6em] text-ink-4">｜</span>}
      {t.text}
    </span>
  ));
  return (
    <div
      className="shrink-0 overflow-hidden border-t border-line bg-paper-2 py-[0.45em] text-[1.1em] whitespace-nowrap"
      data-testid="screens-ticker"
      data-still={still ? 'true' : undefined}
      aria-live="off"
    >
      {items.length === 0 ? (
        <span className="px-[1em] text-ink-3">现在没有超时、快超时的</span>
      ) : still ? (
        <span className="block truncate px-[1em]">{body}</span>
      ) : (
        <span className="inline-block pl-[100%]" style={{ animation: `waiting-ticker ${Math.max(20, items.length * 9)}s linear infinite` }}>
          {body}
        </span>
      )}
    </div>
  );
}
