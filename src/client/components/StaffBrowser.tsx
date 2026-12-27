// 选员工的主体（店主 2026-12-06「可按部门找人和直接搜名字」、2026-12-27「支持搜索或者按组织架构选中」）：
// 顶上搜姓名（拼音首字母、部门、岗位也认）；左边照组织架构排部门、右边是人，手机上部门排成能左右划的一行。
// 单选（onPick）与多选（onToggle，部门标题上能整个部门全选）共用。装在弹窗里的按钮见 StaffPicker；本来就开着弹窗的（建群、考勤组）直接放它。
// 部门与岗位由 lib/staffOrg 统一取，各处的名单只要给编号与姓名。

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Search } from 'lucide-react';
import { matchesQuery, normalizeQuery } from '@shared/pinyin-initials';
import { composing } from '../lib/keymap';
import { useStaffOrg, type PickerOrgDept, type StaffOrg } from '../lib/staffOrg';
import { cn } from '../lib/utils';
import { Button, Input } from './ui';

export interface PickablePerson {
  id: number;
  name: string;
  /** 部门名：组织架构里查不到这个人时用（空 = 未分部门） */
  department?: string | null;
  /** 岗位、职位：组织架构里查不到时用；也参与搜索 */
  note?: string | null;
  /** 岗位后面再写的（账号、已绑谁）；也参与搜索 */
  extra?: string;
  /** 只参与搜索、不显示的（工号、账号） */
  keywords?: string;
  /** 看得到、不能选（已经绑给别人的） */
  disabled?: boolean;
}

/** 补好部门与岗位的一位 */
interface Person extends PickablePerson {
  department: string;
  note: string;
}

const NO_DEPT = '未分部门';
/** 选中的部门滚进看得见的地方（手机上部门是横着的一行，电脑上是左边一列） */
const showSelf = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest', inline: 'center' });

/**
 * 给名单补上部门、岗位，同部门负责人在前；同名的在后面写编号，免得选错人。组织架构里没有的人照名单原来的先后排在后面
 * （纯函数，用例里核对）
 */
export function withOrg(people: readonly PickablePerson[], org?: Pick<StaffOrg, 'of'>): Person[] {
  const same = new Map<string, number>();
  for (const p of people) same.set(p.name, (same.get(p.name) ?? 0) + 1);
  return people
    .map((p) => {
      const found = org?.of.get(p.id);
      const extra = [p.extra, same.get(p.name)! > 1 && `编号 ${p.id}`].filter(Boolean).join(' · ');
      return { rank: found?.rank ?? Infinity, person: { ...p, department: found?.department || p.department || '', note: found?.note || p.note || '', extra } };
    })
    .sort((a, b) => (a.rank === b.rank ? 0 : a.rank - b.rank))
    .map((x) => x.person);
}

/**
 * 按部门分组（给了 order 照它的顺序，没列出来的按部门名跟在后面；未分部门放最后）；q 不为空时只留姓名、部门、岗位里含 q 的，拼音首字母也认
 * （纯函数，用例里核对）
 */
export function groupPeople<T extends PickablePerson>(people: readonly T[], q: string, dept: string, order: readonly string[] = []): { department: string; people: T[] }[] {
  const k = normalizeQuery(q);
  const by = new Map<string, T[]>();
  for (const p of people) {
    const d = p.department || NO_DEPT;
    if (dept && d !== dept) continue;
    if (!matchesQuery(k, [p.name, d, p.note ?? '', p.extra ?? '', p.keywords ?? ''])) continue;
    by.set(d, [...(by.get(d) ?? []), p]);
  }
  const rank = (d: string) => (d === NO_DEPT ? Infinity : order.includes(d) ? order.indexOf(d) : order.length);
  return [...by.entries()].sort(([a], [b]) => (rank(a) === rank(b) ? a.localeCompare(b, 'zh') : rank(a) - rank(b))).map(([department, list]) => ({ department, people: list }));
}

/**
 * 部门栏列哪些：照组织架构排，只留名单里有人的部门和它们的上级（外加 keep），不在组织架构里的跟在后面
 * （纯函数，用例里核对）
 */
export function railDepartments(org: readonly PickerOrgDept[], present: readonly string[], keep = ''): PickerOrgDept[] {
  const out: PickerOrgDept[] = [];
  let below = -1;
  for (const d of [...org].reverse()) {
    if (!present.includes(d.name) && d.name !== keep && below <= d.depth) continue;
    below = d.depth;
    out.unshift(d);
  }
  return [...out, ...present.filter((name) => !org.some((d) => d.name === name)).map((name) => ({ name, depth: 0 }))];
}

