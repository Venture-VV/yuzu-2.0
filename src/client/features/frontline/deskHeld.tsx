/**
 * 先占住（防并发 BK19，店主 2026-12-23）各页共用的一问与「先占住再做」：房间（roomDeskHolds.tsx）、桌台、台位、技师都用这一份。
 * 占不上、取不到、后台关了都照常往下走，服务端提交时照旧核对。
 */
import { Hand } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { holdShort, holdText, holdsClash, type DeskHold, type HoldAct, type HoldClash, type HoldKind } from '@shared/desk-hold';
import { presenceWho } from '@shared/desk-presence';
import { holdDesk, useHoldsByKey, type HoldHandle, type HoldWant } from '../../lib/deskHold';
import { serverNowMs } from '../../lib/serverClock';
import type { useAsk } from './deskKit';

type Kit = ReturnType<typeof useAsk>;
type Say = (title: string, body?: string) => void;

/** 问的说法：换一个、让出去的话、接手以后别处那边怎样 */
export interface HeldWords {
  swap: string;
  swapSub: string;
  /** 他那边留着什么 */
  keep: string;
  /** 接手那一项另外的叫法（默认「我来接手」）、前面那句劝（默认「换一个最快」） */
  take?: string;
  tip?: string;
}
export const ROOM_WORDS: HeldWords = { swap: '换一间', swapSub: '这间让给他', keep: '他填好的客人、项目都留着' };
export const TABLE_WORDS: HeldWords = { swap: '换一桌', swapSub: '这桌让给他', keep: '他那一步停下，换一桌再开' };
export const TECH_WORDS: HeldWords = { swap: '换一位', swapSub: '这位技师让给他', keep: '他填好的客人、项目、房间都留着' };
/** 轮钟轮到的那位别处正点名在排：换一位要写改派原因，所以是等一下，不是换 */
export const TURN_WORDS: HeldWords = {
  swap: '等一下',
  swapSub: '他派出去以后，轮钟自动换成下一位',
  keep: '写着前面还有几位',
  take: '照轮钟先派给这位',
  tip: '轮钟不能跳过排在前面的，等他派完最省事',
};
export const SPOT_WORDS: HeldWords = { swap: '换一台', swapSub: '这台让给他', keep: '他那一步停下，换一台再开' };

/** 别处占着时先问一句；返回要不要接手 */
export async function askHeldBy(kit: Kit, name: string, by: DeskHold, w: HeldWords): Promise<boolean> {
  const v = await kit.askFor({
    title: `${name} 别处先选了`,
    prompt: `${holdText(by, serverNowMs())}。${w.tip ?? `${w.swap}最快；他走开了、或者跟他说好了，再接手`}`,
    options: [
      { label: w.swap, sub: w.swapSub, value: 'swap' },
      { label: w.take ?? '我来接手', sub: `${by.by} 那边马上收到提示，${w.keep}`, value: 'take' },
    ],
  });
  return v === 'take';
}

