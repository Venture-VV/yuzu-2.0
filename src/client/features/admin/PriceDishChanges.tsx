// 菜品表导入预览里的变更清单（菜品理顺第 4b 批，店主 2026-12-13 LS2、LS9，docs/DISH_UNIFY.md 第 6 节）：
// 以新表为准导零点菜品时，对着原来那份列出新增、改价、重新上架、停售——切换生效以后「餐饮 → 菜品管理」里会变的就是这几道。
// 重新上架的多半是在菜品管理下架过、表还是早先导出的那份：不想让它再卖就从表里删掉那一行再导。

import { useState } from 'react';
import type { PriceDishChange } from '@shared/price-catalog';
import { formatYuan } from '@shared/money';
import { Badge, Notice, Segmented } from '../../components/ui';

const LABELS: Record<PriceDishChange['change'], string> = { added: '新增', price: '改价', relisted: '重新上架', removed: '停售' };
const TONES = { added: 'pine', price: 'ember', relisted: 'ember', removed: 'clay' } as const;

const price = (cents: number | null) => (cents === null ? '待定价' : formatYuan(cents));

export function PriceDishChanges({ changes }: { changes: PriceDishChange[] }) {
  const kinds = (['added', 'price', 'relisted', 'removed'] as const).filter((k) => changes.some((c) => c.change === k));
  const [kind, setKind] = useState<PriceDishChange['change'] | 'all'>('all');
  if (!changes.length) return <Notice tone="info" title="零点菜品和原来一样：切换生效以后菜品管理里不会有菜变" data-testid="price-dish-changes" />;
  const shown = kind === 'all' ? changes : changes.filter((c) => c.change === kind);
  const relisted = changes.filter((c) => c.change === 'relisted').length;
  return (
    <div className="rounded-lg border border-line p-3" data-testid="price-dish-changes">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-bold">切换生效以后菜品管理里会变的菜</span>
        <Segmented
          size="sm"
          ariaLabel="看哪一类"
          value={kind}
          onChange={setKind}
          options={[{ value: 'all' as const, label: `全部（${changes.length}）` }, ...kinds.map((k) => ({ value: k, label: `${LABELS[k]}（${changes.filter((c) => c.change === k).length}）` }))]}
        />
      </div>
      <p className="mt-1 text-[12.5px] text-ink-3">
        只比新表写到的那几处（餐厅那几节、水吧、果吧各算一处）；停售的只下架不删，已开的单照旧。改了名字的算停一道、加一道。
        {relisted > 0 && ' 「重新上架」的原来停用了（多半是在菜品管理下架的）：不想让它再卖，把那一行从表里删掉再导。'}
      </p>
      <ul className="mt-2 max-h-72 divide-y divide-line/70 overflow-y-auto text-[13px]">
        {shown.map((c) => (
          <li key={`${c.change}|${c.section}|${c.category}|${c.name}`} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 py-1.5" data-change={c.change}>
            <Badge tone={TONES[c.change]}>{LABELS[c.change]}</Badge>
            <span className="font-semibold">{c.name}</span>
            <span className="text-[12.5px] text-ink-3">
              {c.section} · {c.category}
            </span>
            <span className="ml-auto tabular-nums">
              {c.change === 'price' ? (
                <>
                  <span className="text-ink-3 line-through">{price(c.oldPriceCents)}</span> → {price(c.priceCents)}
                </>
              ) : (
                price(c.change === 'removed' ? c.oldPriceCents : c.priceCents)
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
