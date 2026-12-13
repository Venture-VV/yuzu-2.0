// 技师管理 · 提成绩效（店主 2026-12-13 第一份技师需求第 3 条，docs/TECH_1213.md 第 4 节）：只有「技师提成绩效」的人看得到。
// 技师与名册一致（在职的全列，离职的有业绩才列），按岗位（技师类型）分段、每段小计；提成按后台「技师提成」的规则，按板块分列。
// 时段：今天、昨天、本周、本月、上月、自定义；搜姓名、工号、花名、拼音首字母；勾选一位或几位导出（不勾导出全部），导出记审计。

import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Search } from 'lucide-react';
import { formatYuan } from '@shared/money';
import { normalizeQuery } from '@shared/pinyin-initials';
import { matchesTechnician } from '@shared/technician-admin';
import {
  groupByKind,
  PERFORMANCE_PRESETS,
  presetRange,
  sumPerformance,
  type PerformancePreset,
  type PerformanceTotals,
  type TechPerformance,
  type TechPerformanceRow,
} from '@shared/technician-performance';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { cn } from '../../lib/utils';
import { DataTable, type DataColumn } from '../../components/DataTable';
import { EmptyState } from '../../components/EmptyState';
import { LoadFailed } from '../../components/LoadFailed';
import { Badge, Card, Input, Segmented, Skeleton } from '../../components/ui';

type Range = PerformancePreset | 'custom';

