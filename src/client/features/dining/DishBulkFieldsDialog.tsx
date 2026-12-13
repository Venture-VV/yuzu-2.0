// 菜品理顺第 3c 批（店主 2026-12-13 LS1，docs/DISH_UNIFY.md 第 5 节）：菜品管理里勾选几道菜，一次改档口、售卖餐段、能点的分区。
// 别处改档口、改餐段的入口第 3b 批已经收走（「菜品管理只在餐饮里的菜品管理模块这一个地方」），成批改的活搬到这里。
// 勾哪一样改哪一样，没勾的不动；售卖餐段批量只按餐段设（勾全天或几个餐段），改回自定钟点到单道菜里改。
// 带每一道在页面上看到的版本：有一道被别人先改过，整批被拒绝。带操作编号；没收到结果的进「结果待确认」（dishPendingStore.ts），
// 弹窗上方列着那一笔，处理好之前这几道菜不能再批量改。

import { useMemo, useState } from 'react';
import { DINING_OUTLET_LABELS } from '@shared/dining';
import { MEAL_PERIOD_KEYS } from '@shared/dining-meals';
import { formatMinute } from '@shared/dining-v8139';
import type { DishesBoard, DishRow } from '@shared/dishes';
import { SALE_PERIOD_LABELS, type SalePeriod } from '@shared/menu-rules';
import { ApiError, errorMessage, UncertainError } from '../../lib/api';
import { useSession } from '../../lib/session';
import { useResetOnOpen } from '../../lib/useResetOnOpen';
import { cn, uuid } from '../../lib/utils';
import { Dialog } from '../../components/Overlay';
import { Button, Notice, Select } from '../../components/ui';
import { DishPendingNotice } from './DishPendingNotice';
import { togglePeriod } from './DishTimeFields';
import { sendDishOp, useDishPending } from './dishPendingStore';

type Part = 'station' | 'periods' | 'zones';

const chip = (on: boolean) =>
  cn(
    'tap relative flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-[14px] font-semibold',
    on ? 'border-pine bg-pine-tint text-pine' : 'border-line bg-card text-ink-2 hover:border-line-strong',
  );

