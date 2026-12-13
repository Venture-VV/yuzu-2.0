// 菜品理顺第 2 批（店主 2026-12-13 需求 ③、LS11，docs/DISH_UNIFY.md 第 4 节）：电子菜单的菜都从菜品管理里来。
//   · 「待上平板（N）」：在售、还没排上任何一页的菜（没有卡的、卡只有这一个规格却哪一页都没排的），
//     一键「按分类排进去」（只排它们，排好的页不动，再点一次什么都不加）。
//   · placementsOf：每张卡排在哪几页，版面的选菜下拉里写「已在 中式午餐 第 2 页」。

import { useState } from 'react';
import { Wand2 } from 'lucide-react';
import type { EmenuAdmin, EmenuItemOption } from '@shared/emenu';
import { formatYuan } from '@shared/money';
import { api, errorMessage } from '../../lib/api';
import { Dialog } from '../../components/Overlay';
import { useToast } from '../../components/Toast';
import { Button, Notice } from '../../components/ui';

/** 每张卡排在哪几页：「中式午餐 第 2 页」 */
export function placementsOf(data: EmenuAdmin): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const c of data.categories)
    c.pages.forEach((p, i) => {
      for (const id of p.dishIds) if (id !== null) out.set(id, [...(out.get(id) ?? []), `${c.name} 第 ${i + 1} 页`]);
    });
  return out;
}

/** 待上平板：在售的菜里，还没有卡的，或卡（只有这一个规格）哪一页都没排的 */
export function pendingItems(data: EmenuAdmin): EmenuItemOption[] {
  const placed = placementsOf(data);
  const card = new Map(data.dishes.map((d) => [d.id, d]));
  return data.items.filter((i) => {
    if (i.dishId === null) return true;
    const d = card.get(i.dishId);
    return !!d && d.specs.length === 1 && !placed.has(d.id);
  });
}

/** 「待上平板（N）」：还没排上任何一页的在售的菜，一键按分类排进去 */
export function PendingDishesDialog({ open, data, onClose, apply }: { open: boolean; data: EmenuAdmin; onClose: () => void; apply: (next: EmenuAdmin) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = pendingItems(data);
  const close = () => {
    setError(null);
    onClose();
  };
  const layOut = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await api.post<EmenuAdmin & { draft: { dishes: number; categories: number; pages: number } }>('/api/admin/emenu/draft');
      apply(next);
      toast(
        next.draft.dishes
          ? { tone: 'success', title: `排进去 ${next.draft.dishes} 道菜`, body: `新建 ${next.draft.categories} 个分类、${next.draft.pages} 页「文字陈列」；要图的页在版面里换。平板上 15 秒内跟上。` }
          : { tone: 'info', title: '在售的菜都已经上平板了' },
      );
      close();
    } catch (e) {
      // 排进去是整批的：没收到结果时再点一次只补还没排上的，不会排两遍
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={`待上平板（${list.length}）`}
      description="在售、还没排进任何一页的菜。按分类排进去：照价目表的分类归到同名的分类（没有就建），十道一页「文字陈列」接在后面，排好的页不动。"
      width="max-w-xl"
      footer={
        <>
          <Button variant="ghost" className="min-h-11" onClick={close}>
            关闭
          </Button>
          <Button
            variant="primary"
            className="min-h-11"
            icon={<Wand2 className="size-4" />}
            loading={busy}
            disabled={list.length === 0}
            onClick={() => void layOut()}
            data-testid="emenu-admin-pending-go"
          >
            按分类排进去
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="emenu-admin-pending">
        {list.length === 0 ? (
          <p className="py-4 text-center text-[13px] text-ink-3">在售的菜都已经上平板了。</p>
        ) : (
          <ul className="max-h-[50dvh] divide-y divide-line/70 overflow-y-auto overscroll-contain text-[13px]">
            {list.map((i) => (
              <li key={i.id} className="flex items-center gap-3 py-2" data-testid={`emenu-admin-pending-${i.id}`}>
                <span className="min-w-0 flex-1 truncate font-semibold">{i.name}</span>
                <span className="shrink-0 text-ink-3">{i.category}</span>
                <span className="num w-[72px] shrink-0 text-right">{formatYuan(i.price)}</span>
              </li>
            ))}
          </ul>
        )}
        {error && <Notice tone="error" title={error} data-testid="emenu-admin-pending-error" />}
      </div>
    </Dialog>
  );
}
