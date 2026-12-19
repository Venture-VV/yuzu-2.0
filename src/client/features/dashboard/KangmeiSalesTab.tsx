// 康美部员工出单项目数据统计主看板（店主 2026-12-19 确认方案）：
//   · 独立岗位权限「kangmeiSales.read」强控（仅部门负责人及以上可见，普通员工不可见）；
//   · 仅统计康美部员工；按项目数统计（不按钟数）；默认挂账原价、分段算阶梯；绝不混入技师提成人/扩钟人；
//   · 一屏直达：「提成规则配置」「导出明细 / 勾选汇总」「方案试算对比」「员工行尾明细 › 抽屉」。

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Download, RefreshCw, Search, Settings2, Sparkles } from 'lucide-react';
import {
  formatRateBp,
  KANGMEI_LINE_SOURCE_LABELS,
  KANGMEI_LINE_SOURCES,
  KANGMEI_RULE_MODE_LABELS,
  KANGMEI_SALES_SCOPES,
  matchesKangmeiStaff,
  type KangmeiCommissionSettings,
  type KangmeiItemSummaryRow,
  type KangmeiLineSource,
  type KangmeiSalesScope,
  type KangmeiSalesSummary,
  type KangmeiStaffSummaryRow,
} from '@shared/kangmei-sales';
import { formatYuan } from '@shared/money';
import { normalizeQuery } from '@shared/pinyin-initials';
import { PERFORMANCE_PRESETS, presetRange, type PerformancePreset } from '@shared/technician-performance';
import { api } from '../../lib/api';
import { useLivePoll } from '../../lib/livePoll';
import { REVENUE_REFRESH_MS, useBusinessToday } from '../../lib/revenue';
import { cn } from '../../lib/utils';
import { DataTable, type DataColumn } from '../../components/DataTable';
import { EmptyState } from '../../components/EmptyState';
import { LoadFailed } from '../../components/LoadFailed';
import { Money } from '../../components/Money';
import { Badge, Button, Card, Input, SectionTitle, Segmented, Select, Skeleton } from '../../components/ui';
import { buildKangmeiQueryParams, KangmeiExportDialog, KangmeiStaffDetailSheet, type KangmeiQueryFilters } from './KangmeiSalesDrawers';
import { KangmeiSalesRulesView } from './KangmeiSalesRulesView';

type RangeKey = PerformancePreset | 'custom';
type ViewMode = 'staff' | 'item';
type PriceBucket = 'all' | 'lt500' | '500_999' | '1000_1999' | 'ge2000';
type StaffSortKey = 'commission' | 'orders' | 'amount';

function priceRangeOf(bucket: PriceBucket): { minPrice?: number; maxPrice?: number } {
  if (bucket === 'lt500') return { minPrice: 0, maxPrice: 49_999 };
  if (bucket === '500_999') return { minPrice: 50_000, maxPrice: 99_999 };
  if (bucket === '1000_1999') return { minPrice: 100_000, maxPrice: 199_999 };
  if (bucket === 'ge2000') return { minPrice: 200_000 };
  return {};
}

const BAR_COLORS = ['bg-pine', 'bg-lake', 'bg-yuzu', 'bg-moss', 'bg-ember'];

