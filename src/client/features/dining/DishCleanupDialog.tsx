// 菜品理顺第 1 批「列表干净」（店主 2026-12-13，docs/DISH_UNIFY.md 第 3 节，docs/PENDING_DECISIONS.md LS6、LS12、LS13）：
//   · 已删除的菜：菜品表上不再列删掉的菜，也没有「显示已删除」的勾；最底下「已删除的菜（N）」点开是这个窗口，在这里恢复（恢复后是下架的）。
//   · 要清理的菜：能管价目的人（店主、店总）在菜品管理顶上打开清理单——下架了的旧菜、价目表里停用了的零点菜品条目，
//     每一行写最近卖出的日子与 30 天内卖了几份，勾上成批删除（对接了价目表的连价目表那一项一起删）。
//     没收到结果的照菜品维护的老办法进「结果待确认」（类型 cleanup），有结论之前这几道菜不能再上下架、删除、恢复。

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RotateCcw, Trash2 } from 'lucide-react';
import { DINING_OUTLET_LABELS } from '@shared/dining';
import type { DishCleanupList, DishCleanupResult, DishCleanupRow, DishRow } from '@shared/dishes';
import { api, errorMessage, UncertainError } from '../../lib/api';
import { useSession } from '../../lib/session';
import { uuid } from '../../lib/utils';
import { Dialog } from '../../components/Overlay';
import { useToast } from '../../components/Toast';
import { Button, Notice, Skeleton } from '../../components/ui';
import { dishesKey } from './dishQueries';
import { sendDishOp } from './dishPendingStore';

/** 清理单（只有能管价目的人取得到；跟着菜品表一起刷新） */
export const useDishCleanup = (enabled: boolean) => useQuery({ queryKey: [...dishesKey, 'cleanup'] as const, queryFn: () => api.get<DishCleanupList>('/api/dining/dishes/cleanup'), enabled });

const rowKey = (r: Pick<DishCleanupRow, 'kind' | 'id'>) => `${r.kind}:${r.id}`;

function soldText(r: DishCleanupRow, quietDays: number): string {
  if (!r.lastSold) return '没卖过';
  return r.sold30 > 0 ? `近 ${quietDays} 天卖了 ${r.sold30} 份（最近 ${r.lastSold}）` : `${quietDays} 天没卖过（最近 ${r.lastSold}）`;
}

