// 技师提成绩效（店主 2026-12-13 第一份技师需求第 3 条，docs/TECH_1213.md 第 4 节）：技师管理「提成绩效」页签。
// 与「技师业绩」同一口径（结账那一刻账单上的技师明细，时段内反结账的冲回）；提成按后台「技师提成」的规则（每条明细按结账时刻的版本），
// 按当前版本的板块分列（SPA、康养……；没归板块、按原规则算的进「其他」），按岗位（名册里的技师类型）分段。

import type { PriceTier } from './catalog';

/** 提成没归到板块的那一列（按原规则算的、按分钟的规则里没归板块的项目） */
export const PERFORMANCE_OTHER_BOARD = '其他';
/** 没设类型的技师那一段 */
export const PERFORMANCE_NO_KIND = '未设类型';

export interface TechPerformanceRow {
  technicianId: number;
  techNo: string;
  name: string;
  nickname: string;
  /** 岗位：名册里的技师类型（足浴、按摩、SPA……）；没设为空字符串 */
  kind: string;
  grade: PriceTier;
  groupName: string | null;
  /** 离职的只在有业绩时列出 */
  active: boolean;
  /** 上钟数（钟数，含加钟；反结账的冲回） */
  clocks: number;
  designated: number;
  rotation: number;
  /** 扩钟（不含加钟） */
  call: number;
  extension: number;
  /** 营业额（分） */
  amount: number;
  /** 提成合计（分，各板块之和；扩钟待确认的按建议金额算进来） */
  commission: number;
  /** 其中扩钟待确认（分） */
  pending: number;
  /** 按板块分列的提成（分）：键是板块名称，没有的不写 */
  byBoard: Record<string, number>;
}

export interface TechPerformance {
  from: string;
  to: string;
  /** 板块列：当前规则版本的板块顺序，再加时段里出现过的旧板块，有归不进板块的再加「其他」 */
  boards: string[];
  /** 岗位的先后：名册的类型清单，再加在用的；有没设类型的放最后 */
  kinds: string[];
  rows: TechPerformanceRow[];
}

export type PerformanceTotals = Pick<TechPerformanceRow, 'clocks' | 'designated' | 'rotation' | 'call' | 'extension' | 'amount' | 'commission' | 'pending' | 'byBoard'>;

/** 几行加起来（每段小计、合计、导出的合计行共用） */
export function sumPerformance(rows: readonly TechPerformanceRow[]): PerformanceTotals {
  const t: PerformanceTotals = { clocks: 0, designated: 0, rotation: 0, call: 0, extension: 0, amount: 0, commission: 0, pending: 0, byBoard: {} };
  for (const r of rows) {
    t.clocks += r.clocks;
    t.designated += r.designated;
    t.rotation += r.rotation;
    t.call += r.call;
    t.extension += r.extension;
    t.amount += r.amount;
    t.commission += r.commission;
    t.pending += r.pending;
    for (const [b, v] of Object.entries(r.byBoard)) t.byBoard[b] = (t.byBoard[b] ?? 0) + v;
  }
  return t;
}

/** 按岗位分段：段的先后照 kinds，没设类型的叫「未设类型」放最后；空的段不要 */
export function groupByKind(rows: readonly TechPerformanceRow[], kinds: readonly string[]): { kind: string; rows: TechPerformanceRow[] }[] {
  const order = [...kinds.filter(Boolean), ...new Set(rows.map((r) => r.kind).filter((k) => k && !kinds.includes(k)))];
  const out = order.map((kind) => ({ kind, rows: rows.filter((r) => r.kind === kind) }));
  out.push({ kind: PERFORMANCE_NO_KIND, rows: rows.filter((r) => !r.kind) });
  return out.filter((g) => g.rows.length > 0);
}

/** 时段的快捷选项（今天、昨天、本周、本月、上月；另有自定义起止） */
export const PERFORMANCE_PRESETS = [
  { key: 'today', label: '今天' },
  { key: 'yesterday', label: '昨天' },
  { key: 'week', label: '本周' },
  { key: 'month', label: '本月' },
  { key: 'lastMonth', label: '上月' },
] as const;
export type PerformancePreset = (typeof PERFORMANCE_PRESETS)[number]['key'];

const utc = (date: string) => new Date(`${date}T00:00:00Z`);
const plusDays = (date: string, n: number) => {
  const d = utc(date);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** 快捷选项的起止（today 是今天的营业日 YYYY-MM-DD）：本周从周一算，本月、上月按自然月，都到今天为止 */
export function presetRange(preset: PerformancePreset, today: string): { from: string; to: string } {
  if (preset === 'today') return { from: today, to: today };
  if (preset === 'yesterday') return { from: plusDays(today, -1), to: plusDays(today, -1) };
  if (preset === 'week') return { from: plusDays(today, -((utc(today).getUTCDay() + 6) % 7)), to: today };
  const first = `${today.slice(0, 8)}01`;
  if (preset === 'month') return { from: first, to: today };
  const lastEnd = plusDays(first, -1);
  return { from: `${lastEnd.slice(0, 8)}01`, to: lastEnd };
}
