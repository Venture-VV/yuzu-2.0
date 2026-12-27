// 选物料、选供应商的主体（店主 2026-12-27「需要按照员工搜索这种支持分大小类去选中或手动输入搜索」）：
// 顶上搜编码、名称、规格、条形码、旧编码（拼音首字母也认）；左边先点大类、再点小类，右边是名单，手机上大类小类各排成能左右划的一行。
// 大类小类由 lib/pickGroups 统一取，各处的名单只要给编号与名称。装在弹窗里的按钮见 ItemPicker。
// 物料有几千种：一次只画一百样，往下看再加；翻不到的靠搜和分类。

import { useMemo, useState, type ReactNode } from 'react';
import { Check, Search } from 'lucide-react';
import type { PickGroup } from '@shared/pick-groups';
import { useImeSearch } from '../lib/imeSearch';
import { composing } from '../lib/keymap';
import { exactPick, pickMajors, pickNote, pickSections, toPickList, usePickGroups, type PickableItem, type PickAt, type PickKind } from '../lib/pickGroups';
import { cn } from '../lib/utils';
import { Button, Input } from './ui';

const PAGE = 100;
const WORDS = {
  materials: { what: '物料', unit: '样', hint: '搜编码、名称、规格、条形码（拼音首字母也行）' },
  suppliers: { what: '供应商', unit: '家', hint: '搜名称、编码、供货品类（拼音首字母也行）' },
} as const;

const majorName = (g: { major: string }) => g.major || '未分类';
const groupName = (g: PickGroup, split: boolean) => (g.minor ? `${majorName(g)} / ${g.minor}` : split ? `${majorName(g)}（没分小类）` : majorName(g));
const same = (a: PickAt, b: PickAt) => a?.major === b?.major && a?.minor === b?.minor;
/** 选中的那一类滚进看得见的地方 */
const showSelf = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest', inline: 'center' });

export interface ItemBrowserProps<T extends PickableItem> {
  kind: PickKind;
  /** undefined = 名单还没取到 */
  items: readonly T[] | undefined;
  /** 现在选的是哪一样 */
  value?: number | null;
  onPick: (item: T) => void;
  /** 打开时先停在哪一类；那一类在名单里没有就停在「全部」 */
  start?: PickGroup | null;
  /** 名单的编号不是物料、供应商档案的编号（业财的集团物料）：照名单自己带的分类 */
  own?: boolean;
  /** 看得到、不能选的写原因（「已在单据中」）；能选的给空 */
  reasonOf?: (item: T) => string | null | undefined;
  /** 靠右的一小段（现有多少） */
  extraOf?: (item: T) => ReactNode;
  testId?: string;
}

