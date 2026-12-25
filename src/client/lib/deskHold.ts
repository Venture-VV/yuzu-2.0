// 先占住（防并发 BK19）的本机一份：页面登记「我选中了哪间房、哪几张手牌」，跟着正在操作标签的报到（components/DeskPresenceHost.tsx）一起发，
// 回来的「别处占着哪些」「我这一件没占上、被接手了」也只存这一份。占不上、取不到都当没有，不影响任何操作。
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { HOLD_WAIT_MS, type DeskHold, type HoldClaim, type HoldClash, type HoldKind, type HoldReply } from '@shared/desk-hold';
import { bumpPresence } from './deskPresence';
import { uuid } from './utils';

/** 要占的一件（一间房、一批手牌） */
export type HoldWant = Omit<HoldClaim, 'id' | 'take' | 'auto'> & { auto?: boolean };

interface Local extends HoldClaim {
  /** 占上过的：之后又说没占上（断网、放久了再回来）按「被接手」说 */
  mine: Set<string>;
  told: Set<string>;
  settle: ((c: HoldClash[]) => void) | null;
  ready: Promise<HoldClash[]>;
  onLate: (c: HoldClash[]) => void;
}
export interface HoldHandle {
  /** 第一次回话：没占上的几间（几张），占上了是空的；等不到也算空的 */
  ready: Promise<HoldClash[]>;
  release: () => void;
}

const local = new Map<string, Local>();
let watchers = 0;
let holds: readonly DeskHold[] = [];
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** 占住，马上报到；onLate：回话以后才被接手的（或回话晚了的）再叫 */
export function holdDesk(want: HoldWant, onLate: (c: HoldClash[]) => void, take = false): HoldHandle {
  const id = uuid();
  let answer: (c: HoldClash[]) => void = () => undefined;
  const ready = new Promise<HoldClash[]>((resolve) => (answer = resolve));
  const settle = (c: HoldClash[]) => {
    window.clearTimeout(timer);
    const me = local.get(id);
    if (me) me.settle = null;
    answer(c);
  };
  const timer = window.setTimeout(() => settle([]), HOLD_WAIT_MS);
  local.set(id, { auto: false, ...want, id, take, mine: new Set(), told: new Set(), settle, ready, onLate });
  bumpPresence();
  return {
    ready,
    release: () => {
      const me = local.get(id);
      if (!me) return;
      local.delete(id);
      me.settle?.([]);
      bumpPresence();
    },
  };
}

export const currentHolds = (): HoldClaim[] => [...local.values()].map(({ id, kind, act, keys, party, seats, auto, take }) => ({ id, kind, act, keys, party, seats, auto, take }));
/** 在看房态、发牌，或占着东西：报到要勤一点 */
export const holdsWanted = () => watchers > 0 || local.size > 0;

const setHolds = (next: readonly DeskHold[]) => {
  if (JSON.stringify(next) === JSON.stringify(holds)) return;
  holds = next;
  listeners.forEach((fn) => fn());
};
/** 等着第一次回话的都不等了：后台关着、取不到，操作照常 */
export const settleHolds = () => local.forEach((me) => me.settle?.([]));
/** 取不到、后台关掉、登录失效：当别处什么都没占 */
export const dropHolds = () => setHolds([]);
/** 还有没回话的占位时，等它们回话（最多等 HOLD_WAIT_MS）；都回过话了返回 null */
export const holdsAnswered = (): Promise<unknown> | null => {
  const open = [...local.values()].filter((me) => me.settle);
  return open.length ? Promise.all(open.map((me) => me.ready)) : null;
};

/** 报到的回话；sent 是这一次报上去的那几件的编号 */
export function applyHolds(sent: readonly string[], r: Partial<Pick<HoldReply, 'holds' | 'clashes'>>): void {
  // 服务端还是上一版（刚更新、还没重启完）时回话里没有这两样：当没人占着，页面照常用
  setHolds(r.holds ?? []);
  for (const id of sent) {
    const me = local.get(id);
    if (!me) continue;
    me.take = false;
    const mine = (r.clashes ?? []).filter((c) => c.claim === id).map((c) => ({ ...c, taken: c.taken || me.mine.has(c.key) }));
    const off = new Set(mine.map((c) => c.key));
    for (const k of me.keys) if (!off.has(k)) me.mine.add(k);
    // 又放开了、占上了的：再被接手时还要说
    for (const k of me.told) if (!off.has(k)) me.told.delete(k);
    const fresh = mine.filter((c) => !me.told.has(c.key));
    for (const c of fresh) me.told.add(c.key);
    if (me.settle) me.settle(fresh);
    else if (fresh.length) me.onLate(fresh);
  }
}

