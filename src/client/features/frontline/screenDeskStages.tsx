// 大屏新版（ScreenDeskPage）左边下面那一块「这块屏现在放的」：上钟播报（声音的样子、播报记录、叫了没到的）、
// 大堂导览屏（楼层图、图例、轮播）。候钟室电视（原「上钟轮播」）技师第 2 批起在 screenDeskWaiting.tsx。
// 全屏投屏时同一块铺满整屏，这台电脑就是那块屏。只画；翻页、换层、筛选由页面管。
import type { ClockroomBoard } from '@shared/clockroom';
import { CALL_KIND_LABELS } from '@shared/technician-admin';
import type { GuideData, GuideFloor } from '@shared/guide';
import { cn, formatTime } from '../../lib/utils';
import { GuideLegend, GuideMap } from '../guide/GuideMap';
import { callArrival, firstCalledAt, LATE_MINUTES, minutesSince, waitingSessions, type Tone } from './screenDeskModel';
import type { ScreenAnnouncer } from './screenDeskAnnouncer';

const TONE_TEXT: Record<Tone, string> = { ok: 'text-pine', warn: 'text-ember-deep', bad: 'font-bold text-clay', off: 'text-ink-3' };

/** 进度条（轮播翻页、导览换层）：key 换了就重来 */
export function Progress({ seconds, running, keyId }: { seconds: number; running: boolean; keyId: string }) {
  return (
    <span className="block h-1 w-full overflow-hidden rounded-full bg-line" aria-hidden>
      {running && <span key={keyId} className="block h-full origin-left bg-pine/70" style={{ animation: `screens-progress ${seconds}s linear forwards` }} />}
      <style>{'@keyframes screens-progress { from { transform: scaleX(0) } to { transform: scaleX(1) } }'}</style>
    </span>
  );
}

// ───────────── 上钟播报 ─────────────

