// 万能卡独立操作日志的实时推送（长轮询唤醒）：
// 硬件柜锁桥实时回调、前台刷卡开锁或后台维护万能卡事务提交后，立即按门店唤醒等待中的长轮询连接，
// 让后台与前台独立日志视图在 0.5 秒内自动出现新记录，跨进程场景由每 2 秒轻量检查兜底。

export const MASTER_TAG_LIVE_RECHECK_MS = 2_000;

const waitersByStore = new Map<number, Set<() => void>>();

/** 本店万能卡日志有新增：立即叫醒所有等待中的长轮询 */
export function wakeMasterTagLogWatchers(storeId: number): void {
  const set = waitersByStore.get(storeId);
  if (!set) return;
  for (const wake of set) wake();
}

/** 等待本店万能卡日志更新，或 ms 毫秒超时（先到先返） */
export function waitForMasterTagLogChange(storeId: number, ms: number): Promise<void> {
  return new Promise((resolve) => {
    let set = waitersByStore.get(storeId);
    if (!set) {
      set = new Set();
      waitersByStore.set(storeId, set);
    }
    const done = () => {
      clearTimeout(timer);
      set.delete(done);
      if (set.size === 0 && waitersByStore.get(storeId) === set) waitersByStore.delete(storeId);
      resolve();
    };
    const timer = setTimeout(done, Math.max(0, ms));
    set.add(done);
  });
}
