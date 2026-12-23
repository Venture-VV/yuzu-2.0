import { useEffect, useRef } from 'react';
import { HOLD_PING_MS, MAX_HOLD_CLAIMS, type HoldReply } from '@shared/desk-hold';
import { MAX_PRESENCE_ITEMS, MAX_PRESENCE_TARGETS, PRESENCE_EXPIRE_MS, PRESENCE_IDLE_MS, PRESENCE_PING_MS, type DeskPresenceReply } from '@shared/desk-presence';
import { useTerminalState } from '../features/devices/terminal';
import { api, isRejected, request } from '../lib/api';
import { applyHolds, currentHolds, dropHolds, holdsWanted, settleHolds } from '../lib/deskHold';
import { currentClaims, presenceWanted, setOthers, usePresenceVersion } from '../lib/deskPresence';
import { useDeviceName } from '../lib/deviceName';
import { useLivePoll } from '../lib/livePoll';
import { uuid } from '../lib/utils';

const URL = '/api/frontdesk/presence';
const PAGE = uuid();
/** 后台关掉标签以后：一分钟才问一次是不是又打开了 */
const OFF_RETRY_MS = 60_000;
const ACTIVITY = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/**
 * 正在操作标签（防并发 BK12）的报到：一个窗口一份，挂在 App 上。开始结账、加单，做完，换一张手牌时马上报，平时 10 秒一次；
 * 三分钟没有动作的不再算「正在操作」。报不出去什么都不提示：标签只是提醒，结账和下单不等它。
 * 先占住（BK19）跟着同一次报到走：看房态、发牌的页面和占着房间、手牌时 3 秒一次。
 * 窗口切到后台时只要还在做（收款、开房做到一半去看别的窗口）照旧报到，不然别处约 45 秒就看不到了；三分钟没动作照样不算。
 */
export function DeskPresenceHost() {
  const version = usePresenceVersion();
  const name = useDeviceName();
  const terminal = useTerminalState().terminal;
  const device = name || terminal || '';
  // 时刻都用 performance.now()：只算隔了多久，机器的钟被改了也不受影响
  const s = useRef({ seq: 0, applied: 0, told: false, okAt: 0, offAt: 0, activeAt: 0, wake: () => {} });

  const fast = holdsWanted();
  const isIdle = () => performance.now() - s.current.activeAt >= PRESENCE_IDLE_MS;
  const clear = () => {
    setOthers([]);
    dropHolds();
  };
  const report = () => {
    const idle = isIdle();
    const items = idle
      ? []
      : currentClaims()
          .slice(0, MAX_PRESENCE_ITEMS)
          .map((c) => ({ action: c.action, visitIds: (c.visitIds ?? []).slice(0, MAX_PRESENCE_TARGETS), sessionIds: (c.sessionIds ?? []).slice(0, MAX_PRESENCE_TARGETS) }));
    return { page: PAGE, seq: ++s.current.seq, device, items, holds: idle ? [] : currentHolds().slice(0, MAX_HOLD_CLAIMS) };
  };

  useLivePoll(
    async () => {
      const st = s.current;
      // 没有人看、也没有事在做：做完那一下再报一次空的，之后不报
      if (!presenceWanted() && !holdsWanted() && !st.told) return;
      if (st.offAt && performance.now() - st.offAt < OFF_RETRY_MS) return settleHolds();
      const body = report();
      if (body.items.length || body.holds.length) st.told = true;
      try {
        const r = await api.post<DeskPresenceReply & HoldReply>(URL, body, { timeoutMs: 5_000 });
        if (body.seq < st.applied) return;
        st.applied = body.seq;
        st.told = body.items.length > 0 || body.holds.length > 0;
        st.okAt = performance.now();
        st.offAt = r.on || r.holdOn ? 0 : performance.now();
        setOthers(r.others);
        applyHolds(
          body.holds.map((h) => h.id),
          r,
        );
      } catch (e) {
        settleHolds();
        // 服务器明确不收（登录失效、没有权限）：没有记下，也不再报；退到登录页以后不反复去问
        if (isRejected(e)) {
          st.told = false;
          clear();
          return;
        }
        // 取不到：上一次的过了有效时间就不再显示
        if (performance.now() - st.okAt >= PRESENCE_EXPIRE_MS) clear();
      }
    },
    [version, device, fast],
    {
      // 连着变几次（敲人数、读卡器打字）合成一次报
      delayMs: 60,
      intervalMs: fast ? HOLD_PING_MS : PRESENCE_PING_MS,
      whenHidden: () => s.current.told && !isIdle(),
      onOffline: () => {
        settleHolds();
        if (performance.now() - s.current.okAt >= PRESENCE_EXPIRE_MS) clear();
      },
      subscribe: (wake) => {
        s.current.wake = wake;
        return () => {
          s.current.wake = () => {};
        };
      },
    },
  );

  useEffect(() => {
    const active = () => {
      const st = s.current;
      const wasIdle = performance.now() - st.activeAt >= PRESENCE_IDLE_MS;
      st.activeAt = performance.now();
      if (wasIdle) st.wake();
    };
    // 关页面、刷新：让浏览器把「没在做了」发完，别处不用等 45 秒
    const leave = () => {
      if (!s.current.told) return;
      s.current.told = false;
      void request('POST', URL, { page: PAGE, seq: ++s.current.seq, device: '', items: [], holds: [] }, { keepalive: true }).catch(() => {});
    };
    for (const e of ACTIVITY) window.addEventListener(e, active, { capture: true, passive: true });
    window.addEventListener('pagehide', leave);
    return () => {
      for (const e of ACTIVITY) window.removeEventListener(e, active, { capture: true });
      window.removeEventListener('pagehide', leave);
    };
  }, []);
  return null;
}
