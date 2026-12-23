// 万能卡刷开锁柜「结果待确认」提醒与恢复面板（复用于 MasterTagsTab 面板/弹窗与 LockerDeskPage 右下区）
import { useEffect, useRef, useState } from 'react';
import { Hourglass, RefreshCw, RotateCcw } from 'lucide-react';
import { LOCKER_LOCK_KIND_LABELS } from '@shared/lockers';
import { onReconnect } from '../../lib/connection';
import { errorMessage } from '../../lib/api';
import { cn, formatDateTime } from '../../lib/utils';
import { canReplayMasterSwipe, lookupMasterSwipe, masterSwipePending, replayMasterSwipe, type MasterSwipePending } from './masterSwipePending';

export interface MasterPendingNotice {
  tone: 'success' | 'info' | 'error';
  title: string;
  body?: string;
}

export function MasterSwipePendingBanner({
  list,
  staffId,
  canManage,
  compact = false,
  onSettled,
  onMessage,
}: {
  list: MasterSwipePending[];
  staffId: number;
  canManage: boolean;
  compact?: boolean;
  onSettled: () => void;
  onMessage: (m: MasterPendingNotice) => void;
}) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const autoChecked = useRef(new Set<string>());
  const latest = useRef({ onSettled, onMessage });
  latest.current = { onSettled, onMessage };

  // 挂载、新增待确认或断网重连时，自动静默按原 eventKey 查回服务端结果
  useEffect(() => {
    if (!list.length) return;
    const probe = () => {
      for (const item of list) {
        if (autoChecked.current.has(item.eventKey)) continue;
        autoChecked.current.add(item.eventKey);
        lookupMasterSwipe(item.eventKey)
          .then((res) => {
            if (res.found && res.state === 'settled') {
              latest.current.onSettled();
              latest.current.onMessage({
                tone: res.result.opened ? 'success' : res.result.uncertain ? 'info' : 'error',
                title: `已查回：万能卡 ${item.masterLabel} 开柜 ${item.lockerCode}`,
                body: res.result.message,
              });
            }
          })
          .catch(() => {
            autoChecked.current.delete(item.eventKey);
          });
      }
    };
    probe();
    const off = onReconnect(() => {
      autoChecked.current.clear();
      probe();
    });
    return off;
  }, [list]);

  if (!list.length) return null;

  const doLookup = async (item: MasterSwipePending) => {
    setBusyKey(item.eventKey);
    try {
      const res = await lookupMasterSwipe(item.eventKey);
      if (!res.found) {
        onMessage({
          tone: 'info',
          title: `尚未查到：${item.lockerCode}（操作编号已保留）`,
          body: '服务端未查到该操作编号，不能断定未生效（请求可能未送达或仍在途）；可点「原样重提」复用同一编号重发，或到柜前确认后点「已核对」',
        });
        return;
      }
      if (res.state === 'settled') {
        onSettled();
        onMessage({
          tone: res.result.opened ? 'success' : res.result.uncertain ? 'info' : 'error',
          title: `已查回：万能卡 ${item.masterLabel} 开柜 ${item.lockerCode}`,
          body: res.result.message,
        });
        return;
      }
      onSettled();
      onMessage({
        tone: 'info',
        title: res.state === 'in_progress' ? `仍在下发柜锁：${item.lockerCode}` : `结果仍待确认：${item.lockerCode}`,
        body: res.result.message,
      });
    } catch (e) {
      onMessage({ tone: 'error', title: `查回失败：${item.lockerCode}`, body: errorMessage(e) });
    } finally {
      setBusyKey(null);
    }
  };

  const doReplay = async (item: MasterSwipePending) => {
    setBusyKey(item.eventKey);
    try {
      const res = await replayMasterSwipe(item, { staffId, canManage });
      if (res.outcome === 'settled') {
        onSettled();
        onMessage({
          tone: res.result.opened ? 'success' : res.result.uncertain ? 'info' : 'error',
          title: `原样重提完成：${item.lockerCode}`,
          body: res.result.message,
        });
      } else {
        onMessage({ tone: 'info', title: `重提结果待确认：${item.lockerCode}`, body: res.message });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const doDismiss = (item: MasterSwipePending) => {
    masterSwipePending.remove(item.eventKey);
    onMessage({
      tone: 'info',
      title: `已核对：万能卡 ${item.masterLabel} 开柜 ${item.lockerCode}`,
      body: '已移除本机待确认提醒（如需复查可核对下方独立操作日志）',
    });
  };

  return (
    <div
      role="status"
      className={cn('rounded-[14px] border border-yuzu bg-yuzu-soft/40 text-ink', compact ? 'px-3.5 py-2.5 text-[12.5px]' : 'p-4 text-[13px]')}
      data-testid="master-swipe-pending-banner"
    >
      <div className="flex items-center gap-2 font-bold text-yuzu-deep">
        <Hourglass className="size-4 shrink-0" />
        <span>{list.length} 笔万能卡开柜结果待确认（已保留原操作编号，处理前请勿另起新单）</span>
      </div>
      <div className="mt-2 space-y-2">
        {list.map((item) => {
          const busy = busyKey === item.eventKey;
          const replayable = canReplayMasterSwipe(item, { staffId, canManage });
          return (
            <div key={item.eventKey} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-yuzu/50 bg-card px-3 py-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 font-semibold text-ink">
                  <span className="num">{item.masterLabel}</span>
                  <span>→</span>
                  <span className="num font-bold">
                    {LOCKER_LOCK_KIND_LABELS[item.lockerKind]} {item.lockerCode}
                  </span>
                </div>
                <div className="mt-0.5 text-[12px] text-ink-3">
                  {item.reason || '万能卡刷开锁柜'} · 经办 {item.staffName} · {formatDateTime(item.at)}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void doLookup(item)}
                  className="tap relative inline-flex h-8 items-center gap-1 rounded-full border border-line bg-paper px-3 text-[12px] font-semibold text-ink hover:border-line-strong disabled:opacity-50"
                  data-testid="master-pending-lookup"
                >
                  <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />
                  查回结果
                </button>
                {replayable && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void doReplay(item)}
                    className="tap relative inline-flex h-8 items-center gap-1 rounded-full bg-pine px-3 text-[12px] font-semibold text-paper hover:bg-pine-hover disabled:opacity-50"
                    data-testid="master-pending-retry"
                  >
                    <RotateCcw className="size-3.5" />
                    原样重提
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => doDismiss(item)}
                  className="tap relative inline-flex h-8 items-center rounded-full border border-line px-2.5 text-[12px] font-semibold text-ink-2 hover:border-line-strong disabled:opacity-50"
                  data-testid="master-pending-dismiss"
                >
                  已核对
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