export function KangmeiSalesTab() {
  const today = useBusinessToday();
  const [subView, setSubView] = useState<'board' | 'rules'>('board');
  const [range, setRange] = useState<RangeKey>('month');
  const [custom, setCustom] = useState(() => presetRange('month', today));
  const [scope, setScope] = useState<KangmeiSalesScope>('settled');
  const [viewMode, setViewMode] = useState<ViewMode>('staff');
  const [category, setCategory] = useState('');
  const [itemId, setItemId] = useState('');
  const [priceBucket, setPriceBucket] = useState<PriceBucket>('all');
  const [source, setSource] = useState<KangmeiLineSource | ''>('');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<StaffSortKey>('commission');
  const [simVersionId, setSimVersionId] = useState<number | undefined>(undefined);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [detailStaff, setDetailStaff] = useState<KangmeiStaffSummaryRow | null>(null);
  const [exportState, setExportState] = useState<{ open: boolean; kind: 'summary' | 'lines' | 'items' }>({ open: false, kind: 'summary' });

  const { from, to } = range === 'custom' ? custom : presetRange(range, today);
  const badRange = !from || !to || from > to || to > today;

  const filters: KangmeiQueryFilters = useMemo(
    () => ({
      from,
      to,
      category: category || undefined,
      itemIds: itemId || undefined,
      ...priceRangeOf(priceBucket),
      source: source || undefined,
      simulateVersionId: simVersionId,
    }),
    [from, to, category, itemId, priceBucket, source, simVersionId],
  );
  const qs = buildKangmeiQueryParams(filters);

  const rulesMeta = useQuery({
    queryKey: ['admin', 'kangmei-commission-rules'],
    queryFn: () => api.get<KangmeiCommissionSettings>('/api/admin/kangmei/commission-rules'),
  });

  const q = useQuery({
    queryKey: ['kangmei-sales', 'summary', qs],
    queryFn: () => api.get<KangmeiSalesSummary>(`/api/kangmei/sales/summary?${qs}`),
    enabled: !badRange && subView === 'board',
  });
  const { refetch } = q;

  useLivePoll(
    async () => {
      if (subView === 'board' && !badRange) await refetch({ cancelRefetch: false });
    },
    [subView, badRange, refetch, qs],
    { intervalMs: REVENUE_REFRESH_MS, delayMs: REVENUE_REFRESH_MS },
  );

  const data = q.data;
  const includeUnsettled = scope === 'live';
  const normSearch = normalizeQuery(search);

  const staffRows = useMemo(() => {
    const list = (data?.staffRows ?? []).filter((r) => matchesKangmeiStaff(normSearch, r));
    return [...list].sort((a, b) => {
      const aComm = a.totalCommission + (includeUnsettled ? a.unsettled.totalCommission : 0);
      const bComm = b.totalCommission + (includeUnsettled ? b.unsettled.totalCommission : 0);
      const aOrd = a.orderCount + (includeUnsettled ? a.unsettled.orderCount : 0);
      const bOrd = b.orderCount + (includeUnsettled ? b.unsettled.orderCount : 0);
      const aAmt = a.amount + (includeUnsettled ? a.unsettled.amount : 0);
      const bAmt = b.amount + (includeUnsettled ? b.unsettled.amount : 0);
      if (sortBy === 'orders') return bOrd - aOrd || bComm - aComm;
      if (sortBy === 'amount') return bAmt - aAmt || bComm - aComm;
      return bComm - aComm || bAmt - aAmt;
    });
  }, [data?.staffRows, normSearch, sortBy, includeUnsettled]);

  const itemRows = useMemo(() => {
    const list = data?.itemRows ?? [];
    if (!normSearch) return list;
    return list.filter((x) => x.itemName.toLowerCase().includes(normSearch) || x.category.toLowerCase().includes(normSearch));
  }, [data?.itemRows, normSearch]);

  const pickedList = useMemo(() => staffRows.filter((r) => picked.has(r.sellerKey)).map((r) => r.sellerKey), [staffRows, picked]);

  const togglePick = (keys: string[], on: boolean) => {
    const next = new Set(picked);
    for (const k of keys) {
      if (on) next.add(k);
      else next.delete(k);
    }
    setPicked(next);
  };

  const displayTotals = useMemo(() => {
    if (!data) return null;
    const t = data.totals;
    const orderCount = t.orderCount + (includeUnsettled ? t.unsettledOrderCount : 0);
    const amount = t.amount + (includeUnsettled ? t.unsettledAmount : 0);
    const totalCommission = t.totalCommission + (includeUnsettled ? t.unsettledCommission : 0);
    const avgRateBp = amount > 0 ? Math.round((totalCommission * 10_000) / amount) : 0;
    const avgUnit = orderCount > 0 ? Math.round(amount / orderCount) : 0;
    const highPriceBp = t.amount > 0 ? Math.round((t.highPriceAmount * 10_000) / t.amount) : 0;
    return { ...t, orderCount, amount, totalCommission, avgRateBp, avgUnit, highPriceBp };
  }, [data, includeUnsettled]);

  if (subView === 'rules') {
    return <KangmeiSalesRulesView from={from} to={to} baselineSummary={data} onBack={() => setSubView('board')} />;
  }

  const staffColumns: DataColumn<KangmeiStaffSummaryRow>[] = [
    {
      key: 'pick',
      header: (
        <input
          type="checkbox"
          className="size-4 accent-[var(--color-pine)]"
          aria-label="全选康美部员工"
          checked={staffRows.length > 0 && staffRows.every((r) => picked.has(r.sellerKey))}
          onChange={(e) =>
            togglePick(
              staffRows.map((r) => r.sellerKey),
              e.target.checked,
            )
          }
          data-testid="kangmei-pick-all"
        />
      ),
      align: 'center',
      className: 'w-10',
      cell: (r) => (
        <input
          type="checkbox"
          className="size-4 accent-[var(--color-pine)]"
          aria-label={`勾选 ${r.name}`}
          checked={picked.has(r.sellerKey)}
          onChange={(e) => togglePick([r.sellerKey], e.target.checked)}
        />
      ),
    },
    {
      key: 'staff',
      header: '员工 / 工号',
      cell: (r) => (
        <div>
          <div className="font-bold text-ink">
            {r.name}
            {!r.active && <Badge className="ml-1.5">离职</Badge>}
          </div>
          <div className="num text-[12px] text-ink-3">
            {r.sellerNo} · {r.title}
          </div>
        </div>
      ),
    },
    {
      key: 'orders',
      header: '有效出单',
      numeric: true,
      cell: (r) => {
        const cnt = r.orderCount + (includeUnsettled ? r.unsettled.orderCount : 0);
        return (
          <div>
            <div className="num font-bold text-ink">{cnt} 单</div>
            <div className="num text-[12px] text-ink-3">指定项 {r.designatedCount}</div>
          </div>
        );
      },
    },
    {
      key: 'tier',
      header: '出单量阶梯',
      cell: (r) =>
        r.tierLabel ? (
          <Badge tone={r.tierRateBp >= 200 ? 'pine' : r.tierRateBp >= 100 ? 'yuzu' : r.tierRateBp > 0 ? 'lake' : 'neutral'}>
            {r.tierLabel}
            {r.tierRateBp > 0 ? ` +${formatRateBp(r.tierRateBp)}` : ''}
          </Badge>
        ) : (
          <span className="text-[12px] text-ink-3">—</span>
        ),
    },
    {
      key: 'amount',
      header: '出单总额',
      numeric: true,
      cell: (r) => <Money cents={r.amount + (includeUnsettled ? r.unsettled.amount : 0)} />,
    },
    {
      key: 'designated',
      header: '指定项目额',
      numeric: true,
      cell: (r) => <Money cents={r.designatedAmount} className="text-ink-2" />,
    },
    {
      key: 'base',
      header: '基础提成',
      numeric: true,
      cell: (r) => <Money cents={r.baseCommission + (includeUnsettled ? r.unsettled.baseCommission : 0)} />,
    },
    {
      key: 'bonus',
      header: '阶梯加成',
      numeric: true,
      cell: (r) => {
        const b = r.bonusCommission + (includeUnsettled ? r.unsettled.bonusCommission : 0);
        return <span className={cn('num font-semibold', b > 0 ? 'text-yuzu-deep' : 'text-ink-3')}>{b > 0 ? `+${formatYuan(b)}` : formatYuan(b)}</span>;
      },
    },
    {
      key: 'total',
      header: '应发提成合计',
      numeric: true,
      cell: (r) => {
        const tot = r.totalCommission + (includeUnsettled ? r.unsettled.totalCommission : 0);
        return (
          <div>
            <Money cents={tot} className="font-bold text-pine" />
            {r.unsettled.orderCount > 0 && !includeUnsettled ? (
              <div className="num text-[12px] text-lake">待结 +{formatYuan(r.unsettled.totalCommission)}</div>
            ) : r.nextTierGap ? (
              <div className="text-[12px] text-ink-3">
                差 {r.nextTierGap.remaining} 单升 {r.nextTierGap.nextLabel}
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      key: 'actions',
      header: '操作',
      align: 'center',
      cell: (r) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            setDetailStaff(r);
          }}
          className="text-pine"
          data-testid={`kangmei-staff-detail-${r.sellerNo}`}
        >
          明细 <ChevronRight className="size-3.5" />
        </Button>
      ),
    },
  ];

  const itemColumns: DataColumn<KangmeiItemSummaryRow>[] = [
    { key: 'cat', header: '项目分类', cell: (r) => <Badge tone="neutral">{r.category}</Badge> },
    { key: 'name', header: '项目名称', cell: (r) => <span className="font-semibold text-ink">{r.itemName}</span> },
    { key: 'cnt', header: '有效出单数', numeric: true, cell: (r) => <span className="num font-bold">{r.orderCount} 单</span> },
    { key: 'amt', header: '出单总额', numeric: true, cell: (r) => <Money cents={r.amount} /> },
    { key: 'comm', header: '提成支出总额', numeric: true, cell: (r) => <Money cents={r.totalCommission} className="font-bold text-pine" /> },
    { key: 'rate', header: '综合提成率', numeric: true, cell: (r) => <span className="num">{formatRateBp(r.avgRateBp)}</span> },
    {
      key: 'unsettled',
      header: '在店待结预计',
      numeric: true,
      cell: (r) =>
        r.unsettledCount > 0 ? (
          <span className="num text-lake">
            {r.unsettledCount} 单 · {formatYuan(r.unsettledCommission)}
          </span>
        ) : (
          <span className="text-ink-3">—</span>
        ),
    },
  ];

  const currentRuleVer = rulesMeta.data?.current;
  const activeRules = data?.activeRules ?? currentRuleVer?.rules;

  return (
    <div className="space-y-4" data-testid="kangmei-sales-board">
      {/* 顶部功能操作栏（与预览图 ① 对齐：规则配置 / 导出明细 / 导出汇总） */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <p className="text-[13px] text-ink-3">仅统计康美部开单员 · 按项目数计（不按钟）· 独立岗位权限强控（部门负责人及以上可见）</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<Settings2 className="size-4 text-pine" />}
            onClick={() => setSubView('rules')}
            className="border-pine-soft bg-pine-tint text-pine hover:bg-pine-soft"
            data-testid="kangmei-open-rules"
          >
            提成规则配置{currentRuleVer?.id ? `（v${currentRuleVer.id} 生效中）` : '（默认规则）'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            icon={<Download className="size-4" />}
            disabled={badRange || !data}
            onClick={() => setExportState({ open: true, kind: 'lines' })}
            data-testid="kangmei-export-lines"
          >
            导出明细
          </Button>
          <Button
            variant="primary"
            size="sm"
            icon={<Download className="size-4" />}
            disabled={badRange || !data}
            onClick={() => setExportState({ open: true, kind: 'summary' })}
            data-testid="kangmei-export-summary"
          >
            {pickedList.length > 0 ? `导出已勾选 ${pickedList.length} 人汇总` : '导出全部汇总'}
          </Button>
        </div>
      </div>

      {/* 筛选工具栏与生效规则速览 */}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented
              ariaLabel="统计时段"
              value={range}
              onChange={(v: RangeKey) => {
                if (v === 'custom' && range !== 'custom') setCustom({ from, to });
                setRange(v);
              }}
              options={[...PERFORMANCE_PRESETS.map((x) => ({ value: x.key as RangeKey, label: x.label })), { value: 'custom' as RangeKey, label: '自定义' }]}
            />
            <Segmented ariaLabel="统计口径" value={scope} onChange={setScope} options={KANGMEI_SALES_SCOPES.map((x) => ({ value: x.key, label: x.label }))} />
            <Segmented
              ariaLabel="查看视角"
              value={viewMode}
              onChange={setViewMode}
              options={[
                { value: 'staff', label: '按员工汇总' },
                { value: 'item', label: '按项目维度' },
              ]}
            />
          </div>
          <div className="flex items-center gap-2">
            {(rulesMeta.data?.history.length ?? 0) > 0 && (
              <Select
                value={simVersionId === undefined ? '' : String(simVersionId)}
                onChange={(e) => setSimVersionId(e.target.value ? Number(e.target.value) : undefined)}
                className="h-9 w-44 border-yuzu/60 bg-yuzu-tint text-[12.5px] font-semibold text-yuzu-deep"
                aria-label="切换规则版本试算"
              >
                <option value="">生效规则（正式口径）</option>
                {rulesMeta.data!.history.map((v) => (
                  <option key={v.id} value={String(v.id)}>
                    试算：v{v.id} · {KANGMEI_RULE_MODE_LABELS[v.rules.mode]}
                  </option>
                ))}
              </Select>
            )}
            <Button variant="secondary" size="sm" icon={<RefreshCw className={cn('size-4', q.isFetching && 'animate-spin')} />} disabled={badRange || q.isFetching} onClick={() => void q.refetch()}>
              刷新
            </Button>
          </div>
        </div>

        {range === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
            <Input type="date" value={custom.from} max={today} onChange={(e) => setCustom({ ...custom, from: e.target.value })} className="h-9 w-40" aria-label="开始日期" />
            <span>至</span>
            <Input type="date" value={custom.to} max={today} onChange={(e) => setCustom({ ...custom, to: e.target.value })} className="h-9 w-40" aria-label="结束日期" />
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Select value={category} onChange={(e) => setCategory(e.target.value)} className="h-9 w-36" aria-label="按项目分类筛选">
            <option value="">全部分类</option>
            {(rulesMeta.data?.categories ?? []).map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
          <Select value={itemId} onChange={(e) => setItemId(e.target.value)} className="h-9 w-44" aria-label="按指定项目筛选">
            <option value="">全部康美项目</option>
            {(rulesMeta.data?.items ?? []).map((it) => (
              <option key={it.id} value={String(it.id)}>
                {it.name}
              </option>
            ))}
          </Select>
          <Select value={priceBucket} onChange={(e) => setPriceBucket(e.target.value as PriceBucket)} className="h-9 w-36" aria-label="按项目单价区间筛选">
            <option value="all">单价不限</option>
            <option value="lt500">¥500 以下</option>
            <option value="500_999">¥500 – ¥999</option>
            <option value="1000_1999">¥1,000 – ¥1,999</option>
            <option value="ge2000">¥2,000 及以上</option>
          </Select>
          <Select value={source} onChange={(e) => setSource(e.target.value as KangmeiLineSource | '')} className="h-9 w-36" aria-label="按单据来源筛选">
            <option value="">全部单据来源</option>
            {KANGMEI_LINE_SOURCES.map((s) => (
              <option key={s} value={s}>
                {KANGMEI_LINE_SOURCE_LABELS[s]}
              </option>
            ))}
          </Select>
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="搜康美部员工姓名、工号或拼音首字母…" aria-label="搜索康美部员工" className="h-9 pl-9" maxLength={20} />
          </div>
          {(category || itemId || priceBucket !== 'all' || source || search || simVersionId !== undefined) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setCategory('');
                setItemId('');
                setPriceBucket('all');
                setSource('');
                setSearch('');
                setSimVersionId(undefined);
              }}
            >
              重置筛选
            </Button>
          )}
        </div>

        {activeRules && (
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[12.5px]',
              data?.simulated ? 'border-yuzu/60 bg-yuzu-tint text-yuzu-deep' : 'border-pine-soft bg-pine-tint text-pine',
            )}
          >
            <div className="flex items-center gap-1.5">
              {data?.simulated && <Sparkles className="size-4 shrink-0" />}
              <span>
                <b>
                  {data?.simulated ? '方案试算预览（非正式发薪口径）' : `当前生效规则${data?.ruleVersionId ? ` v${data.ruleVersionId}` : '（默认）'}`} · {KANGMEI_RULE_MODE_LABELS[activeRules.mode]}：
                </b>
                指定项目 {activeRules.itemRules.length} 项 / 分类 {activeRules.categoryRules.length} 类 · 价格档 {activeRules.priceTiers.length} 阶 · 出单量阶梯{' '}
                {activeRules.volumeCalc === 'progressive' ? '分段算' : '达标全提'}
              </span>
            </div>
            <span className="font-semibold">基数：{activeRules.baseKind === 'list' ? '挂账原价' : '折后实收'} · 按项目数计（不按钟）</span>
          </div>
        )}
        {badRange && <p className="text-[12.5px] font-semibold text-clay">起止日期不对（开始不能晚于结束，结束不能晚于今天）</p>}
      </Card>

      {badRange ? null : q.isPending ? (
        <Skeleton className="h-80" />
      ) : q.isError || !data || !displayTotals ? (
        <LoadFailed title="康美出单统计没取回来" onRetry={() => void q.refetch()} retrying={q.isFetching} />
      ) : (
        <>
          {/* 4 张 KPI 卡片 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="kangmei-kpi-grid">
            <Card className="border-l-4 border-l-pine p-4">
              <div className="flex items-center justify-between text-[12.5px] font-semibold text-ink-3">
                <span>有效出单项目数</span>
                <Badge tone="pine">{includeUnsettled ? '含在店待结' : '本月正式'}</Badge>
              </div>
              <div className="num mt-1.5 text-[24px] font-bold text-ink">
                {displayTotals.orderCount} <span className="text-[13px] font-medium text-ink-3">单（按项目计）</span>
              </div>
              <p className="mt-1 text-[12px] text-ink-3">
                反结账冲回 -{displayTotals.voidCount} 单 · 在店待结 {displayTotals.unsettledOrderCount} 单
              </p>
            </Card>

            <Card className="border-l-4 border-l-lake p-4">
              <div className="flex items-center justify-between text-[12.5px] font-semibold text-ink-3">
                <span>出单项目总额</span>
                <Badge tone="lake">{activeRules?.baseKind === 'net' ? '实收口径' : '原价口径'}</Badge>
              </div>
              <div className="mt-1.5 text-[24px] font-bold text-ink">
                <Money cents={displayTotals.amount} size="key" />
              </div>
              <p className="num mt-1 text-[12px] text-ink-3">
                均单价 {formatYuan(displayTotals.avgUnit)} · 高价项(≥¥1,000) 占比 {formatRateBp(displayTotals.highPriceBp)}
              </p>
            </Card>

            <Card className="border-l-4 border-l-yuzu p-4">
              <div className="flex items-center justify-between text-[12.5px] font-semibold text-ink-3">
                <span>应发提成合计</span>
                <Badge tone="yuzu">{data.simulated ? '试算' : data.ruleVersionId ? `v${data.ruleVersionId} 规则` : '默认规则'}</Badge>
              </div>
              <div className="mt-1.5 text-[24px] font-bold text-pine">
                <Money cents={displayTotals.totalCommission} size="key" />
              </div>
              <p className="num mt-1 text-[12px] text-ink-3">
                基础 {formatYuan(displayTotals.baseCommission)} · 阶梯加成 <b className="text-yuzu-deep">+{formatYuan(displayTotals.bonusCommission)}</b>
              </p>
            </Card>

            <Card className="border-l-4 border-l-ember p-4">
              <div className="flex items-center justify-between text-[12.5px] font-semibold text-ink-3">
                <span>综合提成率 · 阶梯达标</span>
                <Badge tone="ember">仅康美部</Badge>
              </div>
              <div className="num mt-1.5 text-[24px] font-bold text-ink">{formatRateBp(displayTotals.avgRateBp)}</div>
              <p className="mt-1 text-[12px] text-ink-3">
                在职 {displayTotals.activeStaffCount} 人 · <b className="text-pine">{displayTotals.tieredStaffCount} 人</b>达标 · 最高 {formatRateBp(displayTotals.maxEffectiveRateBp)}
              </p>
            </Card>
          </div>

          {/* 主表格 + 右侧分类占比与规则速览 */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_300px]">
            <Card className="p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <SectionTitle>{viewMode === 'staff' ? `康美部员工出单绩效明细表（${staffRows.length} 人）` : `康美项目维度出单统计（${itemRows.length} 项）`}</SectionTitle>
                {viewMode === 'staff' && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[12px] text-ink-3">排序：</span>
                    <Segmented
                      size="sm"
                      ariaLabel="排序方式"
                      value={sortBy}
                      onChange={setSortBy}
                      options={[
                        { value: 'commission', label: '按提成' },
                        { value: 'orders', label: '按出单数' },
                        { value: 'amount', label: '按总额' },
                      ]}
                    />
                  </div>
                )}
              </div>

              {viewMode === 'staff' ? (
                staffRows.length === 0 ? (
                  <EmptyState art="search" title="暂无符合条件的康美部员工" description="请核对康美部员工岗位或调整筛选条件。" />
                ) : (
                  <DataTable
                    columns={staffColumns}
                    rows={staffRows}
                    rowKey={(r) => r.sellerKey}
                    onRowClick={(r) => setDetailStaff(r)}
                    rowLabel={(r) => `查看 ${r.name} 的出单明细`}
                    rowClassName={(r) => (picked.has(r.sellerKey) ? 'bg-pine-soft/35' : undefined)}
                    tableClassName="min-w-[880px]"
                    testId="kangmei-staff-table"
                    footer={
                      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[13px] font-bold">
                        <span>康美部合计（{staffRows.length} 人）</span>
                        <div className="flex flex-wrap items-center gap-5">
                          <span className="num">有效出单 {displayTotals.orderCount} 单</span>
                          <span>
                            出单总额 <Money cents={displayTotals.amount} />
                          </span>
                          <span className="text-pine">
                            应发提成 <Money cents={displayTotals.totalCommission} />
                          </span>
                        </div>
                      </div>
                    }
                  />
                )
              ) : (
                <DataTable
                  columns={itemColumns}
                  rows={itemRows}
                  rowKey={(r, idx) => `${r.itemId ?? r.itemName}-${idx}`}
                  empty="该时段暂无康美项目出单记录"
                  tableClassName="min-w-[680px]"
                  testId="kangmei-item-table"
                />
              )}
            </Card>

            {/* 右侧结构卡片 */}
            <div className="space-y-4">
              <Card className="p-4">
                <SectionTitle aside={<span className="text-[12px] text-ink-3">按出单额</span>}>项目分类出单占比</SectionTitle>
                {data.categories.length === 0 ? (
                  <p className="mt-3 text-[12.5px] text-ink-3">当前时段暂无已结账出单。</p>
                ) : (
                  <div className="mt-3 space-y-3">
                    {data.categories.slice(0, 6).map((c, idx) => (
                      <div key={c.category}>
                        <div className="mb-1 flex items-center justify-between text-[12.5px]">
                          <span className="truncate font-semibold text-ink">{c.category}</span>
                          <span className="num shrink-0 text-ink-2">
                            <b>{formatRateBp(c.shareBp)}</b> · {formatYuan(c.amount)}
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-paper-2">
                          <div className={cn('h-full rounded-full', BAR_COLORS[idx % BAR_COLORS.length])} style={{ width: `${Math.max(4, Math.min(100, Math.round(c.shareBp / 100)))}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-4">
                <SectionTitle aside={<Badge tone="pine">四场景兼容</Badge>}>已命中规则结构</SectionTitle>
                <div className="mt-3 space-y-2 text-[12.5px]">
                  <div className="flex items-center justify-between rounded-lg border border-line bg-paper px-3 py-2">
                    <div>
                      <div className="font-bold text-ink">指定项目 / 分类</div>
                      <div className="text-[12px] text-ink-3">{displayTotals.designatedCount} 单命中</div>
                    </div>
                    <Money cents={displayTotals.designatedAmount} className="font-bold text-pine" />
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-line bg-paper px-3 py-2">
                    <div>
                      <div className="font-bold text-ink">项目价格区间 / 默认</div>
                      <div className="text-[12px] text-ink-3">{displayTotals.priceTierCount} 单命中</div>
                    </div>
                    <Money cents={displayTotals.priceTierAmount} className="font-bold text-lake" />
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-line bg-paper px-3 py-2">
                    <div>
                      <div className="font-bold text-ink">出单量阶梯加成</div>
                      <div className="text-[12px] text-ink-3">{displayTotals.tieredStaffCount} 位员工达标</div>
                    </div>
                    <span className="num font-bold text-yuzu-deep">+{formatYuan(displayTotals.bonusCommission)}</span>
                  </div>
                </div>
                <div className="mt-3 rounded-lg border border-yuzu/50 bg-yuzu-tint p-2.5 text-[12px] leading-relaxed text-yuzu-deep">
                  <b>权限与边界：</b>本板块仅授权岗位（部门负责人及以上）可见，与技师「提成人 / 扩钟人」完全独立核算，导出自动记审计。
                </div>
              </Card>
            </div>
          </div>
        </>
      )}

      <KangmeiStaffDetailSheet staff={detailStaff} filters={filters} onClose={() => setDetailStaff(null)} />
      <KangmeiExportDialog
        open={exportState.open}
        defaultKind={exportState.kind}
        filters={filters}
        pickedKeys={pickedList}
        totalStaffCount={staffRows.length}
        onClose={() => setExportState((s) => ({ ...s, open: false }))}
      />
    </div>
  );
}
