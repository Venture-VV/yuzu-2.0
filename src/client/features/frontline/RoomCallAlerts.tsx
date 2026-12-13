// 包房呼叫弹窗（第一份技师需求第 2 条，店主 2026-12-13，docs/TECH_1213.md 第 3 节）：包房终端「呼叫服务顾问」后，
// 康美养生房态页右上角 0.5 秒内弹出「××房呼叫服务顾问」，只能人工关闭、不自动消失。
// 长轮询 /api/room-terminals/calls/live：服务端有新呼叫当场唤醒（同一进程），另外每 2 秒自查一次（TO3）。
// 「关闭」只关这一台电脑上的这一条（记在本机，刷新也不再弹）；「响应」是告诉包房「有人来了」，别的电脑上的弹窗跟着写「已由 ×× 响应」（TO4）。
import { useEffect, useRef, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import { callAlertText, LIVE_CALL_WAIT_SECONDS, SERVICE_CALL_STATUS_LABELS, type ServiceCall, type ServiceCallLive } from '@shared/room-terminal';
import { api, errorMessage } from '../../lib/api';
import { createLocalList } from '../../lib/localList';
import { useCan } from '../../lib/session';
import { cn, formatTime } from '../../lib/utils';
import { Button } from '../../components/ui';
import { useToast } from '../../components/Toast';

const dismissed = createLocalList<number>('yuzu.roomCallDismissed', (v): v is number => Number.isInteger(v));
const KEEP_DISMISSED = 300;
const RETRY_MS = 3_000;

/** 长轮询拿呼叫：版本变了才回来；断网、出错 3 秒后再连 */
function useLiveCalls(): ServiceCall[] {
  const [calls, setCalls] = useState<ServiceCall[]>([]);
  useEffect(() => {
    let alive = true;
    let since = '';
    void (async () => {
      while (alive) {
        try {
          const q = since ? `?wait=1&since=${encodeURIComponent(since)}` : '?wait=0';
          const live = await api.get<ServiceCallLive>(`/api/room-terminals/calls/live${q}`, { timeoutMs: (LIVE_CALL_WAIT_SECONDS + 15) * 1000 });
          if (!alive) return;
          since = live.version;
          setCalls(live.calls);
        } catch {
          if (!alive) return;
          since = '';
          await new Promise((r) => setTimeout(r, RETRY_MS));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  return calls;
}

export function RoomCallAlerts() {
  const can = useCan();
  const toast = useToast();
  const calls = useLiveCalls();
  const closed = dismissed.useAll();
  // 弹出来过的：之后被别人响应、办完也留着，直到这台电脑上有人点「关闭」
  const shown = useRef(new Set<number>());
  const [busy, setBusy] = useState<number | null>(null);
  const canAck = can('technician.dispatch') || can('frontdesk.operate') || can('room.operate');

  const visible = calls.filter((c) => !closed.includes(c.id) && (c.status === 'pending' || c.status === 'acked' || shown.current.has(c.id)));
  for (const c of visible) shown.current.add(c.id);
  if (!visible.length) return null;

  const close = (id: number) => {
    const next = [...dismissed.readAll().filter((x) => x !== id), id].slice(-KEEP_DISMISSED);
    if (!dismissed.persist(next)) toast({ tone: 'error', title: '这台电脑记不下「已关闭」', body: '弹窗先关掉了，刷新页面会再弹出来' });
    shown.current.delete(id);
  };
  const ack = async (id: number) => {
    setBusy(id);
    try {
      await api.post(`/api/room-terminals/calls/${id}/ack`, {});
    } catch (e) {
      toast({ tone: 'error', title: '没响应上', body: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed top-3 right-3 z-[55] flex max-h-[calc(100dvh-24px)] w-[min(340px,calc(100vw-24px))] flex-col gap-2 overflow-y-auto print:hidden"
      role="alert"
      aria-live="assertive"
      data-testid="room-call-alerts"
    >
      {[...visible].reverse().map((c) => (
        <div
          key={c.id}
          className={cn('flex animate-toast-in gap-3 rounded-lg border bg-card px-4 py-3 shadow-pop', c.status === 'pending' ? 'border-clay/50' : 'border-line')}
          data-testid={`room-call-alert-${c.id}`}
        >
          <BellRing className={cn('mt-0.5 size-[18px] shrink-0', c.status === 'pending' ? 'text-clay' : 'text-ink-3')} aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-[16px] font-bold">{callAlertText(c.roomCode)}</p>
            <p className="mt-0.5 text-[12.5px] text-ink-3">
              {formatTime(c.createdAt)}
              {c.note && ` · ${c.note}`}
            </p>
            {c.status !== 'pending' && (
              <p className="mt-0.5 text-[13px] text-ink-2" data-testid="room-call-alert-state">
                {c.status === 'acked' && c.ackedByName ? `已由 ${c.ackedByName} 响应` : SERVICE_CALL_STATUS_LABELS[c.status]}
              </p>
            )}
            {c.status === 'pending' && canAck && (
              <Button size="sm" variant="primary" className="mt-2" loading={busy === c.id} onClick={() => void ack(c.id)} data-testid="room-call-ack">
                响应
              </Button>
            )}
          </div>
          <button
            type="button"
            className="tap relative -mt-1 -mr-1 self-start rounded p-1 text-ink-3 hover:bg-ink/6 hover:text-ink"
            aria-label="关闭"
            onClick={() => close(c.id)}
            data-testid="room-call-close"
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