/** 三态勾选框：全选 / 半选 / 没选 */
function GroupCheck({ checked, partial, onChange, label, testId }: { checked: boolean; partial: boolean; onChange: (on: boolean) => void; label: string; testId?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = partial;
  }, [partial]);
  return <input ref={ref} type="checkbox" checked={checked} onChange={() => onChange(!checked)} aria-label={label} className="size-4 shrink-0 accent-pine" data-testid={testId} />;
}

type Choice =
  | { /** 单选：现在选的是谁 */ value?: number | null; onPick: (id: number) => void; picked?: undefined; onToggle?: undefined; max?: undefined }
  | { /** 多选：已经勾上的 */ picked: readonly number[]; onToggle: (ids: number[], on: boolean) => void; /** 最多选几位 */ max?: number; value?: undefined; onPick?: undefined };

export type StaffBrowserProps = Choice & {
  /** undefined = 名单还没取到 */
  people: readonly PickablePerson[] | undefined;
  /** 打开时先停在哪个部门；那个部门没人就停在「全部」 */
  startDept?: string;
  /** 整个不能点（正在提交） */
  disabled?: boolean;
  /** 部门标题后面补的话（几位从别的组挪过来） */
  groupNote?: (ids: number[]) => ReactNode;
  /** 弹窗一打开光标就放在搜索框；弹窗里还有别的要先填的（群名、考勤组名字）就不给 */
  focusSearch?: boolean;
  /** 夹在别的内容中间的矮一截（默认占半屏高） */
  compact?: boolean;
  /** 名单里的编号不是员工账号的编号：不去组织架构里查部门 */
  noOrg?: boolean;
  testId?: string;
};

