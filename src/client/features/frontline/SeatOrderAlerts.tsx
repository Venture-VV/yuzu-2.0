/**
 * 钟房的「座位屏新单」（技师板块第 6 批，docs/TECH_1216.md 第 5.3 节，JF16）：客人在座位屏上刷手牌下的点钟不用员工确认，
 * 下单后 2 分钟内、钟单还没开始的，钟房在这里能撤销（写原因；作废那条明细、取消钟单，与「取消派钟」同一套，记原因与经办人）。
 * 过了 2 分钟的不再列在这里，要撤按钟房的「取消派钟 / 退钟」办。数据（GET /api/seat-orders）每 10 秒取一次；撤销截止按服务器时间倒数。
 * 放在钟房页最上面的提醒条里，和「起钟超时」一起（看板、列表、点到哪一页都看得到，#733 定不再搬进看板里面）。
 */
import { useState } from 'react';
import { Armchair } from 'lucide-react';
import { formatYuan } from '@shared/money';
import { SEAT_CANCEL_REASON_MAX, SEAT_CANCEL_REASONS, type SeatOrderAdmin, type SeatOrderList } from '@shared/seat-screen';
import { api, errorMessage, isRejected } from '../../lib/api';
import { useLivePoll } from '../../lib/livePoll';
import { useServerNow } from '../../lib/serverClock';
import { Button, Field, Input, Notice } from '../../components/ui';
import { Dialog } from '../../components/Overlay';

export function SeatOrderAlerts() {
  const [list, setList] = useState<SeatOrderList | null>(null);
  const [target, setTarget] = useState<SeatOrderAdmin | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const now = useServerNow(list?.serverTime, 1000);
  useLivePoll(
    async (isLive) => {
      try {
        const next = await api.get<SeatOrderList>('/api/seat-orders');
        if (isLive()) setList(next);
      } catch {
        // 取不到时照旧显示上一次的（下一轮再取）
      }
    },
    [],
    { intervalMs: 10_000 },
  );
  const open = (list?.orders ?? []).filter((o) => o.cancellableUntil && new Date(o.cancellableUntil).getTime() > now);
  if (open.length === 0 && !target) return null;

  const cancel = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      setList(await api.post<SeatOrderList>(`/api/seat-orders/${target.id}/cancel`, { reason: reason.trim() }));
      setTarget(null);
    } catch (e) {
      // 撤销按状态认：没收到结果的再点一次，已经撤了的服务端照样算成功
      setError(isRejected(e) ? errorMessage(e) : '没收到结果：请再点一次「撤销」核对（已经撤了的不会重复撤）');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {open.length > 0 && (
        <div className="border-b border-lake/30 bg-lake-soft px-4 py-2 lg:px-6" data-testid="seat-order-alerts">
          <ul className="space-y-1.5">
            {open.map((o) => {
              const left = Math.max(0, Math.ceil((new Date(o.cancellableUntil!).getTime() - now) / 1000));
              return (
                <li key={o.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px]">
                  <Armchair className="size-4 shrink-0 text-lake" aria-hidden />
                  <span className="font-semibold text-ink">座位屏新单</span>
                  <span className="text-ink-2">
                    座位 {o.bedLabel} · 手牌 {o.tagCode} · {o.techNo} 号 {o.techName} · {o.itemName} · {formatYuan(o.amountCents)}
                    {o.queued ? ' · 排下一钟' : ''}
                  </span>
                  <span className="text-ink-3 tabular-nums">还能撤 {left} 秒</span>
                  <Button
                    size="sm"
                    variant="dangerOutline"
                    className="ml-auto"
                    onClick={() => {
                      setTarget(o);
                      setReason('');
                      setError(null);
                    }}
                  >
                    撤销
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <Dialog
        open={target !== null}
        onClose={() => (busy ? undefined : setTarget(null))}
        title="撤销座位屏单"
        description={target ? `${target.techNo} 号 ${target.techName} · ${target.itemName} · 手牌 ${target.tagCode}：作废这条明细、取消钟单` : undefined}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setTarget(null)}>
              不撤了
            </Button>
            <Button variant="danger" loading={busy} disabled={reason.trim().length < 2} onClick={() => void cancel()} data-testid="seat-order-cancel">
              撤销
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {SEAT_CANCEL_REASONS.map((r) => (
              <Button key={r} size="sm" variant={reason === r ? 'primary' : 'quiet'} onClick={() => setReason(r)}>
                {r}
              </Button>
            ))}
          </div>
          <Field label="原因（必填）">
            <Input value={reason} maxLength={SEAT_CANCEL_REASON_MAX} onChange={(e) => setReason(e.target.value)} placeholder="至少 2 个字" />
          </Field>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      </Dialog>
    </>
  );
}
