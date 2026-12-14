// 设备绑房间（店主 2026-12-14《技师板块包房终端需求》，docs/ROOM_TERMINAL.md 第 2 节）：全店一个终端号，每台设备用它登录后在这里
// ① 选房型（房态中心的房型，没归到房型的按业态）② 选房号 ③ 确认「这台设备属于哪一间」。
// 一间房同时只有一台终端：选到已有终端的房间，确认框里写明「换成这台、原来那台解绑」。绑定要在用终端号登录后几分钟内做，
// 登录久了（谁都可能碰到这台设备）要重新登录。绑定带这台设备新生成的钥匙做编号：先存进本机再发，没收到结果的只能原样重提。

import { useCallback, useEffect, useState } from 'react';
import { DoorOpen, LogOut, RefreshCw, TriangleAlert } from 'lucide-react';
import { BIND_LOGIN_MINUTES, type TerminalBindOptions, type TerminalBindRoom, type TerminalView } from '@shared/room-terminal';
import { api, errorMessage, isRejected, UncertainError } from '../../lib/api';
import type { LocalOp } from '../../lib/localOps';
import { useServerNow } from '../../lib/serverClock';
import { cn, relativeTime } from '../../lib/utils';
import { Badge, Button, Notice, Spinner } from '../../components/ui';
import { Dialog } from '../../components/Overlay';
import { bindOp, bindOpLabel, bindOps } from './terminalOps';

const relogin = () => void api.post('/api/auth/logout').finally(() => window.location.assign('/login'));

const BLOCKED_TEXT = {
  not_terminal_account: '这个账号不是终端号，不能绑设备：请退出，用终端号（后台「员工」里岗位是「包房终端」的账号）登录。',
  relogin: `绑房间要在用终端号登录以后 ${BIND_LOGIN_MINUTES} 分钟内做：请点「重新登录」，用终端号登录后再选房型、房号。`,
  legacy: '这个账号以前在后台按账号绑着一间房：请店长先在「技师 → 包房终端」里解绑那一行，再在设备上绑。',
} as const;