export function PerformanceTab() {
  const session = useSession();
  const [range, setRange] = useState<Range>('month');
  const [custom, setCustom] = useState(() => presetRange('month', session.today));
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const { from, to } = range === 'custom' ? custom : presetRange(range, session.today);
  const bad = !from || !to || from > to || to > session.today;
  const q = useQuery({
    queryKey: ['technician-admin', 'performance', from, to],
    queryFn: () => api.get<TechPerformance>(`/api/technician-admin/performance?from=${from}&to=${to}`),
    enabled: !bad,
  });
  const p = q.data;
  const query = normalizeQuery(text);
  const rows = p ? p.rows.filter((r) => matchesTechnician(query, r)) : [];
  const groups = p ? groupByKind(rows, p.kinds) : [];
  const total = sumPerformance(rows);
  const chosen = p ? p.rows.filter((r) => picked.has(r.technicianId)) : [];
  const exportHref = `/api/technician-admin/performance.csv?from=${from}&to=${to}${chosen.length ? `&ids=${chosen.map((r) => r.technicianId).join(',')}` : ''}`;
  const toggle = (ids: number[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    setPicked(next);
  };

  return (
    <Card className="p-5" data-testid="tech-performance">
      <div className="flex flex-wrap items-center gap-2.5">
        <Segmented
          ariaLabel="时段"
          value={range}
          onChange={(v) => {
            if (v === 'custom' && range !== 'custom') setCustom({ from, to });
            setRange(v);
          }}
          options={[...PERFORMANCE_PRESETS.map((x) => ({ value: x.key as Range, label: x.label })), { value: 'custom' as Range, label: '自定义' }]}
        />
        {range === 'custom' && (
          <span className="flex items-center gap-1.5 text-[13px] text-ink-2">
            <Input
              type="date"
              value={custom.from}
              max={session.today}
              onChange={(e) => setCustom({ ...custom, from: e.target.value })}
              className="h-10 w-[150px]"
              aria-label="开始日期"
              data-testid="perf-from"
            />
            至
            <Input
              type="date"
              value={custom.to}
              max={session.today}
              onChange={(e) => setCustom({ ...custom, to: e.target.value })}
              className="h-10 w-[150px]"
              aria-label="结束日期"
              data-testid="perf-to"
            />
          </span>
        )}
        <div className="relative min-w-0 flex-1 basis-52">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
          <Input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="搜姓名、工号、花名，或拼音首字母"
            aria-label="搜索技师"
            className="pl-10"
            maxLength={20}
            inputMode="search"
            data-testid="perf-search"
          />
        </div>
        <a
          href={bad || !p ? undefined : exportHref}
          download
          aria-disabled={bad || !p}
          className={cn(
            'inline-flex h-11 items-center gap-1.5 rounded-md border border-line-strong bg-card px-3.5 text-[13.5px] font-bold',
            bad || !p ? 'pointer-events-none text-ink-4' : 'text-pine hover:border-ink-3',
          )}
          data-testid="perf-export"
        >
          <Download className="size-4" />
          {chosen.length ? `导出勾选的 ${chosen.length} 位` : '导出全部'}
        </a>
      </div>
      <p className="mt-2 text-[12.5px] text-ink-3">
        {from === to ? from : `${from} 至 ${to}`} · 结账时刻的提成规则（后台「技师提成」），反结账的冲回；扩钟待确认的按建议金额算进合计
        {bad && <span className="ml-2 font-semibold text-clay">起止日期不对（开始不能晚于结束，结束不能晚于今天）</span>}
      </p>
      {bad ? null : q.isPending ? (
        <Skeleton className="mt-3 h-64" />
      ) : !p ? (
        <LoadFailed title="提成绩效没取回来" onRetry={() => void q.refetch()} retrying={q.isFetching} testId="perf-failed" />
      ) : rows.length === 0 ? (
        <EmptyState art="search" title={p.rows.length ? '没有符合条件的技师' : '还没有技师'} description={p.rows.length ? '换个搜索词试试。' : '在「技师名册」里新建技师。'} />
      ) : (
        <>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-ink-2" data-testid="perf-summary">
            <span>
              提成合计 <b className="num text-[18px] text-ink">{formatYuan(total.commission)}</b>
            </span>
            <span>
              上钟 <b className="num text-[16px] text-ink">{total.clocks}</b> 钟
            </span>
            <span>
              扩钟 <b className="num text-[16px] text-ink">{total.call}</b> 钟
            </span>
            {total.pending !== 0 && <span className="text-ember">其中扩钟待确认 {formatYuan(total.pending)}</span>}
          </div>
          <DataTable
            className="mt-3"
            tableClassName="min-w-[860px]"
            columns={columns(p.boards, rows, picked, toggle)}
            rows={linesOf(groups)}
            rowKey={(l) => (l.t === 'row' ? `r${l.r.technicianId}` : `${l.t}-${l.kind}`)}
            rowTestId={(l) => (l.t === 'row' ? `perf-row-${l.r.techNo}` : l.t === 'sub' ? `perf-subtotal-${l.kind}` : `perf-kind-${l.kind}`)}
            rowClassName={(l) => (l.t === 'head' ? 'bg-paper-2/30' : l.t === 'sub' ? 'bg-paper-2/40 font-semibold' : undefined)}
            testId="perf-table"
          />
        </>
      )}
    </Card>
  );
}

/** 表格的一行：岗位的标题、技师、岗位小计 */
type Line = { t: 'head'; kind: string; count: number } | { t: 'row'; kind: string; r: TechPerformanceRow } | { t: 'sub'; kind: string; totals: PerformanceTotals };

const linesOf = (groups: { kind: string; rows: TechPerformanceRow[] }[]): Line[] =>
  groups.flatMap((g) => [
    { t: 'head' as const, kind: g.kind, count: g.rows.length },
    ...g.rows.map((r) => ({ t: 'row' as const, kind: g.kind, r })),
    { t: 'sub' as const, kind: g.kind, totals: sumPerformance(g.rows) },
  ]);

const totalsOf = (l: Line): PerformanceTotals | null => (l.t === 'row' ? l.r : l.t === 'sub' ? l.totals : null);

/** 列：勾选、工号、技师，上钟数、扩钟、加钟、点 / 轮、营业额、各板块、合计（带待确认） */
function columns(boards: readonly string[], rows: TechPerformanceRow[], picked: ReadonlySet<number>, toggle: (ids: number[], on: boolean) => void): DataColumn<Line>[] {
  const n = (key: string, header: string, cell: (t: PerformanceTotals) => ReactNode, bold = false): DataColumn<Line> => ({
    key,
    header,
    numeric: true,
    cellClassName: bold ? 'font-bold' : undefined,
    cell: (l) => {
      const t = totalsOf(l);
      return t ? cell(t) : null;
    },
  });
  return [
    {
      key: 'pick',
      header: (
        <input
          type="checkbox"
          className="size-4 accent-[var(--color-pine)]"
          aria-label="全选"
          checked={rows.length > 0 && rows.every((r) => picked.has(r.technicianId))}
          onChange={(e) =>
            toggle(
              rows.map((r) => r.technicianId),
              e.target.checked,
            )
          }
          data-testid="perf-pick-all"
        />
      ),
      align: 'center',
      className: 'w-10',
      cell: (l) =>
        l.t === 'row' ? (
          <input
            type="checkbox"
            className="size-4 accent-[var(--color-pine)]"
            aria-label={`勾选 ${l.r.techNo} 号 ${l.r.name}`}
            checked={picked.has(l.r.technicianId)}
            onChange={(e) => toggle([l.r.technicianId], e.target.checked)}
          />
        ) : null,
    },
    { key: 'no', header: '工号', cellClassName: 'num text-[15px] font-bold', cell: (l) => (l.t === 'row' ? l.r.techNo : null) },
    {
      key: 'name',
      header: '技师',
      cell: (l) =>
        l.t === 'head' ? (
          <span className="font-bold text-ink-2">
            {l.kind} <span className="font-normal text-ink-3">{l.count} 人</span>
          </span>
        ) : l.t === 'sub' ? (
          <span className="text-ink-2">{l.kind}小计</span>
        ) : (
          <>
            <span className="font-bold">{l.r.name}</span>
            {l.r.nickname && <span className="ml-1 text-[12.5px] text-ink-3">「{l.r.nickname}」</span>}
            {!l.r.active && (
              <Badge tone="clay" className="ml-1.5">
                离职
              </Badge>
            )}
            {l.r.groupName && <span className="ml-1.5 text-[12px] text-ink-3">{l.r.groupName}</span>}
          </>
        ),
    },
    n('clocks', '上钟数', (t) => t.clocks, true),
    n('call', '扩钟', (t) => t.call),
    n('extension', '加钟', (t) => t.extension),
    n('mix', '点钟 / 轮钟', (t) => (
      <span className="text-ink-3">
        {t.designated} / {t.rotation}
      </span>
    )),
    n('amount', '营业额', (t) => formatYuan(t.amount)),
    ...boards.map((b) => n(`board-${b}`, b, (t) => (t.byBoard[b] ? formatYuan(t.byBoard[b]) : <span className="text-ink-4">—</span>))),
    n(
      'commission',
      '提成合计',
      (t) => (
        <>
          {formatYuan(t.commission)}
          {t.pending !== 0 && <span className="block text-[12px] font-normal text-ember">待确认 {formatYuan(t.pending)}</span>}
        </>
      ),
      true,
    ),
  ];
}