/** 先占住再做：别处占着的先问，选了「换一个」不做（返回 swap，让页面接着选别的）；做到一半被接手的停下来；做完、退出都放开 */
export type HeldRun = (o: { name: string; want: HoldWant; known: readonly DeskHold[]; words: HeldWords }, fn: () => Promise<unknown> | unknown) => Promise<'swap' | void>;
export function useHeldRun(c: { kit: Kit; bad: Say }): HeldRun {
  const latest = useRef(c);
  latest.current = c;
  /** 把正在问的那一句收起来，等这一步停下；已经提交出去的等它回来（由服务端说了算）。返回是不是收起来的 */
  const stop = async (job: Promise<unknown>) => {
    let over = false;
    let shut = false;
    const end = () => (over = true);
    job.then(end, end);
    for (; !over; await new Promise((r) => window.setTimeout(r, 30)))
      if (latest.current.kit.ask) {
        shut = true;
        latest.current.kit.done(null);
      }
    return shut;
  };
  return async ({ name, want, known, words }, fn) => {
    let take = holdsClash(want, known);
    if (take && !(await askHeldBy(latest.current.kit, name, known[0]!, words))) return 'swap';
    for (;;) {
      // 边占边做，不等回话（刷卡器、手快的人不会落空）；没占上、被接手了再把正在问的收起来
      let tell: (x: HoldClash) => void = () => undefined;
      const lost = new Promise<HoldClash>((res) => (tell = res));
      const h = holdDesk(want, ([x]) => tell(x!), take);
      void h.ready.then(([x]) => x && tell(x));
      const job = Promise.resolve(fn());
      try {
        const x = await Promise.race([job.then(() => null), lost]);
        if (!x || !(await stop(job))) return;
        if (x.taken) return latest.current.bad(`${name} 被 ${presenceWho(x.by)} 接手了，这一步停了`, `${words.swap}再来`);
        h.release();
        if (!(await askHeldBy(latest.current.kit, name, x.by, words))) return 'swap';
        take = true;
      } finally {
        h.release();
      }
    }
  };
}

/** 一次填好几张床位、几位技师的（大厅开单）：选一个占一个；别处占着的先问，不接手返回 false */
export interface HeldKeep<T> {
  add: (x: T) => Promise<boolean>;
  only: (keys: readonly string[]) => void;
}
export function keepHeld<T>(c: {
  of: (x: T) => readonly DeskHold[];
  want: (x: T) => HoldWant;
  key: (x: T) => string;
  name: (x: T) => string;
  words: HeldWords;
  /** 被接手以后怎么办 */
  lost: string;
  kit: () => Kit;
  no: Say;
  bad: Say;
}): HeldKeep<T> {
  const held = new Map<string, HoldHandle>();
  const add = async (x: T) => {
    const by = c.of(x)[0];
    const name = c.name(x);
    if (by && !(await askHeldBy(c.kit(), name, by, c.words))) return false;
    const late = ([l]: HoldClash[]) =>
      l!.taken ? c.bad(`${name} 被 ${presenceWho(l!.by)} 接手了`, c.lost) : c.no(`${name}：${holdText(l!.by, serverNowMs())}`, `提交前先跟他对一下，或${c.words.swap}`);
    const h = holdDesk(c.want(x), late, !!by);
    void h.ready.then((l) => l.length && late(l));
    held.set(c.key(x), h);
    return true;
  };
  const only = (keys: readonly string[]) => {
    for (const [k, h] of held)
      if (!keys.includes(k)) {
        h.release();
        held.delete(k);
      }
  };
  return { add, only };
}

/** 桌台、台位这样「一张只给一处用」的：谁占着、卡片上写什么、先占住再做 */
export function useHeldSpots(c: { kind: HoldKind; words: HeldWords; kit: Kit; bad: Say; refetch: () => Promise<unknown> }) {
  const all = useHoldsByKey(c.kind, c.refetch);
  const texts = useMemo(() => new Map([...all].map(([k, hs]) => [k, holdShort(hs)] as const)), [all]);
  const go = useHeldRun(c);
  return {
    /** 卡片上写的「小王 正在开台」 */
    texts,
    run: (key: string, name: string, act: HoldAct, fn: () => Promise<unknown> | unknown) =>
      go({ name, want: { kind: c.kind, act, keys: [key], party: null, seats: null }, known: all.get(key) ?? [], words: c.words }, fn),
  };
}

/** 桌台、台位格子上写的「小王 正在开台」 */
export function HeldMark({ text, testId }: { text: string | undefined; testId: string }) {
  if (!text) return null;
  return (
    <span className="mt-0.5 flex w-full items-start gap-1 text-[12px] font-medium text-yuzu-deep" data-testid={testId}>
      <Hand className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span className="min-w-0">{text}</span>
    </span>
  );
}
