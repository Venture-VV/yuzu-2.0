// 正在操作标签（防并发 BK12）的两种样子：打开一张手牌（一桌）时写全的一句，和列表、桌台上的小标记。
// 只给员工看：客人屏幕、平板点餐页不挂。只提醒，不挡任何操作。
import { presenceShort, presenceText, presenceWho, type DeskAction, type DeskPresence } from '@shared/desk-presence';
import { usePresenceOthers } from '../../lib/deskPresence';
import { cn } from '../../lib/utils';

type Target = { visitIds?: readonly number[]; sessionIds?: readonly number[] };
const hits = (p: DeskPresence, t: Target) => p.visitIds.some((id) => t.visitIds?.includes(id)) || p.sessionIds.some((id) => t.sessionIds?.includes(id));
const TONE: Record<DeskAction, string> = { settle: 'bg-yuzu-soft text-yuzu-deep', add: 'bg-lake-soft text-lake', plan: 'bg-lake-soft text-lake', view: 'bg-paper-3 font-medium text-ink-2' };
const RANK: Record<DeskAction, number> = { settle: 0, add: 1, plan: 2, view: 3 };
/** 正在结账的排前面，只是打开着的排最后（BK28）；同一处又打开又在加单的只写加单 */
const order = (list: DeskPresence[]) =>
  list.filter((p) => p.action !== 'view' || !list.some((x) => x.action !== 'view' && presenceWho(x) === presenceWho(p))).sort((a, b) => RANK[a.action] - RANK[b.action] || a.id - b.id);

/** 「小王 · 收银台1 正在给 A12 结账」：换到另一张手牌、另一桌时马上重新问一次。codeOf 给了就写是哪几张（同组几张一起结时） */
export function DeskPresenceNote({ visitIds, sessionIds, codeOf, className }: Target & { codeOf?: (id: number) => string; className?: string }) {
  const all = usePresenceOthers(`${visitIds?.join() ?? ''}/${sessionIds?.join() ?? ''}`);
  const list = order(all.filter((p) => hits(p, { visitIds, sessionIds })));
  if (!list.length) return null;
  const textOf = (p: DeskPresence) => {
    const codes = codeOf
      ? p.visitIds
          .filter((id) => visitIds?.includes(id))
          .map(codeOf)
          .filter(Boolean)
      : [];
    if (!codes.length) return presenceText(p);
    return presenceText(p, codes.length > 3 ? ` ${codes.slice(0, 3).join('、')} 等 ${codes.length} 张` : ` ${codes.join('、')} `);
  };
  return (
    <span className={cn('flex min-w-0 flex-wrap gap-1.5', className)} role="status" data-testid="desk-presence">
      {list.slice(0, 3).map((p) => (
        <span key={p.id} title={textOf(p)} className={cn('min-w-0 truncate rounded-full px-2.5 py-1 text-[12.5px] font-bold', TONE[p.action])} data-action={p.action}>
          {textOf(p)}
        </span>
      ))}
    </span>
  );
}

/** 列表、桌台上的小标记：「小王 结账中」；没有人在做就画 children（原来那一行字），只是打开着的加在它后面 */
export function DeskPresenceMark({ visitIds, sessionIds, className, children = null }: Target & { className?: string; children?: React.ReactNode }) {
  const p = order(usePresenceOthers().filter((x) => hits(x, { visitIds, sessionIds })))[0];
  if (!p) return children;
  const mark = (
    <span title={presenceText(p)} className={cn('max-w-full truncate rounded-sm px-1 text-[12px] font-bold', TONE[p.action], className)} data-testid="desk-presence-mark" data-action={p.action}>
      {presenceShort(p)}
    </span>
  );
  return p.action === 'view' ? (
    <>
      {children}
      {mark}
    </>
  ) : (
    mark
  );
}
