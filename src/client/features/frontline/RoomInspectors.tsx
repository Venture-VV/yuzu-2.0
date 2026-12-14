/**
 * 查房员（店主 2026-12-14，docs/CRM_ROOM_FLOW.md 第 49 节）：主管从当天在班的康美部员工里点几位当今天的查房员，
 * 待清的技师房、床位只派给他们——选中那间输 qs 手动指派只在查房员里选，「一键分配」按床位均匀分。
 * 这里是页头「查房」打开的窗口（店主 2026-12-14：不在房态页上常驻占一行，点入口弹窗看）：最上面是还没派查房员的待清房和「一键分配」，
 * 下面列本店康美部的员工、在不在班、今天查完几间（几床）、手上几间，勾上的就是今天的查房员。
 * 每次保存带一个操作编号（R14 结果待确认）：发之前把编号与原请求存进本机浏览器并读回核对，存不下就不发；
 * 没收到回应（断网、超时、服务器出错）的留着，勾选锁住、按钮变「再试一次」原样重提同一个编号——关掉窗口、刷新页面回来照样在；
 * 服务端同编号只返回、不再改，所以不会把别人后来改的名单改回去。成功或明确被拒绝才删；别的营业日留下的不再提交，直接删。
 * 本机存储谁都能改（R15）：读回来的只认封闭格式（编号是 UUID、营业日、员工编号去重且不超过 30 个、没有别的字段），
 * 还得是本人（当前登录的员工）在本店存的才列、才重提；地址固定、请求按这几个字段重新拼，不照存着的原样发。
 */
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { inspectorLoadText, MAX_INSPECTORS, type InspectorBoard } from '@shared/room-center-1211';
import { api, isRejected } from '../../lib/api';
import { useSession } from '../../lib/session';
import { cn, uuid } from '../../lib/utils';
import { Dialog } from '../../components/Overlay';
import { Badge, Button, Notice } from '../../components/ui';

const KEY = ['room-inspectors'] as const;
const PATH = '/api/room-center/inspectors';
const fetchBoard = () => api.get<InspectorBoard>(PATH);

/** 结果待确认的那一次保存：谁、哪家店、哪个营业日、操作编号、原请求 */
interface InspectorsPending {
  clientKey: string;
  staffId: number;
  storeId: number;
  date: string;
  staffIds: number[];
  seen: number[];
}
const PENDING_FIELDS = ['clientKey', 'date', 'seen', 'staffId', 'staffIds', 'storeId'].join();
const PENDING_KEY = 'yuzu.roomInspectors.pending.v1';
const PENDING_STORE_FAILED = '本机浏览器存不下「结果待确认」的记录（存储空间已满或被禁用），为防止断网后把名单改错，这次没有保存。请联系店主清理浏览器数据，或换一台电脑。';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const posId = (x: unknown) => Number.isSafeInteger(x) && (x as number) > 0;
const ids = (v: unknown) => Array.isArray(v) && v.length <= MAX_INSPECTORS && v.every(posId) && new Set(v).size === v.length;

/** 本机记着的那一次：格式不对、不是本人在本店存的，一律不认（不列、不发） */
function readPending(staffId: number, storeId: number): InspectorsPending | null {
  try {
    const v = JSON.parse(localStorage.getItem(PENDING_KEY) ?? 'null') as Record<string, unknown> | null;
    if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).sort().join() !== PENDING_FIELDS) return null;
    const ok =
      typeof v.clientKey === 'string' &&
      UUID.test(v.clientKey) &&
      typeof v.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(v.date) &&
      v.staffId === staffId &&
      v.storeId === storeId &&
      ids(v.staffIds) &&
      ids(v.seen);
    return ok ? (v as unknown as InspectorsPending) : null;
  } catch {
    return null;
  }
}

/** 存进本机并读回核对；存不下返回 false */
function writePending(p: InspectorsPending | null): boolean {
  const raw = p ? JSON.stringify(p) : null;
  try {
    if (raw === null) localStorage.removeItem(PENDING_KEY);
    else localStorage.setItem(PENDING_KEY, raw);
    return localStorage.getItem(PENDING_KEY) === raw;
  } catch {
    return false;
  }
}

const UNSURE = '没连上，不知道设没设好：点「再试一次」按那次的勾选原样核对一次（设过的不会重复设，也不会盖掉别人后来的改动）';

/** 设查房员、指派、一键分配以后：各处的查房员名单都重新取 */
export function useRefreshInspectors() {
  const qc = useQueryClient();
  return () => void qc.invalidateQueries({ queryKey: KEY });
}

/** 一键分配的结果，写在窗口里 */
export interface AutoOutcome {
  ok: boolean;
  title: string;
  detail?: string;
}

