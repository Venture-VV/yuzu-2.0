// 同一台电脑上别的标签页改了东西，叫这边马上再取一次（店主 2026-12-13《品牌部菜单需求》，docs/EMENU_DISH_POOL_1213.md 第 4 节）：
// 在一个标签页的「菜品管理」里上架、下架，开着「电子菜单 → 分类与版面」的另一个标签页马上跟上，不用刷新。
// 用浏览器自带的 BroadcastChannel；不支持的浏览器什么都不做，靠各页自己的定时取数（useLivePoll）兜底。
// 只传「哪一类变了」，不传数据：收到以后各页照常向服务端取。

const CHANNEL = 'yuzu.tab-signal';

/** 变了的是哪一类：dishes = 菜品管理的菜（上下架、改名、改价、导入、删除）；studio = 工作台平板电子菜单版面草稿保存、发布或回滚 */
export type TabTopic = 'dishes' | 'studio';

const channel = (): BroadcastChannel | null => {
  try {
    return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  } catch {
    return null;
  }
};

/** 告诉别的标签页（同一个标签页里的监听也会收到） */
export function announce(topic: TabTopic): void {
  const ch = channel();
  if (!ch) return;
  try {
    ch.postMessage({ topic });
  } finally {
    ch.close();
  }
}

/** 收到 topic 变了时叫 onSignal；返回收尾函数（useLivePoll 的 subscribe 直接用） */
export function onTabSignal(topic: TabTopic, onSignal: () => void): () => void {
  const ch = channel();
  if (!ch) return () => undefined;
  ch.onmessage = (e: MessageEvent<{ topic?: unknown }>) => {
    if (e.data?.topic === topic) onSignal();
  };
  return () => ch.close();
}
