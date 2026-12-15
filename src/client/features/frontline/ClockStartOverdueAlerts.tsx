// 钟房右上角弹窗提醒（2026-12-15《技师需求开发》需求 3）：
// 技师手机端接单满 10 分钟仍未在对应包房终端起钟时，在钟房页面右上角持续弹出红色告警卡片，
// 同步标红钟房技师牌并记入钟房日志；只能人工关闭（按钟单编号记在本机，刷新不重弹；新超时钟单会立即弹出）。

import { AlertTriangle, X } from 'lucide-react';
import type { ClockStartOverdueAlert } from '@shared/clockroom';
import { createLocalList } from '../../lib/localList';
import { formatTime } from '../../lib/utils';
import { Button } from '../../components/ui';

const dismissed = createLocalList<number>('yuzu.clockStartOverdueDismissed', (v): v is number => Number.isInteger(v));
const KEEP_DISMISSED = 300;

export function ClockStartOverdueAlerts({ alerts, onPickTech }: { alerts: readonly ClockStartOverdueAlert[]; onPickTech: (technicianId: number) => void }) {
  const closed = dismissed.useAll();
  const visible = alerts.filter((a) => !closed.includes(a.sessionId));
  if (!visible.length) return null;

  const close = (sessionId: number) => {
    const next = [...dismissed.readAll().filter((x) => x !== sessionId), sessionId].slice(-KEEP_DISMISSED);
    dismissed.persist(next);
  };

  return (
    <div
      className="fixed top-3 right-3 z-[55] flex max-h-[calc(100dvh-24px)] w-[min(360px,calc(100vw-24px))] flex-col gap-2 overflow-y-auto print:hidden"
      role="alert"
      aria-live="assertive"
      data-testid="clock-start-overdue-alerts"
    >
      {visible.map((a) => (
        <div key={a.sessionId} className="flex animate-toast-in gap-3 rounded-lg border-2 border-clay bg-clay-soft/95 px-4 py-3 text-ink shadow-pop" data-testid={`clock-start-overdue-${a.sessionId}`}>
          <AlertTriangle className="mt-0.5 size-[18px] shrink-0 text-clay" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-bold text-clay">
              {a.techNo} 号 {a.techName} 接单 10 分钟未起钟
            </p>
            <p className="mt-0.5 text-[13px] font-semibold text-ink">
              {a.roomLabel ? `${a.roomLabel} · ` : ''}手牌 {a.tagCode} · {a.itemName}
            </p>
            <p className="mt-0.5 text-[12px] text-ink-3">
              手机端接单 {formatTime(a.acceptedAt)} · 超时提醒 {formatTime(a.overdueAt)} · 仍未在对应包房终端起钟
            </p>
            <Button size="sm" variant="secondary" className="mt-2" onClick={() => onPickTech(a.technicianId)} data-testid="clock-start-overdue-locate">
              查看该技师
            </Button>
          </div>
          <button
            type="button"
            className="tap relative -mt-1 -mr-1 self-start rounded p-1 text-clay hover:bg-clay/10"
            aria-label="关闭提醒"
            onClick={() => close(a.sessionId)}
            data-testid="clock-start-overdue-close"
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
