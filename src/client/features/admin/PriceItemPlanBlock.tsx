// 切换生效以前给人看的「技师项目会怎么变」（店主 2026-12-26，docs/PRICE_CATALOG.md 第 19 节）：新建、恢复、停用哪几个，哪几个先不停；
// 分类认不准的在这里选。名单由服务端算，切换时在锁里再算一遍，看过以后有变化的不切换。

import { planNames, type PriceItemPlan } from '@shared/price-item-sync';
import { LoadFailed } from '../../components/LoadFailed';
import { Select } from '../../components/ui';
import { optionList } from './formParts';

/** 还不能点「切换生效」的原因；能点的为 null */
export const itemPlanBlocked = (plan: PriceItemPlan | undefined, picks: Readonly<Record<string, string>>): string | null => {
  if (!plan) return '技师项目还没核对完';
  const missing = plan.choose.filter((c) => !c.options.includes(picks[c.entryKey] ?? ''));
  return missing.length ? `先给${planNames(missing, 3)}选分类` : null;
};

/** 随切换一起提交的：看过的那一份的摘要、选了的分类 */
export const itemPlanBody = (plan: PriceItemPlan | undefined, picks: Readonly<Record<string, string>>) =>
  plan?.applies ? { planHash: plan.planHash, ...(plan.choose.length ? { itemCategories: Object.fromEntries(plan.choose.map((c) => [c.entryKey, picks[c.entryKey]!])) } : {}) } : {};

export function PriceItemPlanBlock({
  plan,
  failed,
  onRetry,
  picks,
  onPick,
  disabled,
}: {
  plan: PriceItemPlan | undefined;
  failed: boolean;
  onRetry: () => void;
  picks: Readonly<Record<string, string>>;
  onPick: (entryKey: string, category: string) => void;
  disabled: boolean;
}) {
  if (failed) return <LoadFailed title="技师项目的核对没取回来" onRetry={onRetry} />;
  if (!plan) return <p className="mt-3 text-[13px] text-ink-3">正在核对技师项目…</p>;
  if (!plan.applies) return null;
  const { create, restore, stop, held, choose } = plan;
  const nothing = create.length + restore.length + stop.length + held.length === 0;
  return (
    <div className="mt-3 rounded-lg border border-line px-3 py-2.5 text-[13px] text-ink-2" data-testid="price-item-plan">
      <p className="font-semibold text-ink">技师项目照「按摩及助浴价格」同步（{plan.total} 项）</p>
      {nothing && <p className="mt-1">都对得上，没有要新建、停用的。</p>}
      <ul className="mt-1 space-y-1 [overflow-wrap:anywhere]">
        {create.length > 0 && (
          <li data-testid="price-item-plan-create">
            新建 {create.length} 个：{planNames(create)}
          </li>
        )}
        {restore.length > 0 && (
          <li data-testid="price-item-plan-restore">
            恢复 {restore.length} 个以前停用的：{planNames(restore)}
          </li>
        )}
        {stop.length > 0 && (
          <li className="text-clay" data-testid="price-item-plan-stop">
            停用 {stop.length} 个价目表里没有的：{planNames(stop)}。前台不能再开，历史单据保留
          </li>
        )}
        {held.length > 0 && (
          <li data-testid="price-item-plan-held">
            {held.length} 个价目表里没有、先不停：{held.map((h) => `「${h.name}」${h.why}，${h.kind === 'busy' ? '空下来自动停' : '用完了自动停'}`).join('；')}
          </li>
        )}
      </ul>
      {create.length > 0 && stop.length + held.length > 0 && (
        <p className="mt-1.5 text-[12.5px] text-ink-3">同一个项目在表里改了名，会同时列在新建和停用里：先在草稿里把名称改回原来的，切换以后再在价目表里改名。</p>
      )}
      {choose.length > 0 && (
        <div className="mt-2 space-y-1.5" data-testid="price-item-plan-choose">
          <p className="text-[12.5px] text-ink-3">这几个新项目认不准分类：同板块的老项目用着好几个，选一个（提成、技师技能按分类认）。</p>
          {choose.map((c) => (
            <label key={c.entryKey} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 basis-40 font-semibold [overflow-wrap:anywhere]">
                {c.name}
                <span className="font-normal text-ink-3">（{c.section}）</span>
              </span>
              <Select
                fullWidth={false}
                className="h-9 min-w-36"
                value={picks[c.entryKey] ?? ''}
                disabled={disabled}
                onChange={(e) => onPick(c.entryKey, e.target.value)}
                data-testid={`price-item-plan-choose-${c.name}`}
              >
                <option value="">选分类</option>
                {optionList(c.options, (o) => [o, o])}
              </Select>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
