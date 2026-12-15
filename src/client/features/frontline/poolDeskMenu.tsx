/**
 * 泡池一级界面「项目面板」（门店 2026-12-14《泡池系统点单逻辑优化详细需求》，docs/FRONTLINE_POOL.md 第 8 节）：
 * 技师不会拼音，取消输项目首字母；进泡池先看到全部能下的项目，按分类排好，点一下就选上，再到二级的男汤 / 女汤（原页面）刷手牌、选技师、派钟。
 * 只管显示；选了哪一项由页面（PoolDeskPage）的 pickItem 接着走。
 *   · 只列「助浴」（店主 2026-12-15，poolMenu）；分段照价目表的分类（没有的用项目自己的分类），只有一类时不显示页签；
 *   · 一项一个价（或价格跟技师等级走）的：整块是一个按钮；几档价、价格不跟技师等级的：每一档一个按钮，点哪档就是哪档（不再另问）；
 *   · 只限女宾 / 男宾的标出来，选了就直接到那一边。
 */
import { useState } from 'react';
import { itemDurationText, type PriceTier } from '@shared/catalog';
import { TECH_TIER_LABELS } from '@shared/technicians';
import type { ServiceItem } from '@shared/types';
import { cn } from '../../lib/utils';
import { LoadFailed } from '../../components/LoadFailed';
import { Money } from '../../components/Money';
import { Notice, Skeleton } from '../../components/ui';
import { menuGroups, needsTier } from './poolDeskModel';

const ALL = '全部';
const GENDER_TAG = {
  female: { text: '只限女宾', tone: 'bg-ember-soft text-ember-deep' },
  male: { text: '只限男宾', tone: 'bg-lake-soft text-lake' },
} as const;

export function PoolMenu({
  items,
  state,
  onRetry,
  selectedId,
  tierByGrade,
  onPick,
}: {
  /** 项目面板列的项目（poolMenu：在用、需要技师、「助浴」分类的） */
  items: ServiceItem[];
  state: 'loading' | 'error' | 'ready';
  onRetry: () => void;
  /** 回来换项目时，原来选的那一项高亮 */
  selectedId: number | null;
  tierByGrade: boolean;
  onPick: (item: ServiceItem, tier: PriceTier | null) => void;
}) {
  const groups = menuGroups(items);
  const [only, setOnly] = useState(ALL);
  const shown = only === ALL ? groups : groups.filter((g) => g.name === only);
  // 选的分类在价目表里没了（改了分类、停用了）：回到「全部」
  const list = shown.length ? shown : groups;

  if (state === 'error') return <LoadFailed title="项目没取到" onRetry={onRetry} />;
  if (state === 'loading') return <Skeleton className="h-48" />;
  if (!items.length)
    return (
      <Notice tone="info" title="价目表里还没有能派钟的助浴项目" data-testid="pool-menu-empty">
        泡池这里只列「助浴」分类的项目：在价目表把搓澡、泡泡浴、身体护理这些放进「助浴」分类、勾上「需要技师」，这里就能点选。SPA、足疗、头疗等别的项目在钟房、康美养生下单。
      </Notice>
    );

  return (
    <div className="flex flex-col gap-4" data-testid="pool-menu">
      {groups.length > 1 && (
        <div role="group" aria-label="项目分类" className="flex flex-wrap gap-2" data-testid="pool-menu-groups">
          {[{ name: ALL, items }, ...groups].map((g) => {
            const on = g.name === (shown.length ? only : ALL);
            return (
              <button
                key={g.name}
                type="button"
                aria-pressed={on}
                onClick={() => setOnly(g.name)}
                className={cn(
                  'tap relative h-10 touch-manipulation rounded-full px-4 text-[14px] font-semibold transition-colors',
                  on ? 'bg-pine text-paper' : 'bg-paper-2 text-ink-2 hover:bg-paper-3',
                )}
                data-testid={`pool-menu-group-${g.name}`}
              >
                {g.name} <span className="num ml-0.5 opacity-80">{g.items.length}</span>
              </button>
            );
          })}
        </div>
      )}
      {list.map((g) => (
        <section key={g.name} aria-label={g.name} className="flex flex-col gap-2">
          <h3 className="text-[14px] font-bold text-ink-2">
            {g.name} <span className="num font-normal text-ink-3">{g.items.length} 项</span>
          </h3>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,minmax(208px,1fr))] sm:gap-3">
            {g.items.map((i) => (
              <ItemTile key={i.id} item={i} selected={i.id === selectedId} tierByGrade={tierByGrade} onPick={onPick} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** 一个项目一块：名字、时长、价钱、限男女；几档价的每档一个按钮 */
function ItemTile({ item, selected, tierByGrade, onPick }: { item: ServiceItem; selected: boolean; tierByGrade: boolean; onPick: (item: ServiceItem, tier: PriceTier | null) => void }) {
  const tiers = needsTier(item, tierByGrade);
  const gender = item.gender ? GENDER_TAG[item.gender] : null;
  const frame = cn('relative flex min-h-[112px] min-w-0 flex-col rounded-[14px] border p-3 text-left sm:p-4', selected ? 'border-pine bg-pine-tint ring-1 ring-pine' : 'border-line bg-card');
  const head = (
    // 名字至少留 5 个字宽，窄屏（商米 V3 一行两块）放不下时「只限女宾」换到名字下面，不把名字挤成一列
    <span className="flex w-full min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
      <b className="min-w-0 flex-1 basis-[5em] text-[18px] leading-snug [overflow-wrap:anywhere]">{item.name}</b>
      {gender && <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[12px] font-bold', gender.tone)}>{gender.text}</span>}
    </span>
  );
  const duration = <span className="text-[12.5px] whitespace-nowrap text-ink-3">{itemDurationText(item)}</span>;

  if (tiers)
    return (
      <div className={frame} data-testid={`pool-item-${item.id}`}>
        {head}
        <span className="mt-0.5">{duration}</span>
        <span className="mt-auto flex flex-wrap gap-1.5 pt-2">
          {item.prices.map((p) => (
            <button
              key={p.tier}
              type="button"
              onClick={() => onPick(item, p.tier)}
              aria-label={`${item.name} ${TECH_TIER_LABELS[p.tier]}`}
              className="tap relative flex h-10 touch-manipulation items-center gap-1.5 rounded-full border border-line-strong bg-paper-2 px-3 text-[13px] font-semibold transition-colors hover:border-pine active:scale-[0.97]"
              data-testid={`pool-item-${item.id}-${p.tier}`}
            >
              {TECH_TIER_LABELS[p.tier]} <Money cents={p.price} className="text-[14px]" />
            </button>
          ))}
        </span>
      </div>
    );

  const first = item.prices[0];
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => onPick(item, null)}
      className={cn(frame, 'tap relative touch-manipulation transition-colors hover:border-pine active:scale-[0.98]')}
      data-testid={`pool-item-${item.id}`}
    >
      {head}
      {/* 几档价、价格跟技师等级走的：写最低一档「起」，派给谁按谁的等级算 */}
      {item.prices.length > 1 && <span className="mt-0.5 text-[12px] text-ink-3">价格按技师等级</span>}
      <span className="mt-auto flex w-full flex-wrap items-end justify-between gap-x-2 pt-2">
        {duration}
        {first && (
          <span className="ml-auto flex shrink-0 items-baseline gap-1 whitespace-nowrap">
            <Money cents={first.price} size="key" />
            {item.prices.length > 1 && <span className="text-[12px] text-ink-3">起</span>}
          </span>
        )}
      </span>
    </button>
  );
}