export function ItemBrowser<T extends PickableItem>({ kind, items, value, onPick, start: wanted, own, reasonOf, extraOf, testId }: ItemBrowserProps<T>) {
  const words = WORDS[kind];
  const brief = usePickGroups(kind, !own);
  const list = useMemo(() => toPickList(items ?? [], own ? undefined : brief), [items, brief, own]);
  const search = useImeSearch();
  const q = search.query;
  const [limit, setLimit] = useState(PAGE);
  // 没动过的停在 wanted，或者现在选着的那一样所在的小类（分类晚一点取到也照样停过去）
  const [chosenAt, setChosenAt] = useState<PickAt | undefined>(undefined);
  const start = useMemo<PickAt>(() => {
    const mine = value ? list.rows.find((r) => r.item.id === value) : undefined;
    const g = wanted ?? (mine && list.groups[mine.at[0]!]);
    return (g && list.groups.length > 1 && list.groups.find((x) => same(x, g))) || null;
  }, [list, value, wanted]);
  const at = chosenAt === undefined ? start : chosenAt;
  const go = (next: PickAt) => {
    setChosenAt(next);
    setLimit(PAGE);
  };
  const majors = useMemo(() => pickMajors(list, q), [list, q]);
  const sections = useMemo(() => pickSections(list, q, at), [list, q, at]);
  const total = sections.reduce((n, s) => n + s.items.length, 0);
  const all = useMemo(() => (at ? pickSections(list, q, null).reduce((n, s) => n + s.items.length, 0) : total), [list, q, at, total]);
  const open = at && majors.find((m) => m.major === at.major);
  const rail = majors.length > 1 || (majors[0]?.minors.length ?? 0) > 1;
  const tid = (suffix: string) => (testId ? `${testId}-${suffix}` : undefined);

  const enter = () => {
    const only = exactPick(list, q) ?? (total === 1 ? sections[0]!.items[0] : undefined);
    if (only && !reasonOf?.(only)) onPick(only);
  };

  const tab = (to: PickAt, text: string, count: number, look: string, id?: string) => {
    const on = same(at, to) || (!!to && to.minor === undefined && at?.major === to.major);
    const here = same(at, to);
    return (
      <button
        key={text}
        ref={here ? showSelf : undefined}
        type="button"
        onClick={() => go(to)}
        aria-pressed={here}
        className={cn(
          'tap relative h-8 shrink-0 rounded-full border px-3 text-[13px] sm:flex sm:h-9 sm:items-center sm:justify-between sm:rounded-md sm:border-transparent sm:text-left sm:pointer-coarse:h-11',
          here
            ? 'border-yuzu bg-yuzu font-semibold text-on-bright'
            : on
              ? 'border-yuzu font-semibold text-ink sm:border-transparent sm:hover:bg-paper-2'
              : 'border-line-strong text-ink-2 hover:border-ink-4 sm:hover:bg-paper-2',
          look,
        )}
        data-testid={id}
      >
        <span className="sm:min-w-0 sm:truncate" title={text}>
          {text}
        </span>
        <span className="num ml-1 text-[12px] opacity-80">{count}</span>
      </button>
    );
  };
  const minorTabs = (look: string, withId: boolean) =>
    open?.minors.map((m) => tab({ major: open.major, minor: m.minor }, m.minor || '没分小类', m.count, look, withId ? tid(`cat-${majorName(open)}/${m.minor || '没分小类'}`) : undefined));

  const row = (i: T) => {
    const on = i.id === value;
    const reason = reasonOf?.(i);
    const note = pickNote(i);
    const extra = reason || extraOf?.(i);
    return (
      <button
        type="button"
        disabled={!!reason}
        onClick={() => onPick(i)}
        aria-current={on ? 'true' : undefined}
        // 一行自己就够 44 高，不用 .tap 往外扩：上下挨着的行外扩会盖住隔壁那行
        className={cn('flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left', reason ? 'cursor-not-allowed opacity-55' : 'hover:bg-paper-2', on && 'bg-yuzu/15')}
        data-testid={tid(`opt-${i.id}`)}
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-semibold [overflow-wrap:anywhere] text-ink">{i.name}</span>
          {(i.code || note) && (
            <span className="block text-[12px] [overflow-wrap:anywhere] text-ink-3">
              {i.code && <span className="num">{i.code}</span>}
              {i.code && note && ' · '}
              {note}
            </span>
          )}
        </span>
        {extra && <span className="num shrink-0 text-[12.5px] text-ink-3">{extra}</span>}
        {on && <Check className="size-4 shrink-0 text-pine" aria-label="已选" />}
      </button>
    );
  };

  let left = limit;
  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-4" aria-hidden />
        <Input
          {...search.bind}
          onChange={(e) => {
            // 停在某一类是替人先选的：一开始搜就在全部里找，免得搜别的类搜不到
            if (e.target.value.trim() && !search.bind.value.trim() && same(at, start)) go(null);
            search.bind.onChange(e);
            setLimit(PAGE);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || composing(e)) return;
            e.preventDefault();
            enter();
          }}
          maxLength={60}
          placeholder={words.hint}
          aria-label={`搜${words.what}`}
          enterKeyHint="search"
          autoComplete="off"
          className="pl-9"
          data-autofocus
          data-scan-search
          data-testid={tid('search')}
        />
      </div>
      <div className={cn(rail && 'gap-3 max-sm:space-y-2 sm:grid sm:grid-cols-[12.5rem_minmax(0,1fr)]')}>
        {rail && (
          <div
            className="scroll-thin flex gap-1.5 overflow-auto overscroll-contain sm:h-[50dvh] sm:flex-col sm:gap-0.5 sm:rounded-lg sm:border sm:border-line sm:p-1.5"
            role="group"
            aria-label="按大类找"
          >
            {tab(null, '全部', all, '', tid('cat-全部'))}
            {majors.map((m) => (
              <div key={m.major} className="contents">
                {tab({ major: m.major }, majorName(m), m.count, '', tid(`cat-${majorName(m)}`))}
                {open === m && m.minors.length > 0 && <div className="hidden shrink-0 flex-col gap-0.5 sm:flex">{minorTabs('sm:pl-7', true)}</div>}
              </div>
            ))}
          </div>
        )}
        {rail && !!open?.minors.length && (
          <div className="flex gap-1.5 overflow-auto overscroll-contain sm:hidden" role="group" aria-label={`${majorName(open)}的小类`} data-testid={tid('minors')}>
            {minorTabs('', false)}
          </div>
        )}
        <div className={cn('overflow-y-auto overscroll-contain rounded-lg border border-line', rail ? 'h-[50dvh]' : 'max-h-[50dvh]')} data-testid={tid('list')}>
          {sections.map((s) => {
            const shown = s.items.slice(0, Math.max(0, left));
            left -= s.items.length;
            if (shown.length === 0) return null;
            return (
              <section key={`${s.group.major}/${s.group.minor}`} className="border-b border-line last:border-b-0">
                {rail && (
                  <div className="sticky top-0 z-[1] flex items-center gap-3 bg-paper-2 px-4 py-1.5 text-[12.5px]">
                    <span className="min-w-0 truncate font-bold text-ink-2">{groupName(s.group, !!majors.find((m) => m.major === s.group.major)?.minors.length)}</span>
                    <span className="num shrink-0 text-ink-3">{s.items.length}</span>
                  </div>
                )}
                <ul>
                  {shown.map((i) => (
                    <li key={i.id}>{row(i)}</li>
                  ))}
                </ul>
              </section>
            );
          })}
          {total > limit && (
            <div className="flex flex-wrap items-center justify-center gap-2 px-4 py-3 text-[12.5px] text-ink-3">
              还有 {total - limit} {words.unit}，点分类或搜一下更快
              <Button size="sm" variant="secondary" onClick={() => setLimit(limit + PAGE)} data-testid={tid('more')}>
                再列 {Math.min(PAGE, total - limit)} {words.unit}
              </Button>
            </div>
          )}
          {total === 0 && (
            <p className="px-4 py-6 text-center text-[13px] text-ink-3">
              {!items ? `${words.what}名单还没取到` : !items.length ? `这里还没有能选的${words.what}` : `没有找到${q ? `「${q}」` : words.what}`}
              {items && (q || at) && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-2"
                  onClick={() => {
                    search.set('');
                    go(null);
                  }}
                >
                  清除筛选
                </Button>
              )}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