export function DishBulkFieldsDialog({
  open,
  dishes,
  board,
  onClose,
  onSaved,
  onRejected,
}: {
  open: boolean;
  /** 勾上的几道（都是这位员工能维护的、没删除的） */
  dishes: readonly DishRow[];
  board: DishesBoard;
  onClose: () => void;
  onSaved: (changed: number) => void;
  onRejected: () => void;
}) {
  const session = useSession();
  const pending = useDishPending();
  const [parts, setParts] = useState<Set<Part>>(() => new Set());
  const [stationId, setStationId] = useState<number | null>(null);
  const [periods, setPeriods] = useState<SalePeriod[]>(['all']);
  const [zones, setZones] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useResetOnOpen(open, () => {
    setParts(new Set());
    setStationId(null);
    setPeriods(['all']);
    setZones([]);
    setError(null);
  });
  const stations = board.stations.filter((s) => s.active);
  const allZones = board.zones ?? [];
  const ids = useMemo(() => new Set(dishes.map((d) => d.id)), [dishes]);
  /** 这几道里有上一笔批量改的结果待确认：处理好之前不能再批量改 */
  const waiting = pending.find((op) => op.type === 'bulk_fields' && (op.itemIds ?? []).some((id) => ids.has(id)));
  const flip = (p: Part, on: boolean) => {
    setParts((cur) => {
      const next = new Set(cur);
      if (on) next.add(p);
      else next.delete(p);
      return next;
    });
    setError(null);
  };
  const timeOf = (k: SalePeriod) => {
    const m = board.mealPeriods?.find((x) => x.key === k);
    return m ? `${formatMinute(m.start)}–${formatMinute(m.end)}` : '';
  };
  const problem =
    parts.size === 0
      ? '勾上要改的一样：档口、售卖餐段或能点的分区'
      : parts.has('station') && stationId === null
        ? '请选出品档口'
        : parts.has('periods') && periods.length === 0
          ? '售卖餐段至少勾一项：全天，或卖的餐段'
          : null;

  const save = async () => {
    if (problem || waiting || dishes.length === 0) return;
    const key = uuid();
    const said: string[] = [];
    const st = stations.find((s) => s.id === stationId);
    if (parts.has('station') && st) said.push(`档口 ${st.name}`);
    if (parts.has('periods')) said.push(`售卖 ${periods.map((p) => SALE_PERIOD_LABELS[p]).join('、')}`);
    if (parts.has('zones'))
      said.push(
        zones.length
          ? `只在${allZones
              .filter((z) => zones.includes(z.id))
              .map((z) => z.name)
              .join('、')}能点`
          : '所有分区都能点',
      );
    setBusy(true);
    setError(null);
    try {
      const r = await sendDishOp<{ changed: number }>({
        key,
        type: 'bulk_fields',
        itemId: null,
        itemIds: dishes.map((d) => d.id),
        method: 'post',
        url: '/api/dining/dishes/fields-bulk',
        body: {
          clientKey: key,
          ids: dishes.map((d) => d.id),
          revs: dishes.map((d) => d.rev),
          ...(parts.has('station') && stationId !== null ? { stationId } : {}),
          ...(parts.has('periods') ? { salePeriods: periods } : {}),
          ...(parts.has('zones') ? { zoneIds: zones } : {}),
        },
        summary: `批量改 ${dishes.length} 道（${said.join('；')}）：${dishes.map((d) => d.name).join('、')}`.slice(0, 120),
        staffName: session.staff.displayName,
      });
      onSaved(r.changed);
    } catch (e) {
      // 没收到结果：记录留在本机，弹窗上方出现「结果待确认」那一条
      if (!(e instanceof UncertainError)) setError(errorMessage(e));
      if (e instanceof ApiError) onRejected();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`批量改 ${dishes.length} 道菜`}
      description="勾上要改的那一样，没勾的不动。几道菜改成一样的；本来就是这样的那道不动。"
      width="max-w-2xl"
      footer={
        <>
          <Button variant="ghost" className="min-h-11" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            className="min-h-11 min-w-[112px]"
            loading={busy}
            disabled={!!problem || !!waiting || dishes.length === 0}
            onClick={() => void save()}
            data-testid="dish-bulk-fields-save"
          >
            改这 {dishes.length} 道
          </Button>
        </>
      }
    >
      <div className="space-y-4" data-testid="dish-bulk-fields">
        {waiting && <DishPendingNotice op={waiting} onApplied={() => onSaved(0)} onAbandoned={onRejected} />}
        <p className="max-h-20 overflow-y-auto rounded-lg bg-paper-2 px-3 py-2 text-[13px] leading-relaxed text-ink-2" data-testid="dish-bulk-fields-names">
          {dishes.map((d) => `${d.name}（${DINING_OUTLET_LABELS[d.outlet]} · ${d.stationName}）`).join('、')}
        </p>

        <section className="space-y-2">
          <label className="inline-flex min-h-11 items-center gap-2 text-[14px] font-semibold text-ink">
            <input type="checkbox" className="size-4" checked={parts.has('station')} onChange={(e) => flip('station', e.target.checked)} data-testid="dish-bulk-part-station" />
            改出品档口
          </label>
          {parts.has('station') && (
            <div className="pl-6">
              <Select
                aria-label="出品档口"
                className="min-h-11 w-full sm:w-72"
                value={stationId ?? ''}
                onChange={(e) => setStationId(e.target.value ? Number(e.target.value) : null)}
                data-testid="dish-bulk-station"
              >
                <option value="">请选择</option>
                {stations.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
              <p className="mt-1 text-[12px] text-ink-3">下单后到这个档口的厨房屏。档口时段（某几段时间到别的档口出）不变，在单道菜里改。</p>
            </div>
          )}
        </section>

        <section className="space-y-2">
          <label className="inline-flex min-h-11 items-center gap-2 text-[14px] font-semibold text-ink">
            <input type="checkbox" className="size-4" checked={parts.has('periods')} onChange={(e) => flip('periods', e.target.checked)} data-testid="dish-bulk-part-periods" />
            改售卖餐段
          </label>
          {parts.has('periods') && (
            <div className="pl-6">
              <div className="flex flex-wrap gap-2" data-testid="dish-bulk-periods">
                {(['all', ...MEAL_PERIOD_KEYS] as SalePeriod[]).map((k) => {
                  const on = periods.includes(k);
                  return (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setPeriods((cur) => togglePeriod(cur, k))}
                      className={cn(chip(on), 'flex-col items-start justify-center gap-0 py-1')}
                      data-testid={`dish-bulk-period-${k}`}
                    >
                      <span>{SALE_PERIOD_LABELS[k]}</span>
                      {k !== 'all' && timeOf(k) && <span className="num text-[12px] font-normal text-ink-3">{timeOf(k)}</span>}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[12px] text-ink-3">改成按餐段卖：时间跟着「餐饮设置」里的餐段走。原来按自定钟点卖的也改成按餐段。</p>
            </div>
          )}
        </section>

        <section className="space-y-2">
          <label className="inline-flex min-h-11 items-center gap-2 text-[14px] font-semibold text-ink">
            <input
              type="checkbox"
              className="size-4"
              checked={parts.has('zones')}
              disabled={allZones.length === 0}
              onChange={(e) => flip('zones', e.target.checked)}
              data-testid="dish-bulk-part-zones"
            />
            改能点的分区
            {allZones.length === 0 && <span className="text-[12.5px] font-normal text-ink-3">（还没有分区，在「餐饮设置 → 分区」里加）</span>}
          </label>
          {parts.has('zones') && (
            <div className="pl-6">
              <div className="flex flex-wrap gap-2" data-testid="dish-bulk-zones">
                {allZones.map((z) => {
                  const on = zones.includes(z.id);
                  return (
                    <button
                      key={z.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setZones((cur) => (on ? cur.filter((x) => x !== z.id) : [...cur, z.id]))}
                      className={chip(on)}
                      data-testid={`dish-bulk-zone-${z.name}`}
                    >
                      {z.name}
                      {!z.active && <span className="text-[12px] font-normal text-ink-3">已停用</span>}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[12px] text-ink-3" data-testid="dish-bulk-zones-summary">
                {zones.length
                  ? `只在${allZones
                      .filter((z) => zones.includes(z.id))
                      .map((z) => `「${z.name}」`)
                      .join('')}能点`
                  : '一个都不选：所有分区都能点（去掉限制）'}
              </p>
            </div>
          )}
        </section>

        {problem && parts.size > 0 && <p className="text-[12.5px] text-clay">{problem}</p>}
        {error && (
          <Notice tone="error" title="没改成" data-testid="dish-bulk-fields-error">
            {error}
          </Notice>
        )}
      </div>
    </Dialog>
  );
}
