// 近一个月差评量 TOP 3（代码包第二版 2026-12-14「梯形奖状」）：第二名在左、第一名在中间最高、第三名在右，
// 每个名次一张奖状（名次章、部门、条数）站在一级梯形台阶上。数取统计接口的 byDept（与公示栏「近一个月」同一个口径）。
// 点一张奖状：公示栏筛到这个部门的近一个月；「查看完整公示」：清掉部门，看近一个月全部。
// 不做代码包里奖状升起、名次章转圈的动画：一天打开几次的工作页，动效只为好看的不加（docs/UI_CRAFT.md 第 6.1 节）。

import { ChevronRight } from 'lucide-react';
import { rankDepts, type CsStats } from '@shared/cs-reviews';
import { cn } from '../../lib/utils';
import { LoadFailed } from '../../components/LoadFailed';
import { Badge, Button, Card, Skeleton } from '../../components/ui';

const RANK_CN = ['一', '二', '三'] as const;

/** 每个名次的颜色与台阶高度：第一陶土红、第二苔绿、第三橙（代码包的配色，换成令牌） */
const SEAT = [
  { seal: 'bg-clay text-paper', count: 'text-clay', step: 'h-16 sm:h-24 bg-clay text-paper' },
  { seal: 'bg-moss text-paper', count: 'text-moss', step: 'h-12 sm:h-18 bg-moss text-paper' },
  { seal: 'bg-ember text-on-bright', count: 'text-ember-deep', step: 'h-9 sm:h-12 bg-ember text-on-bright' },
] as const;

/** 摆放顺序：第二名、第一名、第三名 */
const ORDER = [1, 0, 2] as const;

export function CsPodium({
  stats,
  failed,
  retrying,
  onRetry,
  onPick,
}: {
  stats: CsStats | undefined;
  failed: boolean;
  retrying: boolean;
  onRetry: () => void;
  /** 点了哪个部门（'' = 查看完整公示） */
  onPick: (deptKey: string) => void;
}) {
  if (failed && !stats) return <LoadFailed title="TOP 3 没取回来" onRetry={onRetry} retrying={retrying} />;
  const top = stats ? rankDepts(stats.byDept).slice(0, 3) : [];
  return (
    <Card className="flex flex-col gap-4 p-4 sm:p-5" data-testid="cs-podium">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-[16px] font-semibold">近一个月差评量 TOP 3</h2>
        {stats && (
          <span className="num text-[12.5px] text-ink-3">
            {stats.monthFrom} 至 {stats.monthTo}
          </span>
        )}
        <Badge tone="yuzu" className="ml-auto">
          改进关注榜
        </Badge>
      </div>
      {!stats ? (
        <Skeleton className="h-56 w-full" />
      ) : top.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-[13px] text-ink-3">近一个月还没有差评；有新的差评登记后，这里显示差评最多的三个部门。</p>
      ) : (
        <ol className="flex items-end justify-center gap-2 sm:gap-5" aria-label="近一个月差评最多的部门">
          {ORDER.map((rank) => {
            const d = top[rank];
            const seat = SEAT[rank];
            if (!d) return <li key={`seat-${rank}`} aria-hidden className="invisible w-[min(220px,31%)]" />;
            return (
              <li key={d.deptKey} className="flex w-[min(220px,31%)] min-w-0 flex-col items-center" data-testid={`cs-podium-${rank + 1}`}>
                <button
                  type="button"
                  onClick={() => onPick(d.deptKey)}
                  aria-label={`第${RANK_CN[rank]}名 ${d.deptName}，近一个月 ${d.n} 条差评，点开看这个部门的差评`}
                  className="tap relative flex w-full touch-manipulation flex-col items-center gap-1 rounded-lg border border-line-strong bg-card px-2 pt-5 pb-3 text-center shadow-sm transition-[border-color,transform] duration-150 hover:border-ink-4 active:scale-[0.98]"
                >
                  {rank === 0 && (
                    <Badge tone="clay" className="absolute -top-3 left-1/2 -translate-x-1/2">
                      差评量第一
                    </Badge>
                  )}
                  <span aria-hidden className={cn('flex size-8 items-center justify-center rounded-full text-[15px] font-semibold sm:size-10', seat.seal)}>
                    {RANK_CN[rank]}
                  </span>
                  <span className="text-[12px] text-ink-3">第 {RANK_CN[rank]} 名</span>
                  <span className="w-full text-[14px] font-semibold [overflow-wrap:anywhere] sm:text-[16px]">{d.deptName}</span>
                  <span className={cn('num text-[22px] leading-none font-semibold', seat.count)}>
                    {d.n}
                    <span className="ml-0.5 text-[12px] font-normal text-ink-3">条</span>
                  </span>
                </button>
                <span aria-hidden className={cn('mt-2 flex w-full items-center justify-center text-[18px] font-semibold [clip-path:polygon(10%_0,90%_0,100%_100%,0_100%)]', seat.step)}>
                  {RANK_CN[rank]}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {stats && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-3 text-[12.5px] text-ink-3">
          <span className="min-w-0 flex-1 basis-56">
            近一个月共 <b className="num font-semibold text-ink">{stats.monthCount}</b> 条差评，涉及 {stats.monthDepts} 个部门；点奖状看这个部门的差评。
          </span>
          <Button size="sm" variant="ghost" onClick={() => onPick('')} data-testid="cs-podium-all">
            查看完整公示
            <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
      )}
    </Card>
  );
}