export function BindPanel({
  staffId,
  currentSpaceId,
  onBound,
  onCancel,
}: {
  staffId: number;
  /** 这台设备现在绑的房间（换房间时）；没绑为 null */
  currentSpaceId: number | null;
  onBound: (v: TerminalView) => void;
  /** 换房间时可以不换了；没绑房间的设备没有 */
  onCancel?: () => void;
}) {
  const [options, setOptions] = useState<TerminalBindOptions | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [typeKey, setTypeKey] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ room: TerminalBindRoom; typeLabel: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'warning'; text: string } | null>(null);
  const pending = bindOps.useOps().filter((o) => o.staffId === staffId);
  const now = useServerNow(options?.serverTime, 1000);

  const load = useCallback(async () => {
    try {
      setOptions(await api.get<TerminalBindOptions>('/api/room-terminal/rooms'));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const types = options?.types ?? [];
  const active = types.find((t) => t.key === typeKey) ?? types.find((t) => t.rooms.some((r) => r.id === currentSpaceId)) ?? types[0] ?? null;
  const roomLabelOf = (spaceId: number) => types.flatMap((t) => t.rooms).find((r) => r.id === spaceId)?.label ?? `房间 #${spaceId}`;

  // 登录后还剩多久能绑（服务器时间）；到点按「要重新登录」显示
  const deadline = options?.device.bindSecondsLeft != null ? Date.parse(options.serverTime) + options.device.bindSecondsLeft * 1000 : null;
  const left = deadline === null ? 0 : deadline - now;
  const blocked = options ? (options.device.blocked ?? (left <= 0 ? 'relogin' : null)) : null;

  /** 发一次（新的或原样重提）：成功就是绑好了；被拒绝写原因（房间刚被别的设备绑了就重取房号）；没收到结果的留在上面原样重提 */
  const send = async (op: Omit<LocalOp, 'createdAt'>) => {
    setBusy(true);
    setNotice(null);
    try {
      const v = await bindOps.send<TerminalView>(op);
      setPicked(null);
      onBound(v);
    } catch (e) {
      if (e instanceof UncertainError) setNotice({ tone: 'warning', text: '绑定没收到结果，已记在上方：请原样重新提交核对（同一台设备、同一间房，不会绑两次）' });
      else setNotice({ tone: 'error', text: errorMessage(e) });
      if (isRejected(e)) {
        setPicked(null);
        void load();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4 xl:p-6" data-testid="rt-bind">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h1 className="flex items-center gap-2 text-[18px] font-bold">
            <DoorOpen className="size-5 text-pine" aria-hidden />
            {currentSpaceId === null ? '这台设备属于哪一间？' : '把这台设备换到哪一间？'}
          </h1>
          <p className="mt-1 text-[13px] text-ink-3">
            终端号 {options?.device.account ?? '…'} · 先选房型，再选房号，确认后这台设备只能看、只能操作那一间。
            {options?.device.canBind && left > 0 && <span className="num">（登录后还能绑 {Math.ceil(left / 60_000)} 分钟）</span>}
          </p>
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" aria-hidden />} onClick={() => void load()}>
            刷新房间
          </Button>
          {onCancel && pending.length === 0 && (
            <Button size="sm" variant="secondary" onClick={onCancel} data-testid="rt-bind-cancel">
              不换了
            </Button>
          )}
        </div>
      </div>

      {pending.length > 0 && (
        <div className="rounded-lg border border-ember/40 bg-ember-soft px-4 py-3" data-testid="rt-bind-pending">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-ember-deep">
            <TriangleAlert className="size-4" aria-hidden />
            上次绑定没收到结果：请原样重新提交核对，确认以前不能再绑别的房间
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {pending.map((o) => {
              const b = o.body as { spaceId: number };
              return (
                <li key={o.key}>
                  <Button size="sm" variant="secondary" loading={busy} onClick={() => void send(o)} data-testid="rt-bind-retry">
                    {bindOpLabel(o) ? `重新提交：绑到 ${roomLabelOf(b.spaceId)}` : '重新提交'}
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {notice && (
        <Notice tone={notice.tone} data-testid="rt-bind-notice">
          {notice.text}
        </Notice>
      )}

      {!options ? (
        <div className="grid flex-1 place-items-center">
          {loadError ? (
            <Notice tone="error" title="没取到房间">
              {loadError}
            </Notice>
          ) : (
            <Spinner className="size-6" />
          )}
        </div>
      ) : blocked ? (
        <Notice tone="warning" title="现在还不能绑" data-testid={`rt-bind-blocked-${blocked}`}>
          <p>{BLOCKED_TEXT[blocked]}</p>
          {blocked !== 'legacy' && (
            <Button className="mt-3" variant="primary" icon={<LogOut className="size-4" aria-hidden />} onClick={relogin} data-testid="rt-bind-relogin">
              {blocked === 'relogin' ? '重新登录' : '退出登录'}
            </Button>
          )}
        </Notice>
      ) : types.length === 0 ? (
        <Notice tone="info" title="没有可绑的房间">
          本店还没有在用的技师服务房间（按摩、足浴、SPA 等）：请店长先在房态中心的房型台账里建好房间。
        </Notice>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[200px_minmax(0,1fr)] gap-4 xl:grid-cols-[240px_minmax(0,1fr)]">
          <section aria-labelledby="rt-bind-types" className="min-h-0 overflow-y-auto overscroll-contain">
            <h2 id="rt-bind-types" className="mb-2 text-[13px] font-semibold text-ink-3">
              ① 房型
            </h2>
            <ul className="space-y-1.5">
              {types.map((t) => (
                <li key={t.key}>
                  <button
                    type="button"
                    onClick={() => setTypeKey(t.key)}
                    aria-pressed={active?.key === t.key}
                    className={cn(
                      'flex min-h-11 w-full items-center justify-between gap-2 rounded-md border px-3 text-left text-[14px] font-semibold transition-colors',
                      active?.key === t.key ? 'border-pine bg-pine-tint text-pine' : 'border-line-strong bg-card text-ink-2 hover:border-ink-3',
                    )}
                    data-testid={`rt-bind-type-${t.key}`}
                  >
                    <span className="min-w-0 truncate" title={t.label}>
                      {t.label}
                    </span>
                    <span className="num shrink-0 text-[12px] font-normal text-ink-3">{t.rooms.length} 间</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="rt-bind-rooms" className="min-h-0 overflow-y-auto overscroll-contain">
            <h2 id="rt-bind-rooms" className="mb-2 text-[13px] font-semibold text-ink-3">
              ② 房号{active ? `（${active.label}）` : ''}
            </h2>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
              {(active?.rooms ?? []).map((r) => {
                const mine = r.id === currentSpaceId;
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      disabled={mine || busy || pending.length > 0}
                      onClick={() => active && setPicked({ room: r, typeLabel: active.label })}
                      className={cn(
                        'flex min-h-16 w-full flex-col items-start justify-center gap-1 rounded-md border px-3 py-2 text-left transition-colors',
                        mine ? 'border-pine bg-pine-tint' : 'border-line-strong bg-card hover:border-ink-3',
                      )}
                      data-testid={`rt-bind-room-${r.code}`}
                    >
                      <span className="max-w-full text-[15px] font-bold [overflow-wrap:anywhere]">{r.label}</span>
                      <span className="flex flex-wrap items-center gap-1.5 text-[12px] text-ink-3">
                        {r.floorCode}
                        {mine ? (
                          <Badge tone="pine">这台设备现在绑的</Badge>
                        ) : r.taken ? (
                          <Badge tone={r.taken.online ? 'yuzu' : 'neutral'}>{r.taken.online ? '已有终端 · 在线' : '已有终端 · 离线'}</Badge>
                        ) : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      )}

      <Dialog
        open={picked !== null}
        onClose={() => !busy && setPicked(null)}
        title="③ 确认这台设备属于哪一间"
        description="确认以后这台设备只能看、只能操作这一间房"
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setPicked(null)}>
              重新选
            </Button>
            <Button variant="primary" loading={busy} onClick={() => picked && void send(bindOp(picked.room.id, picked.room.taken !== null, staffId))} data-testid="rt-bind-confirm">
              {picked?.room.taken ? `换成这台：${picked.room.label}` : `绑到 ${picked?.room.label ?? ''}`}
            </Button>
          </>
        }
      >
        {picked && (
          <div className="space-y-3">
            <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[14px]" data-testid="rt-bind-summary">
              <dt className="text-ink-3">房型</dt>
              <dd className="font-semibold">{picked.typeLabel}</dd>
              <dt className="text-ink-3">房号</dt>
              <dd className="text-[18px] font-bold">{picked.room.label}</dd>
              <dt className="text-ink-3">楼层</dt>
              <dd>{picked.room.floorCode}</dd>
            </dl>
            {picked.room.taken && (
              <Notice tone="warning" title="这间房已经有一台终端">
                {picked.room.taken.online ? '那台现在在线' : `那台离线了${picked.room.taken.lastSeenAt ? `（最近在线 ${relativeTime(picked.room.taken.lastSeenAt)}）` : ''}`}
                ：确认以后换成这台，原来那台解绑、什么都看不到。
              </Notice>
            )}
          </div>
        )}
      </Dialog>
    </div>
  );
}