export function StaffBrowser({ people: raw, value, onPick, picked, onToggle, max = Infinity, startDept = '', disabled, groupNote, focusSearch, compact, noOrg, testId }: StaffBrowserProps) {
  const staffOrg = useStaffOrg(!noOrg);
  const org = noOrg ? undefined : staffOrg;
  const people = useMemo(() => withOrg(raw ?? [], org), [raw, org]);
  const order = useMemo(() => org?.departments.map((d) => d.name) ?? [], [org]);
  const start = people.some((p) => p.department === startDept) ? startDept : '';
  const [q, setQ] = useState('');
  // null = 没动过，停在 startDept（名单晚一点取到也照样停过去）
  const [chosenDept, setDept] = useState<string | null>(null);
  const dept = chosenDept ?? start;
  const rail = useMemo(() => {
    const present = groupPeople(people, '', '', order).map((g) => g.department);
    return railDepartments(org?.departments ?? [], present, startDept);
  }, [people, org, order, startDept]);
  // 部门栏上写的人数跟着搜索变
  const counts = new Map(groupPeople(people, q, '').map((g) => [g.department, g.people.length]));
  const groups = groupPeople(people, q, dept, order);
  const hits = groups.flatMap((g) => g.people).filter((p) => !p.disabled);
  const on = new Set(picked);
  const full = on.size >= max;
  const tid = (suffix: string) => (testId ? `${testId}-${suffix}` : undefined);

  // 停在本部门是替人先选的：一开始搜就在全部人里找，免得搜别的部门的人搜不到
  const search = (next: string) => {
    if (next.trim() && !q.trim() && dept === start) setDept('');
    setQ(next.slice(0, 20));
  };
  const enter = () => {
    const only = hits.length === 1 ? hits[0]! : undefined;
    if (!only || disabled) return;
    if (onPick) return onPick(only.id);
    if (!on.has(only.id) && full) return;
    onToggle!([only.id], !on.has(only.id));
    setQ('');
  };

  const row = (p: Person) => {
    const isOn = picked ? on.has(p.id) : p.id === value;
    const text = (
      <>
        <span className="shrink-0 text-[14px] font-semibold text-ink">{p.name}</span>
        {(p.note || p.extra) && <span className="min-w-0 truncate text-[12.5px] text-ink-3">{[p.note, p.extra].filter(Boolean).join(' · ')}</span>}
      </>
    );
    // 一行自己就够 44 高，不用 .tap 往外扩：上下挨着的行外扩会盖住隔壁那行，也盖住自己的勾选框
    const look = cn('flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left', p.disabled ? 'opacity-55' : 'cursor-pointer hover:bg-paper-2', isOn && 'bg-yuzu/15');
    if (picked) {
      return (
        <label className={look}>
          <input
            type="checkbox"
            checked={isOn}
            disabled={disabled || p.disabled || (full && !isOn)}
            onChange={() => onToggle!([p.id], !isOn)}
            className="size-4 shrink-0 accent-pine"
            data-testid={tid(`opt-${p.id}`)}
          />
          {text}
        </label>
      );
    }
    return (
      <button type="button" disabled={disabled || p.disabled} onClick={() => onPick!(p.id)} aria-current={isOn ? 'true' : undefined} className={look} data-testid={tid(`opt-${p.id}`)}>
        {text}
        {isOn && <Check className="ml-auto size-4 shrink-0 text-pine" aria-label="已选" />}
      </button>
    );
  };

  const groupHead = (g: { department: string; people: Person[] }) => {
    const ids = g.people.filter((p) => !p.disabled).map((p) => p.id);
    const chosen = ids.filter((id) => on.has(id)).length;
    const all = ids.length > 0 && chosen === ids.length;
    return (
      <div className="sticky top-0 z-[1] flex items-center gap-3 bg-paper-2 px-4 py-1.5 text-[12.5px]">
        {picked && ids.length > 0 && max === Infinity && !disabled && (
          <GroupCheck
            checked={all}
            partial={chosen > 0 && !all}
            onChange={(next) => onToggle!(ids, next)}
            label={`${all ? '取消' : '全选'}${g.department}${q.trim() ? '（搜出来的）' : ''}`}
            testId={tid(`all-${g.department}`)}
          />
        )}
        <span className="min-w-0 truncate font-bold text-ink-2">{g.department}</span>
        <span className="num shrink-0 text-ink-3">{picked ? `已选 ${chosen}/${g.people.length}` : g.people.length}</span>
        {groupNote?.(ids)}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-4" aria-hidden />
        <Input
          value={q}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || composing(e)) return;
            e.preventDefault();
            enter();
          }}
          placeholder="搜姓名（拼音首字母也行）、部门或岗位"
          aria-label="搜员工"
          enterKeyHint="search"
          className="pl-9"
          data-autofocus={focusSearch || undefined}
          data-testid={tid('search')}
        />
      </div>
      <div className={cn(rail.length > 1 && 'gap-3 max-sm:space-y-3 sm:grid sm:grid-cols-[11.5rem_minmax(0,1fr)]')}>
        {rail.length > 1 && (
          <div
            className={cn('scroll-thin flex gap-1.5 overflow-auto overscroll-contain sm:flex-col sm:gap-0.5 sm:rounded-lg sm:border sm:border-line sm:p-1.5', compact ? 'sm:h-80' : 'sm:h-[50dvh]')}
            role="group"
            aria-label="按部门找"
          >
            {[{ name: '', depth: 0 }, ...rail].map((d) => (
              <button
                key={d.name || '全部'}
                ref={dept === d.name ? showSelf : undefined}
                type="button"
                onClick={() => setDept(d.name)}
                aria-pressed={dept === d.name}
                className={cn(
                  'tap relative h-8 shrink-0 rounded-full border px-3 text-[13px] sm:flex sm:h-9 sm:items-center sm:pointer-coarse:h-11 sm:justify-between sm:rounded-md sm:border-transparent sm:pl-(--indent) sm:text-left',
                  dept === d.name ? 'border-yuzu bg-yuzu font-semibold text-on-bright' : 'border-line-strong text-ink-2 hover:border-ink-4 sm:hover:bg-paper-2',
                )}
                style={{ '--indent': `${12 + d.depth * 14}px` } as React.CSSProperties}
                data-testid={tid(`dept-${d.name || '全部'}`)}
              >
                <span className="sm:min-w-0 sm:truncate">{d.name || '全部'}</span>
                <span className="num ml-1 text-[12px] opacity-80">{d.name ? (counts.get(d.name) ?? 0) : [...counts.values()].reduce((n, c) => n + c, 0)}</span>
              </button>
            ))}
          </div>
        )}
        <div
          className={cn('overflow-y-auto overscroll-contain rounded-lg border border-line', rail.length > 1 ? (compact ? 'h-80' : 'h-[50dvh]') : compact ? 'max-h-80' : 'max-h-[50dvh]')}
          data-testid={tid('list')}
        >
          {groups.map((g) => (
            <section key={g.department} className="border-b border-line last:border-b-0">
              {groupHead(g)}
              <ul>
                {g.people.map((p) => (
                  <li key={p.id}>{row(p)}</li>
                ))}
              </ul>
            </section>
          ))}
          {groups.length === 0 && (
            <p className="px-4 py-6 text-center text-[13px] text-ink-3">
              {!raw ? '员工名单还没取到' : !raw.length ? '这里还没有能选的员工' : `没有找到${q.trim() ? `「${q.trim()}」` : '员工'}`}
              {raw && (q || dept) && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-2"
                  onClick={() => {
                    setQ('');
                    setDept('');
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