/** 已删除的菜：只在这个窗口里列，能恢复（恢复后还是下架的） */
export function DeletedDishesDialog({
  open,
  rows,
  onClose,
  canRestore,
  busyId,
  onRestore,
}: {
  open: boolean;
  rows: readonly DishRow[];
  onClose: () => void;
  canRestore: (d: DishRow) => boolean;
  busyId: number | null;
  onRestore: (d: DishRow) => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={`已删除的菜（${rows.length}）`}
      description="删掉的菜不在菜品表、点单页、电子菜单和各处列表里列；以前的账单、报表照旧。删错了在这里恢复，恢复后是下架的，要卖再上架。"
      footer={
        <Button variant="ghost" className="min-h-11" onClick={onClose}>
          关闭
        </Button>
      }
    >
      {rows.length === 0 ? (
        <p className="py-6 text-center text-[14px] text-ink-3">没有删掉的菜。</p>
      ) : (
        <ul className="max-h-[55vh] divide-y divide-line/70 overflow-y-auto rounded-lg border border-line" data-testid="dishes-deleted-list">
          {rows.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-3 py-2" data-testid={`dishes-deleted-${d.id}`}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] font-semibold text-ink">{d.name}</p>
                <p className="truncate text-[12.5px] text-ink-3">{[DINING_OUTLET_LABELS[d.outlet], d.group, d.category].filter(Boolean).join(' · ')}</p>
              </div>
              <Button
                size="sm"
                className="min-h-11"
                icon={<RotateCcw className="size-4" />}
                disabled={!canRestore(d) || busyId !== null}
                loading={busyId === d.id}
                onClick={() => onRestore(d)}
                data-testid={`dishes-deleted-restore-${d.id}`}
              >
                恢复
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/** 要清理的菜：勾上成批删除（店主、店总） */
export function DishCleanupDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const list = useDishCleanup(open);
  const session = useSession();
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => list.data?.rows ?? [], [list.data]);
  const quietDays = list.data?.quietDays ?? 30;
  const chosen = rows.filter((r) => picked.has(rowKey(r)));
  const quiet = rows.filter((r) => r.sold30 === 0);

  const close = () => {
    setPicked(new Set());
    setConfirming(false);
    onClose();
  };
  const toggle = (r: DishCleanupRow, on: boolean) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (on) next.add(rowKey(r));
      else next.delete(rowKey(r));
      return next;
    });

  const submit = async () => {
    const dishes = chosen.filter((r) => r.kind === 'dish').map((r) => ({ id: r.id, rev: r.rev ?? '' }));
    const entries = chosen.filter((r) => r.kind === 'entry').map((r) => ({ id: r.id, version: r.version ?? 0 }));
    const key = uuid();
    setBusy(true);
    try {
      const r = await sendDishOp<DishCleanupResult>({
        key,
        type: 'cleanup',
        itemId: null,
        itemIds: dishes.map((d) => d.id),
        method: 'post',
        url: '/api/dining/dishes/cleanup',
        body: { clientKey: key, dishes, entries },
        summary: `清理单删除 ${chosen.length} 项：${chosen.map((c) => c.name).join('、')}`.slice(0, 120),
        staffName: session.staff.displayName,
      });
      toast({
        tone: 'success',
        title: `已删除 ${r.dishes} 道菜${r.entries ? `、价目表 ${r.entries} 项` : ''}`,
        body: '各处列表不再列它们；以前的账单照旧。删错了的菜在菜品表最底下「已删除的菜」里恢复。',
      });
      close();
    } catch (e) {
      if (e instanceof UncertainError) close();
      toast(
        e instanceof UncertainError
          ? { tone: 'info', title: '清理单删除的结果待确认', body: '已记在本机：在菜品表上方查回、按原内容重新提交或确认作废；有结论之前这几道菜不能再上下架、删除、恢复。' }
          : { tone: 'error', title: '没删成', body: errorMessage(e) },
      );
      setConfirming(false);
    } finally {
      setBusy(false);
      onDone();
      void list.refetch();
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      width="max-w-2xl"
      title={confirming ? `删除这 ${chosen.length} 项？` : `要清理的菜（${rows.length}）`}
      description={
        confirming
          ? '删了以后菜品表、消费项目、价目表、商品库、电子菜单、点单页都不再列它们；对接了价目表的，价目表里那一项一起删。以前的账单、报表照旧显示当时的名称和价格。'
          : '下架了的旧菜、价目表里停用了的零点菜品。先看最近有没有卖过，勾上再删；还要卖的别勾，回菜品表上架就行。'
      }
      footer={
        confirming ? (
          <>
            <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => setConfirming(false)}>
              再看看
            </Button>
            <Button variant="danger" className="min-h-11" icon={<Trash2 className="size-4" />} loading={busy} onClick={() => void submit()} data-testid="dishes-cleanup-confirm">
              删除 {chosen.length} 项
            </Button>
          </>
        ) : (
          <>
            <Button variant="ghost" className="min-h-11" onClick={close}>
              关闭
            </Button>
            <Button variant="danger" className="min-h-11" icon={<Trash2 className="size-4" />} disabled={chosen.length === 0} onClick={() => setConfirming(true)} data-testid="dishes-cleanup-delete">
              删除选中的（{chosen.length}）
            </Button>
          </>
        )
      }
    >
      {list.isPending ? (
        <Skeleton className="h-40" />
      ) : list.isError ? (
        <Notice tone="error" title="清理单没有取回来">
          {errorMessage(list.error)}
        </Notice>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-[14px] text-ink-3">没有要清理的菜了。</p>
      ) : confirming ? (
        <ul className="max-h-[50vh] list-disc space-y-1 overflow-y-auto pl-5 text-[14px] text-ink-2" data-testid="dishes-cleanup-chosen">
          {chosen.map((r) => (
            <li key={rowKey(r)}>
              {r.name}
              <span className="text-ink-3">（{r.where}）</span>
              {r.sold30 > 0 && (
                <span className="font-semibold text-clay">
                  ，近 {quietDays} 天还卖了 {r.sold30} 份
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="min-h-11" disabled={quiet.length === 0} onClick={() => setPicked(new Set(quiet.map(rowKey)))} data-testid="dishes-cleanup-quiet">
              全选 {quietDays} 天没卖过的（{quiet.length}）
            </Button>
            <Button size="sm" variant="ghost" className="min-h-11" onClick={() => setPicked(picked.size === rows.length ? new Set() : new Set(rows.map(rowKey)))}>
              {picked.size === rows.length ? '全不选' : `全选（${rows.length}）`}
            </Button>
          </div>
          <ul className="max-h-[50vh] divide-y divide-line/70 overflow-y-auto rounded-lg border border-line" data-testid="dishes-cleanup-list">
            {rows.map((r) => (
              <li key={rowKey(r)}>
                <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3 py-2" data-testid={`dishes-cleanup-${r.kind}-${r.id}`}>
                  <input type="checkbox" className="mt-1 size-4 shrink-0" checked={picked.has(rowKey(r))} onChange={(e) => toggle(r, e.target.checked)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold text-ink">{r.name}</span>
                    <span className="block text-[12.5px] text-ink-3">
                      {r.where} · {r.why.join('、')}
                    </span>
                  </span>
                  <span className={r.sold30 > 0 ? 'shrink-0 text-[12.5px] font-semibold text-clay' : 'shrink-0 text-[12.5px] text-ink-3'}>{soldText(r, quietDays)}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
