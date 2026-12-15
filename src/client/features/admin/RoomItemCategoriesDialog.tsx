// 房型能做哪几类康美项目（店主 2026-12-15 需求 4，docs/CRM_ROOM_FLOW.md 第 54 节）：休息大厅只做大堂的局部项目，足浴房做大堂项目加足浴类，
// SPA 房做 SPA、面护加大堂项目……没设的房型不限（升级前一样）。存在房态中心规则里（按房型编号）；项目自己配了可用房型、房间的照项目的。
// 前台先选房间只列这间能做的项目，先选项目只列能做的房间；登记、加项目、换项目、派钟、补单、换房服务端都核对。

import { useState } from 'react';
import type { RoomCategoriesAdmin, RoomCategory } from '@shared/room-center';
import { MAX_ROOM_ITEM_CATEGORIES } from '@shared/room-center-rules';
import { suggestedItemCategories } from '@shared/room-waits';
import { api, errorMessage } from '../../lib/api';
import { cn } from '../../lib/utils';
import { Dialog } from '../../components/Overlay';
import { useToast } from '../../components/Toast';
import { Badge, Button, Notice } from '../../components/ui';

/** 能设能做的项目的房型：技师服务的房间、休息大厅 */
export const hostsItems = (c: Pick<RoomCategory, 'source'>) => c.source === 'service' || c.source === 'hall';

/** 房型这一行写的能做的项目：没设写「不限」 */
export function itemCategoriesText(d: Pick<RoomCategoriesAdmin, 'itemCategories'>, c: Pick<RoomCategory, 'id'>): string {
  const list = d.itemCategories[String(c.id)];
  if (!list) return '不限（没设）';
  return list.length ? list.join('、') : '一样都不做';
}

export function ItemCategoriesDialog({ admin, category, onClose, onSaved }: { admin: RoomCategoriesAdmin; category: RoomCategory; onClose: () => void; onSaved: (d: RoomCategoriesAdmin) => void }) {
  const toast = useToast();
  const saved = admin.itemCategories[String(category.id)] ?? null;
  const [limited, setLimited] = useState(saved !== null);
  const [picked, setPicked] = useState<string[]>(saved ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  // 存过、现在没有在用项目的分类也列出来（取消勾选用）
  const options = [...admin.itemCategoryOptions, ...picked.filter((c) => !admin.itemCategoryOptions.includes(c))];
  const toggle = (c: string) => setPicked((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : options.filter((x) => x === c || cur.includes(x))));
  const suggest = () => {
    const s = suggestedItemCategories(category, admin.itemCategoryOptions);
    if (s === null) return setHint(`认不出「${category.name}」该做哪几类（或店里还没有对得上的项目分类），请自己勾`);
    setHint(`照店主说的填好了：${s.join('、')}。核对一下再保存`);
    setLimited(true);
    setPicked(s);
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await api.put<RoomCategoriesAdmin>(`/api/admin/room-categories/${category.id}/item-categories`, { categories: limited ? picked : null });
      onSaved(next);
      toast({ tone: 'success', title: limited ? `「${category.name}」能做的项目已保存` : `「${category.name}」改回不限` });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={busy ? () => {} : onClose}
      width="max-w-2xl"
      title={`能做的项目 · ${category.name}`}
      description="前台先选了这个房型的房间，只列能做的项目；先选项目，只列能做的房间。项目自己配了可用房型、房间的照项目的。只管以后新安排的，已经在做的不动。"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button loading={busy} onClick={() => void save()} data-testid="item-categories-save">
            保存
          </Button>
        </>
      }
    >
      <div className="space-y-4" data-testid="item-categories-dialog">
        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="能做的项目">
          {[
            { on: false, label: '不限（升级前一样）' },
            { on: true, label: '只做勾的这几类' },
          ].map((o) => (
            <button
              key={String(o.on)}
              type="button"
              role="radio"
              aria-checked={limited === o.on}
              disabled={busy}
              onClick={() => setLimited(o.on)}
              className={cn(
                'tap relative inline-flex h-10 items-center rounded-lg border px-3 text-[14px] font-semibold disabled:opacity-50',
                limited === o.on ? 'border-pine bg-pine-soft text-pine' : 'border-line-strong text-ink-2',
              )}
              data-testid={`item-categories-mode-${o.on ? 'limited' : 'any'}`}
            >
              {o.label}
            </button>
          ))}
          <Button variant="ghost" size="sm" disabled={busy} onClick={suggest} data-testid="item-categories-suggest">
            按店主说的填好
          </Button>
        </div>
        {hint && <p className="text-[13px] text-ink-2">{hint}</p>}
        {limited && (
          <section className="space-y-2">
            <div className="flex items-center gap-2">
              <b className="flex-1 text-[14px]">项目分类</b>
              <Badge tone="neutral">
                勾了 {picked.length} / 最多 {MAX_ROOM_ITEM_CATEGORIES}
              </Badge>
            </div>
            {options.length === 0 ? (
              <p className="text-[13px] text-ink-3">还没有在用、要技师的项目：先在「价目与套餐」里建好项目。</p>
            ) : (
              <span className="flex flex-wrap gap-1.5" role="group" aria-label="项目分类">
                {options.map((c) => {
                  const on = picked.includes(c);
                  const gone = !admin.itemCategoryOptions.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      aria-pressed={on}
                      disabled={busy}
                      onClick={() => toggle(c)}
                      className={cn(
                        'tap relative inline-flex h-9 items-center rounded-full border px-3 text-[13px] font-semibold disabled:opacity-50',
                        on ? 'border-pine bg-pine-soft text-pine' : 'border-line-strong text-ink-3',
                      )}
                      data-testid={`item-categories-${c}`}
                    >
                      {c}
                      {gone && <span className="ml-1 font-normal text-ink-3">（现在没有在用的项目）</span>}
                    </button>
                  );
                })}
              </span>
            )}
            {picked.length === 0 && <Notice tone="warning">一类都不勾 = 这个房型一样项目都不安排（开单、加项目、派钟都会拒绝）。</Notice>}
          </section>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Dialog>
  );
}