export function CallStage({ board, ann, now, canRecall }: { board: ClockroomBoard; ann: ScreenAnnouncer; now: number; canRecall: boolean }) {
  const { claim, mine, pref, missed, speech, stale, awayMinutes } = ann;
  const muted = mine && pref.muted;
  const last = board.calls.at(-1) ?? null;
  const calls = [...board.calls].reverse();
  const waits = waitingSessions(board);
  const title = !speech.supported ? '这个浏览器不能朗读' : mine ? (muted ? '已静音：叫号不会出声' : '本机播报中') : claim ? `播报在另一台终端：${claim.label || '另一台终端'}` : '还没有终端负责播报';
  const sub = !speech.supported
    ? '换一台能朗读的终端（门店电脑的浏览器）来播报。'
    : mine
      ? muted
        ? `静音期间有 ${missed} 次叫号没有念；取消静音后不补念。`
        : speech.blocked
          ? '浏览器还没让出声：按 F3 试音（点一下页面也行）。'
          : !speech.hasVoice
            ? '没找到中文的朗读声音，可能念不出来：按 F3 试音听一下。'
            : '派钟、重叫时念一遍；只有这一台出声。'
      : claim
        ? `${claim.claimedByName} ${formatTime(claim.claimedAt)} 起在念，本机不出声；要换到这里按 F2「由本机接管」。`
        : '派钟不会出声：按 F2「由本机播报」。';
  return (
    <div className="space-y-3" data-testid="screens-call">
      <div
        className={cn(
          'flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[14px] border px-4 py-3',
          muted ? 'border-clay bg-clay-soft' : mine ? 'border-line bg-card' : 'border-ember/40 bg-ember-soft',
        )}
        data-testid="screens-call-state"
        data-announcer={mine ? (muted ? 'muted' : 'on') : claim ? 'other' : 'none'}
      >
        <div className="min-w-0 flex-1 basis-64">
          <p className={cn('text-[16px] font-bold', muted ? 'text-clay' : mine ? 'text-pine' : 'text-ember-deep')} role="status">
            {title}
          </p>
          <p className="mt-0.5 text-[13px] text-ink-2">{sub}</p>
          {stale && (
            <p className="mt-0.5 text-[13px] font-semibold text-ember-deep" data-testid="screens-call-stale">
              那台终端已经 {awayMinutes} 分钟没有报到，可能关掉了；不会自动转到本机，要的话按 F2 接管。
            </p>
          )}
          <p className="mt-1 text-[13px] break-words text-ink-2" data-testid="screens-call-last">
            <span className="text-ink-3">上一条{last ? ` ${formatTime(last.at)}` : ''}：</span>
            <span className="text-[15px] font-bold text-ink">{last ? last.text : '最近 10 分钟没有叫号'}</span>
          </p>
        </div>
        <div className="flex items-center gap-2 text-[13px] whitespace-nowrap text-ink-2" title="音量只记在本机">
          音量
          <span className="block h-2 w-20 overflow-hidden rounded-full bg-line sm:w-28">
            <span className="block h-full bg-pine" style={{ width: `${muted ? 0 : pref.volume}%` }} />
          </span>
          <b className="num w-10 text-right text-ink" data-testid="screens-call-volume">
            {muted ? '静音' : pref.volume}
          </b>
        </div>
      </div>
      <div className="rounded-[14px] border border-line bg-card" data-testid="screens-call-log">
        <div className="flex flex-wrap items-baseline gap-x-2 border-b border-line px-4 py-2">
          <h3 className="text-[14px] font-bold">播报记录</h3>
          <span className="text-[12.5px] text-ink-3">最近 10 分钟，最新的在上；后面写技师到没到（叫了 {LATE_MINUTES} 分钟没到标红）</span>
        </div>
        {calls.length === 0 ? (
          <p className="px-4 py-5 text-center text-[13px] text-ink-3">最近 10 分钟没有叫号</p>
        ) : (
          <ul className="divide-y divide-line">
            {calls.map((c) => {
              const a = callArrival(board, c, now);
              return (
                <li key={c.id} className={cn('flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2 text-[13px]', a?.late && 'bg-clay-soft')} data-testid="screens-call-row">
                  <span className="num w-11 shrink-0 text-ink-3">{formatTime(c.at)}</span>
                  <span className={cn('shrink-0 rounded px-1.5 py-0.5 text-[12px] font-semibold', c.kind === 'manual' ? 'bg-ember-soft text-ember-deep' : 'bg-paper-2 text-ink-2')}>
                    {CALL_KIND_LABELS[c.kind]}
                  </span>
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block font-semibold break-words text-ink">{c.text}</span>
                    <span className="block text-[12px] text-ink-3">{c.staffName}</span>
                  </span>
                  <span className={cn('shrink-0 text-[12.5px]', a ? TONE_TEXT[a.tone] : 'text-ink-4')} data-testid="screens-call-arrive">
                    {a?.text ?? '—'}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <p className="px-1 text-[12.5px] text-ink-3" data-testid="screens-call-rules">
        页面刚打开时已有的、超过一分半钟的、静音期间的叫号都不补念；三位以上的数字一位一位念（「201」念「二零一」）。
        {waits.length > 0 && (
          <span className="mt-1 block text-ink-2" data-testid="screens-call-waiting">
            叫了还没到的：
            {waits.map((s, i) => {
              const m = minutesSince(firstCalledAt(board, s), now);
              return (
                <span key={s.id}>
                  {i > 0 && '、'}
                  <b className={m >= LATE_MINUTES ? 'text-clay' : undefined}>
                    {s.techNo} 号 {s.techName}
                  </b>
                  （{m} 分钟{m >= LATE_MINUTES ? '，超时' : ''}）
                </span>
              );
            })}
            {canRecall ? ' · 输技师号或 Enter 菜单里重叫' : ' · 你的岗位不能重叫'}
          </span>
        )}
      </p>
    </div>
  );
}

// ───────────── 大堂导览屏 ─────────────

export function GuideStage({
  data,
  floors,
  index,
  idleVideo,
  full,
  foot,
  progress,
}: {
  data: GuideData;
  floors: GuideFloor[];
  index: number;
  idleVideo: string | null;
  full: boolean;
  foot: string;
  progress: { seconds: number; running: boolean; keyId: string };
}) {
  const floor = floors.length ? floors[index % floors.length]! : null;
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-paper-2 text-ink" data-testid="screens-guide" data-floor={floor?.code ?? ''}>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 px-[3%] py-2">
        <div className="min-w-0 flex-1">
          <p className={cn('truncate font-semibold text-ink-3', full ? 'text-[18px]' : 'text-[13px]')}>{data.storeName}</p>
          <p className={cn('truncate leading-tight font-bold', full ? 'text-[36px]' : 'text-[20px]')} data-testid="screens-guide-title">
            {floor ? `${floor.code}${floor.title ? ` ${floor.title}` : ''}` : '对客导览'}
            {floor && <span className={cn('ml-2 font-semibold text-ink-3', full ? 'text-[20px]' : 'text-[13px]')}>Floor {floor.code}</span>}
          </p>
        </div>
        {floors.length > 1 && (
          <div className="flex flex-wrap gap-1" aria-label="楼层">
            {floors.map((f, i) => (
              <span key={f.code} className={cn('num rounded-full px-2.5 py-0.5 text-[13px] font-bold', i === index % floors.length ? 'bg-pine text-paper' : 'bg-card text-ink-2')}>
                {f.code}
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 px-[3%] pb-2">
        {!floor ? (
          idleVideo ? (
            <video src={idleVideo} autoPlay muted loop playsInline className="h-full w-full rounded-xl bg-ink object-contain" data-testid="screens-guide-video" />
          ) : (
            <div className="flex h-full items-center justify-center rounded-xl bg-card p-4 text-center text-[15px] text-ink-3" data-testid="screens-guide-none">
              还没有在用的底图；素材库「门店大屏 · 待机视频」也没设，导览屏这时写「对客导览」
            </div>
          )
        ) : (
          <div className="h-full overflow-hidden rounded-xl bg-card p-2">
            <GuideMap key={floor.code} big={full} floor={floor} zones={data.zones.filter((z) => z.floorCode === floor.code)} markers={data.markers.filter((m) => m.floorCode === floor.code)} />
          </div>
        )}
      </div>
      {floor && (
        <div className="shrink-0 overflow-hidden px-[3%] pb-1">
          <GuideLegend big={full} zones={data.zones.filter((z) => z.floorCode === floor.code)} markers={data.markers.filter((m) => m.floorCode === floor.code)} />
        </div>
      )}
      <div className="flex shrink-0 items-center gap-3 px-[3%] pt-1 pb-2 text-[12.5px] text-ink-2">
        <span className="min-w-0 flex-1" data-testid="screens-guide-foot">
          {foot}
        </span>
        <span className="w-24 shrink-0">
          <Progress {...progress} />
        </span>
      </div>
    </div>
  );
}