export function InspectorsDialog({
  waiting,
  autoBusy,
  onAuto,
  onClose,
  onSaved,
}: {
  /** 还没派查房员的待清房（房号） */
  waiting: string[];
  autoBusy: boolean;
  onAuto: () => Promise<AutoOutcome | null>;
  onClose: () => void;
  onSaved: (b: InspectorBoard) => void;
}) {
  const q = useQuery({ queryKey: [...KEY, 'dialog'], queryFn: fetchBoard, refetchOnMount: 'always' });
  const session = useSession();
  const me = session.staff.id;
  const storeId = session.store.id;
  const refresh = useRefreshInspectors();
  const [picked, setPicked] = useState<Set<number> | null>(null);
  const [busy, setBusy] = useState(false);
  // 结果不确定的那一次提交（本机记着的）：原样留着，再点就用同一个操作编号重提
  const [pending, setPending] = useState<InspectorsPending | null>(() => readPending(me, storeId));
  const [problem, setProblem] = useState<string | null>(() => (pending ? UNSURE : null));
  const [autoNote, setAutoNote] = useState<AutoOutcome | null>(null);
  const b = q.data;
  const stale = !!(b && pending && pending.date !== b.date);
  useEffect(() => {
    // 别的营业日留下的：那天的名单已经不用了，不再提交
    if (!stale) return;
    writePending(null);
    setPending(null);
    setProblem(null);
  }, [stale]);
  const seen = b ? b.staff.filter((s) => s.inspector).map((s) => s.id) : [];
  const on = pending ? new Set(pending.staffIds) : (picked ?? new Set(seen));
  const toggle = (id: number, yes: boolean) => setPicked(new Set([...on].filter((x) => x !== id).concat(yes ? [id] : [])));
  const changed = on.size !== seen.length || seen.some((id) => !on.has(id));
  // 一键分配按库里存着的名单分：勾了没保存的、结果待确认的先保存
  const autoBlock = !b ? '正在取查房员…' : pending ? '上次保存还没确认：先点「再试一次」' : changed ? '勾选改了还没保存：先保存查房员' : !seen.length ? '今天还没设查房员：先在下面勾上、保存' : null;
  const auto = async () => {
    setAutoNote(null);
    setAutoNote(await onAuto());
  };
  const save = async () => {
    if (!b || busy || stale) return;
    const req = pending ?? { clientKey: uuid(), staffId: me, storeId, date: b.date, staffIds: [...on], seen };
    // 发之前存进本机并读回核对：存不下就不发（回应丢了以后找不回原编号）
    if (!pending && !writePending(req)) {
      setProblem(PENDING_STORE_FAILED);
      return;
    }
    setPending(req);
    setBusy(true);
    setProblem(null);
    try {
      const r = await api.post<InspectorBoard>(PATH, { clientKey: req.clientKey, staffIds: req.staffIds, seen: req.seen });
      writePending(null);
      setPending(null);
      refresh();
      onSaved(r);
    } catch (e) {
      if (!isRejected(e)) {
        setProblem(UNSURE);
        return;
      }
      writePending(null);
      setPending(null);
      if (e.code === 'INSPECTORS_CHANGED') {
        // 别人刚改过：显示库里现在的名单，再勾一遍
        setPicked(null);
        void q.refetch();
      }
      setProblem(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      width="max-w-xl"
      title="查房"
      description={b ? `${b.date} 营业日 · 勾上的是今天的查房员；待清的技师房、床位只派给他们，一键分配按床位均匀分` : '正在取本店康美部的员工…'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            关闭
          </Button>
          <Button loading={busy} disabled={!b || on.size > MAX_INSPECTORS} onClick={() => void save()} data-testid="insp-save">
            {pending && !busy ? '再试一次' : `保存（${on.size} 位）`}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-2" data-testid="inspectors-dialog">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[10px] border border-line bg-paper-2 px-3 py-2" data-testid="insp-waiting">
          <span className="min-w-0 flex-1 text-[13px] text-ink-2">
            {waiting.length ? (
              <>
                <b className="num text-ink">待清 {waiting.length} 间</b>还没派查房员：{waiting.slice(0, 12).join('、')}
                {waiting.length > 12 ? ' 等' : ''}
              </>
            ) : (
              '待清的房间都有人在查了'
            )}
          </span>
          <Button size="sm" loading={autoBusy} disabled={!waiting.length || !!autoBlock} onClick={() => void auto()} data-testid="room-clean-auto">
            一键分配
          </Button>
          {waiting.length > 0 && autoBlock && <span className="w-full text-[12px] text-ink-3">{autoBlock}</span>}
        </div>
        {autoNote && (
          <Notice tone={autoNote.ok ? 'success' : 'error'} title={autoNote.title} data-testid="insp-auto-note">
            {autoNote.detail}
          </Notice>
        )}
        {problem && <Notice tone="error" title={problem} />}
        {q.isError && <Notice tone="error" title="康美部的员工没取到：关掉再开一次" />}
        {b && b.staff.length === 0 && (
          <Notice tone="info" title="本店还没有康美部的员工">
            在「员工」里把岗位设成康美部（康美部负责人 / 康美部员工），或给账号加「康美部」职责，就会列在这里。
          </Notice>
        )}
        {b && !b.attendance && b.staff.length > 0 && <p className="text-[12.5px] text-ink-3">这家店最近没有考勤记录，康美部的员工都按在班算。</p>}
        {b?.staff.map((s) => {
          const yes = on.has(s.id);
          return (
            <label
              key={s.id}
              className={cn(
                'tap relative flex cursor-pointer touch-manipulation items-center gap-3 rounded-[10px] border px-3 py-2 transition-colors select-none',
                yes ? 'border-pine bg-pine-soft' : 'border-line bg-card hover:border-pine',
              )}
              data-testid={`insp-row-${s.id}`}
            >
              <input
                type="checkbox"
                className="size-4 accent-[var(--color-pine)]"
                checked={yes}
                disabled={!!pending}
                onChange={(e) => toggle(s.id, e.target.checked)}
                data-testid={`insp-check-${s.id}`}
              />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex flex-wrap items-center gap-1.5 text-[14px] font-semibold text-ink">
                  {s.name}
                  <span className="text-[12px] font-normal text-ink-3">{s.username}</span>
                  {b.attendance && !s.onDuty && <Badge tone="clay">没打上班卡</Badge>}
                  {s.inspector && <Badge tone="pine">今天的查房员</Badge>}
                </span>
                <span className="num text-[12.5px] text-ink-2">{inspectorLoadText(s)}</span>
              </span>
            </label>
          );
        })}
        {on.size > MAX_INSPECTORS && <Notice tone="error" title={`查房员最多 ${MAX_INSPECTORS} 位`} />}
      </div>
    </Dialog>
  );
}
