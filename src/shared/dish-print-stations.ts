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

// ───────────────────────── 导入表的一格（TS10） ─────────────────────────

/**
 * 全品类价目表 → 零点菜品表的「同时出单档口」一列（店主 2026-12-14「顺便要把导入菜品的模版也改了」，TS10）：
 * 写法与菜品编辑读回的一样——「面点（饼）、凉菜（酱料、葱丝）」，几个档口用顿号（逗号、分号、换行也认）隔开，
 * 这边做什么写在档口名后面的括号里（选填）；空着 = 这道菜的设置不改；写「无」= 去掉。切换生效时写到对接的菜上
 */
export const PRINT_STATIONS_HEAD = '同时出单档口';
/** 写这几个词是去掉这道菜的同时出单档口 */
export const PRINT_STATIONS_CLEAR: readonly string[] = ['无', '没有', '不要'];
/** 条目上记的这一格（整理过的原文）最长几个字：3 个档口名（最多 20 字）+ 括号里的做什么 */
export const PRINT_STATIONS_CELL_MAX = 120;

export type PrintStationsCell = { kind: 'keep' } | { kind: 'clear' } | { kind: 'set'; list: { name: string; task: string }[] };

/** 读「同时出单档口」一格：text 是整理过的写法（空着为 ''、去掉为「无」），条目上记它，导出照它写回 */
export function parsePrintStationsCell(raw: string): { ok: true; cell: PrintStationsCell; text: string } | { ok: false; message: string } {
  const s = raw.replace(/\r?\n/g, '、').replace(/\s+/g, ' ').trim();
  if (!s) return { ok: true, cell: { kind: 'keep' }, text: '' };
  if (PRINT_STATIONS_CLEAR.includes(s)) return { ok: true, cell: { kind: 'clear' }, text: PRINT_STATIONS_CLEAR[0]! };
  // 括号里的做什么也可能带顿号（「酱料、葱丝」）：只在括号外面断开
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '（' || ch === '(') depth += 1;
    if (ch === '）' || ch === ')') depth -= 1;
    if (depth < 0) return { ok: false, message: `「${s}」的括号没配对` };
    if (depth === 0 && /[、，,；;]/.test(ch)) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (depth !== 0) return { ok: false, message: `「${s}」的括号没配对` };
  parts.push(cur);
  const list: { name: string; task: string }[] = [];
  for (const part of parts.map((p) => p.trim()).filter(Boolean)) {
    const m = /^([^（()）]+?)\s*(?:[（(](.*)[）)])?$/.exec(part);
    if (!m) return { ok: false, message: `「${part}」看不懂：写档口名，做什么写在后面的括号里，比如「面点（饼）」` };
    const task = (m[2] ?? '').trim();
    if (task.length > MAX_PRINT_STATION_TASK) return { ok: false, message: `「${part}」括号里的做什么最多 ${MAX_PRINT_STATION_TASK} 个字` };
    list.push({ name: m[1]!.trim(), task });
  }
  if (list.length === 0) return { ok: true, cell: { kind: 'keep' }, text: '' };
  if (list.length > MAX_PRINT_STATIONS) return { ok: false, message: `同时出单档口最多 ${MAX_PRINT_STATIONS} 个（写了 ${list.length} 个）` };
  const keys = list.map((x) => x.name.toLowerCase());
  const dup = keys.find((k, i) => keys.indexOf(k) !== i);
  if (dup !== undefined) return { ok: false, message: `档口「${list[keys.indexOf(dup)]!.name}」写重复了` };
  return { ok: true, cell: { kind: 'set', list }, text: printStationsText(list.map((x) => ({ stationName: x.name, task: x.task }))) };
}

/** 导出时这道菜现在的设置写成一格（没有的空着：导回来空着是不改） */
export const printStationsCellOf = (list: readonly { stationName: string; task: string }[]) => (list.length ? printStationsText(list) : '');
