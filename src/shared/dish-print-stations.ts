// 菜品「同时出单档口」（店主 2026-12-14，docs/DINING_BUFFET_ROOM.md 第 5.4 节、docs/PENDING_DECISIONS.md TS1–TS9）：
// 一道菜除了主档口，还能在另外几个档口同时出单（后厨没有屏幕，只出纸）。服务端、菜品编辑共用的常量与说法。

/** 每道菜最多几个同时出单档口（TS7） */
export const MAX_PRINT_STATIONS = 3;
/** 「这边做什么」最多几个字（TS7） */
export const MAX_PRINT_STATION_TASK = 10;

/** 菜上设的一个同时出单档口 */
export interface DishPrintStation {
  stationId: number;
  stationName: string;
  /** 档口停用了的：留着设置，下单时不出这一张 */
  stationActive: boolean;
  /** 这边做什么（「饼」「酱料」）；空为不写 */
  task: string;
}

/** 操作记录、提示里的一句：面点（饼）、凉菜 */
export const printStationsText = (list: readonly { stationName: string; task: string }[]) =>
  list.length ? list.map((s) => (s.task ? `${s.stationName}（${s.task}）` : s.stationName)).join('、') : '（没有）';

/** 总单管着这道菜的几个同时出单档口时只列一行（TS4）：这边做什么去掉空的与重复的，用「、」连起来 */
export const mergeCopyTasks = (tasks: readonly string[]) => [...new Set(tasks.filter(Boolean))].join('、');

/** 厨房单上这一行的菜名：烤鸭 · 饼 */
export const copyLineName = (dish: string, task: string) => (task ? `${dish} · ${task}` : dish);

/** 厨房单上菜名下面的一行小字：同时出单 · 主档口 烤炉 */
export const copyLineNote = (mainStation: string) => `同时出单 · 主档口 ${mainStation}`;
