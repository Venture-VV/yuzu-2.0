// 空间台账导入《房间列表》：每个房型放进房态页哪个页签（大类）（店主 2026-12-13 第二次，TZ15）：
// 店主原话「这里手动分区对应的应该指的是前端这里的区域」——康美养生、休闲娱乐页上面那一排（SPA区、休息大厅、客房、按摩区、足浴区……）。
// 系统先认：已有的房型照它现在的页签；新房型看这些房间现在在哪个页签、再按名字对（按摩房 → 按摩区）。认出来的照认、可以改；
// 认不出来的先单独一个页签（页签名就是房型名），也可以选已有的页签，或新建一个页签（几个房型写同一个名字就合成一个页签）。
// 这个房型这次不写（新房型没勾创建）的不用选。「楼层与区域」不再在这里问（表里写的照写，导入以后在「楼层与区域」里分）。

import { MAX_CATEGORY_GROUP } from '@shared/room-center';
import { suggestedZoneName, TAB_HOW_LABELS, type RoomTabOption, type SpaceTabChoice, type SpaceTabGroup } from '@shared/space-import';
import { cn } from '../../lib/utils';
import { Badge, Input, Select } from '../../components/ui';

/** 导入的人给一个房型选的：已有的页签（名字）、单独一个、新建一个（名字） */
export type TabPick = { tab: string } | { own: true } | { newTab: string };
export type TabPicks = Record<string, TabPick>;

const DEPARTMENT_LABELS = { kangmei: '康美养生', leisure: '休闲娱乐' } as const;

/** 一个房型最后的选择：选过的照选的；没选过、认出来的照认出来的；都没有为单独一个 */
export function tabPickOf(g: SpaceTabGroup, picks: TabPicks, options: readonly RoomTabOption[]): TabPick {
  const p = picks[g.key];
  if (p) return p;
  if (g.tab === null || g.tab.toLowerCase() === g.type.toLowerCase()) return { own: true };
  return options.some((o) => o.name === g.tab) ? { tab: g.tab } : { newTab: g.tab };
}

/** 新建页签却没填名字的几个（要写的那几个里） */
export const missingTabs = (groups: readonly SpaceTabGroup[], picks: TabPicks, options: readonly RoomTabOption[], written: (type: string) => boolean) =>
  groups.filter((g) => {
    const p = tabPickOf(g, picks, options);
    return written(g.type) && 'newTab' in p && !p.newTab.trim();
  });

/** 提交给服务端的选择：要写的房型都带上（单独一个为空字符串） */
export function tabChoicesOf(groups: readonly SpaceTabGroup[], picks: TabPicks, options: readonly RoomTabOption[], written: (type: string) => boolean): SpaceTabChoice[] {
  return groups
    .filter((g) => written(g.type))
    .map((g) => {
      const p = tabPickOf(g, picks, options);
      return { key: g.key, tab: 'tab' in p ? p.tab : 'newTab' in p ? p.newTab.trim() : '' };
    });
}

const valueOf = (p: TabPick) => ('tab' in p ? `t:${p.tab}` : 'own' in p ? 'own' : 'new');

export function SpaceImportTabs({
  groups,
  options,
  picks,
  onChange,
  written,
  disabled,
}: {
  groups: readonly SpaceTabGroup[];
  options: readonly RoomTabOption[];
  picks: TabPicks;
  onChange: (next: TabPicks) => void;
  written: (type: string) => boolean;
  disabled?: boolean;
}) {
  if (groups.length === 0) return null;
  const on = groups.filter((g) => written(g.type));
  const sure = on.filter((g) => g.tab !== null).length;
  const set = (key: string, p: TabPick) => onChange({ ...picks, [key]: p });
  const byDept = (['kangmei', 'leisure'] as const).map((d) => ({ d, list: options.filter((o) => o.department === d) })).filter((x) => x.list.length > 0);
  return (
    <div className="space-y-2 rounded-lg border border-line bg-paper-2/40 p-3" data-testid="space-import-tabs">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <span className="font-semibold">放进房态页哪个页签</span>
        <span className="text-ink-3">
          认出来 <b className="num text-ink">{sure}</b> 个，没认出来的 <b className="num text-ink">{on.length - sure}</b> 个先单独一个页签；都可以改
        </span>
      </div>
      <ul className="divide-y divide-line/70 rounded-md border border-line bg-card">
        {groups.map((g) => {
          const live = written(g.type);
          const p = tabPickOf(g, picks, options);
          return (
            <li key={g.key} className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-[13px]', !live && 'opacity-60')} data-testid={`space-import-tab-${g.type}`}>
              <div className="min-w-0 flex-1 basis-60">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{g.type}</span>
                  {g.isNew ? <Badge tone="pine">新房型</Badge> : <Badge>已有</Badge>}
                  <span className="num text-[12px] text-ink-3">{g.rooms.length} 间</span>
                  {g.how && <Badge tone={g.how === 'guess' ? 'yuzu' : 'pine'}>{TAB_HOW_LABELS[g.how]}</Badge>}
                  {g.tab === null && live && <Badge tone="clay">没认出来</Badge>}
                </div>
                <p className="num mt-0.5 truncate text-[12px] text-ink-3" title={g.rooms.join('、')}>
                  {g.rooms.slice(0, 12).join('、')}
                  {g.rooms.length > 12 ? '…' : ''}
                </p>
              </div>
              {live ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    fullWidth={false}
                    className="min-w-44"
                    aria-label={`${g.type}放进房态页哪个页签`}
                    value={valueOf(p)}
                    disabled={disabled}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === 'new') set(g.key, { newTab: suggestedZoneName(g.type) });
                      else if (v === 'own') set(g.key, { own: true });
                      else if (v.startsWith('t:')) set(g.key, { tab: v.slice(2) });
                    }}
                    data-testid={`space-import-tab-select-${g.type}`}
                  >
                    {byDept.map(({ d, list }) => (
                      <optgroup key={d} label={DEPARTMENT_LABELS[d]}>
                        {list.map((o) => (
                          <option key={o.name} value={`t:${o.name}`}>
                            {o.name}
                            {o.types.length > 1 || o.types[0] !== o.name ? `（${o.types.join('、')}）` : ''}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                    <option value="own">单独一个页签（{g.type}）</option>
                    <option value="new">新建页签…</option>
                  </Select>
                  {'newTab' in p && (
                    <Input
                      className="w-36"
                      fullWidth={false}
                      maxLength={MAX_CATEGORY_GROUP}
                      aria-label={`${g.type}的新页签名`}
                      value={p.newTab}
                      disabled={disabled}
                      invalid={!p.newTab.trim()}
                      onChange={(e) => set(g.key, { newTab: e.target.value })}
                      data-testid={`space-import-tab-new-${g.type}`}
                    />
                  )}
                </div>
              ) : (
                <span className="text-[12px] text-ink-3">这个房型这次不写，不用选</span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-[12px] text-ink-3">
        页签就是康美养生、休闲娱乐页上面那一排；放进已有的页签，房型跟着那个页签在那一页。新建的页签几个房型写同一个名字就合成一个。房间在「楼层与区域」里放哪个区不在这里选：表里写的照写，导入以后在「楼层与区域」里分。
      </p>
    </div>
  );
}
