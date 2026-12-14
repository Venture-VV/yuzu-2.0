// 菜品理顺第 4d 批（店主 2026-12-13 LS4，docs/DISH_UNIFY.md 第 6 节）：菜品管理顶上的「同名菜（N）」。
//   · 同一处、同名、同价的一组一张卡：留哪道、合掉哪几道、会一起挪过去的、合完要人去办的、不能合的原因；
//     店主或店总看过点「确认合并」才合（一组一次），不自动合；
//   · 同名不同价的单列，不合，建议改名区分（在菜品表里改名）。
// 没收到结果的照菜品维护的老办法进「结果待确认」（类型 merge），有结论之前这几道菜不能再上下架、删除、恢复。

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Merge } from 'lucide-react';
import { PRICE_TIER_LABELS, type TierPrice } from '@shared/catalog';
import type { DishMergeResult, DishTwinDish, DishTwinGroup, DishTwinList } from '@shared/dishes';
import { salePeriodsText } from '@shared/menu-rules';
import { formatYuan } from '@shared/money';
import { api, errorMessage, UncertainError } from '../../lib/api';
import { useSession } from '../../lib/session';
import { uuid } from '../../lib/utils';
import { Dialog } from '../../components/Overlay';
import { useToast } from '../../components/Toast';
import { Button, Notice, Skeleton } from '../../components/ui';
import { dishesKey } from './dishQueries';
import { sendDishOp, stateBlockerOf, useDishPending } from './dishPendingStore';

/** 同名菜清单（只有能管价目的人取得到；跟着菜品表一起刷新） */
export const useDishTwins = (enabled: boolean) => useQuery({ queryKey: [...dishesKey, 'twins'] as const, queryFn: () => api.get<DishTwinList>('/api/dining/dishes/twins'), enabled });

const priceText = (prices: readonly TierPrice[]) => (prices.length === 1 ? formatYuan(prices[0]!.price) : prices.map((p) => `${PRICE_TIER_LABELS[p.tier]} ${formatYuan(p.price)}`).join(' / '));
const dishLine = (d: DishTwinDish) => [`#${d.id}`, d.where, d.active ? '在卖' : '下架', d.salePeriods?.length ? salePeriodsText(d.salePeriods) : null].filter(Boolean).join(' · ');