export type HoldsByKey = ReadonlyMap<string, readonly DeskHold[]>;
const NONE: HoldsByKey = new Map();
/** 别处占着的，按房间（手牌）分好；没有变化时还是同一个对象 */
function useLiveHolds(kind: HoldKind, on: boolean): HoldsByKey {
  useEffect(() => {
    if (!on) return;
    watchers += 1;
    bumpPresence();
    return () => {
      watchers -= 1;
      if (!watchers) bumpPresence();
    };
  }, [on]);
  const all = useSyncExternalStore(subscribe, () => holds);
  return useMemo(() => {
    const map = new Map<string, DeskHold[]>();
    for (const h of all) if (h.kind === kind) for (const k of h.keys) map.set(k, [...(map.get(k) ?? []), h]);
    return map;
  }, [all, kind]);
}

/** 同上（on：窗口没开时不用勤报到），再加一样：别处做完了先把页面的数据取回来（refetch）再去掉，中间不闪成空房、空牌 */
export function useHoldsByKey(kind: HoldKind, refetch: () => Promise<unknown>, on = true): HoldsByKey {
  const live = useLiveHolds(kind, on);
  const latest = useRef(refetch);
  latest.current = refetch;
  const [linger, setLinger] = useState(NONE);
  const before = useRef(live);
  useLayoutEffect(() => {
    const gone = [...before.current].filter(([k]) => !live.has(k));
    before.current = live;
    if (!gone.length) return;
    setLinger((m) => new Map([...m, ...gone]));
    void latest
      .current()
      .catch(() => undefined)
      .finally(() => setLinger((m) => new Map([...m].filter(([k, v]) => !gone.some((g) => g[0] === k && g[1] === v)))));
  }, [live]);
  return useMemo(() => (linger.size ? new Map([...linger, ...live]) : live), [live, linger]);
}

/**
 * 页面上现在选中的几件（整份给）：多了的占住，没了的放开。没占上、被接手的叫 onClash；
 * 返回 take(key)：「我来接手」这一间（这一张）
 */
export function useDeskHolds(wants: readonly HoldWant[], onClash: (c: HoldClash[], want: HoldWant) => void): (key: string) => void {
  const handles = useRef(new Map<string, { want: HoldWant; h: HoldHandle }>());
  const cb = useRef(onClash);
  cb.current = onClash;
  const start = useRef((sig: string, want: HoldWant, take: boolean) => {
    const late = (c: HoldClash[]) => {
      if (handles.current.get(sig)?.h === h) cb.current(c, want);
    };
    const h = holdDesk(want, late, take);
    handles.current.set(sig, { want, h });
    void h.ready.then((c) => c.length && late(c));
  }).current;
  const sigs = wants.map((w) => JSON.stringify(w));
  const all = sigs.join('\n');
  useEffect(() => {
    const now = new Map(all ? all.split('\n').map((s) => [s, JSON.parse(s) as HoldWant] as const) : []);
    // 先占新的再放旧的：同一间换个写法时中间不空着
    for (const [sig, want] of now) if (!handles.current.has(sig)) start(sig, want, false);
    for (const [sig, x] of handles.current)
      if (!now.has(sig)) {
        handles.current.delete(sig);
        x.h.release();
      }
  }, [all, start]);
  useEffect(() => {
    const map = handles.current;
    return () => {
      for (const x of map.values()) x.h.release();
      map.clear();
    };
  }, []);
  return (key) => {
    for (const [sig, x] of handles.current)
      if (x.want.keys.includes(key)) {
        x.h.release();
        start(sig, x.want, true);
      }
  };
}
