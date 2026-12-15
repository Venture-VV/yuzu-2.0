// 菜品表一行里收起来的几样，打开「编辑」在这里看（店主 2026-12-15「信息太乱了……在编辑里看就好了」，docs/WATER_DRINKS.md 第 5 节）：
// 平板上的英文名、被哪些菜当加料或在哪些套餐里、成本卡与毛利。只读：英文名在 Design → 电子菜单 → 菜品图文改，成本卡在「用料与扣料」配。

import type { DishRow } from '@shared/dishes';
import { DishCostText } from './DishCost';
import { useDishCosts } from './dishQueries';

export function DishFacts({ dish }: { dish: DishRow }) {
  const costs = useDishCosts();
  const row = costs.data?.rows.find((r) => r.itemId === dish.id);
  const cost = costs.data && row && dish.combo.length === 0 ? <DishCostText d={dish} row={row} canSeeCost={costs.data.canSeeCost} /> : null;
  const lines = [
    dish.nameEn ? { label: '英文名', value: <span lang="en">{dish.nameEn}</span>, testId: 'dish-facts-en' } : null,
    dish.usedBy.length > 0 ? { label: '用在', value: dish.usedBy.join('、'), testId: 'dish-facts-used-by' } : null,
    cost ? { label: '成本', value: cost, testId: 'dish-facts-cost' } : null,
  ].filter((x) => x !== null);
  if (lines.length === 0) return null;
  return (
    <section className="border-t border-line pt-4" data-testid="dish-facts">
      <h3 className="text-[14px] font-bold text-ink">这道菜的其他信息</h3>
      <dl className="mt-2 grid grid-cols-[4.5em_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
        {lines.map((l) => (
          <div key={l.label} className="contents" data-testid={l.testId}>
            <dt className="text-ink-3">{l.label}</dt>
            <dd className="min-w-0 break-words text-ink-2">{l.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
