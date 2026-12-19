// 对客按摩双 APK（包房按摩 / 休息按摩）新单实时通知（店主 2026-12-19，方式 C）：
// 参照 room-terminal-live.ts：康美「项目安排（/crm/room-arrange）」与「康美养生（/crm/room-center）」长轮询
// GET /api/guest-massage/orders/live，APK 刷手牌提交或康美确认/排房/取消的事务提交后立刻 wakeGuestMassageWatchers()，
// 0.5 秒内唤醒同进程的所有康美端弹窗并响提示音；另起进程靠每隔 GUEST_MASSAGE_LIVE_RECHECK_MS 兜底自查。

export const GUEST_MASSAGE_LIVE_RECHECK_MS = 2_000;

const waiters = new Set<() => void>();

/** 对客按摩订单有变化（新单、确认、已排房、取消）：立即叫醒所有等待中的长轮询 */
export function wakeGuestMassageWatchers(): void {
  for (const wake of waiters) wake();
}

/** 等到被叫醒，或 ms 毫秒超时（先到先返） */
export function waitForGuestMassageChange(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      waiters.delete(done);
      resolve();
    };
    const timer = setTimeout(done, Math.max(0, ms));
    waiters.add(done);
  });
}