function TwinCard({ g, busy, disabled, blockedBy, onMerge }: { g: DishTwinGroup; busy: boolean; disabled: boolean; blockedBy: string | null; onMerge: () => void }) {
  const blocked = g.blockers.length > 0;
  return (
    <li className="space-y-2 rounded-lg border border-line p-3" data-testid={`dishes-twins-group-${g.keep.id}`}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-ink">
            {g.name}
            <span className="ml-2 text-[13px] font-normal text-ink-3">{priceText(g.prices)}</span>
          </p>
          <p className="text-[12.5px] text-ink-2">留下：{dishLine(g.keep)}</p>
          {g.others.map((o) => (
            <p key={o.id} className="text-[12.5px] text-ink-3">
              合掉：{dishLine(o)}
            </p>
          ))}
        </div>
        <Button
          size="sm"
          className="min-h-11"
          icon={<Merge className="size-4" />}
          disabled={blocked || disabled || blockedBy !== null}
          loading={busy}
          onClick={onMerge}
          data-testid={`dishes-twins-merge-${g.keep.id}`}
        >
          确认合并
        </Button>
      </div>
      {blockedBy && <p className="text-[12.5px] font-semibold text-clay">这几道菜上有一笔「{blockedBy}」结果待确认，先在菜品表上方查回或作废。</p>}
      {blocked && (
        <Notice tone="warning" title="这一组先不能合">
          <ul className="list-disc space-y-0.5 pl-5">
            {g.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Notice>
      )}
      {g.moves.length > 0 && (
        <div className="text-[12.5px] text-ink-2">
          <p className="font-semibold">合并时一起挪到留下的那道：</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {g.moves.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      )}
      {g.todo.length > 0 && (
        <div className="text-[12.5px] text-ink-2">
          <p className="font-semibold">合完还要去办：</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {g.todo.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
    </li>
  );
}

/** 同名菜：同名同价的一组组确认合并；同名不同价的建议改名（店主、店总） */
export function DishTwinsDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const list = useDishTwins(open);
  const session = useSession();
  const toast = useToast();
  const pending = useDishPending();
  const [busyId, setBusyId] = useState<number | null>(null);
  const groups = list.data?.groups ?? [];
  const mismatches = list.data?.differentPrice ?? [];

  const merge = async (g: DishTwinGroup) => {
    const key = uuid();
    setBusyId(g.keep.id);
    try {
      const r = await sendDishOp<DishMergeResult>({
        key,
        type: 'merge',
        itemId: null,
        itemIds: g.ids,
        method: 'post',
        url: '/api/dining/dishes/twins/merge',
        body: { clientKey: key, ids: g.ids, revs: [g.keep.rev, ...g.others.map((o) => o.rev)] },
        summary: `合并同名菜「${g.name}」${g.ids.length} 道（留 #${g.keep.id}）`,
        staffName: session.staff.displayName,
      });
      toast({
        tone: 'success',
        title: `「${g.name}」合成了一道（#${r.keptId}）`,
        body: `合掉的 ${r.merged} 道按删除处理，各处列表不再列；以前的账单照旧。合错了在菜品表最底下「已删除的菜」里恢复。`,
      });
    } catch (e) {
      toast(
        e instanceof UncertainError
          ? { tone: 'info', title: '合并的结果待确认', body: '已记在本机：在菜品表上方查回、按原内容重新提交或确认作废；有结论之前这几道菜不能再上下架、删除、恢复。' }
          : { tone: 'error', title: '没合成', body: errorMessage(e) },
      );
    } finally {
      setBusyId(null);
      onDone();
      void list.refetch();
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      width="max-w-3xl"
      title={`同名菜（${groups.length + mismatches.length}）`}
      description="以前价目表分早、午、晚几节写，同一道菜建成了几道。同一处、同名、同价的合成一道：留编号最小的，售卖餐段合起来，挂在别的几道上的加料、套餐、券、次卡、成本卡、平板位置一起挪过去，别的几道按删除处理。看过一组点一组。"
      footer={
        <Button variant="ghost" className="min-h-11" onClick={onClose}>
          关闭
        </Button>
      }
    >
      {list.isPending ? (
        <Skeleton className="h-40" />
      ) : list.isError ? (
        <Notice tone="error" title="同名菜清单没有取回来">
          {errorMessage(list.error)}
        </Notice>
      ) : groups.length + mismatches.length === 0 ? (
        <p className="py-6 text-center text-[14px] text-ink-3">没有同名的菜了。</p>
      ) : (
        <div className="max-h-[60dvh] space-y-4 overflow-y-auto">
          {groups.length > 0 && (
            <ul className="space-y-2" data-testid="dishes-twins-groups">
              {groups.map((g) => {
                const blocker = g.ids.map((id) => stateBlockerOf(pending, id)).find(Boolean);
                return <TwinCard key={g.keep.id} g={g} busy={busyId === g.keep.id} disabled={busyId !== null} blockedBy={blocker ? blocker.summary : null} onMerge={() => void merge(g)} />;
              })}
            </ul>
          )}
          {mismatches.length > 0 && (
            <section className="space-y-2" data-testid="dishes-twins-mismatch">
              <h3 className="text-[14px] font-semibold text-ink">同名不同价（不合，建议改名区分）</h3>
              <p className="text-[12.5px] text-ink-3">价格不一样，可能是不同的分量或做法。在菜品表里给其中一道改个名（比如加「早餐」「大份」），这里就不再列。</p>
              <ul className="divide-y divide-line/70 rounded-lg border border-line">
                {mismatches.map((m) => (
                  <li key={m.dishes.map((d) => d.id).join('-')} className="px-3 py-2">
                    <p className="text-[14px] font-semibold text-ink">{m.name}</p>
                    {m.dishes.map((d) => (
                      <p key={d.id} className="text-[12.5px] text-ink-3">
                        #{d.id} · {d.where} · {priceText(d.prices)}
                      </p>
                    ))}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}
