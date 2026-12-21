import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { PaymentView, PayoutView } from '@shared/govflow-payment';
import { Badge, Button, Field, Input } from '../../components/ui';
import { Money } from '../../components/Money';
import { formatDateTime, uuid } from '../../lib/utils';
import { usePaymentOp } from './PaymentOps';

export function PayoutRow({ view, o, done }: { view: PaymentView; o: PayoutView; done: () => void }) {
  const { send, onError } = usePaymentOp();
  const [note, setNote] = useState('');
  const [shot, setShot] = useState<File | null>(null);
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const [key] = useState(uuid);
  const [returnKey] = useState(uuid);
  const path = `/api/gf/payments/${view.docId}/payouts/${o.id}`;
  const m = useMutation({
    mutationFn: async () => {
      if (!shot) throw new Error('请选择截图');
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(shot);
      });
      return send(path + '/evidence', { clientKey: key, note, screenshot: { fileName: shot.name.slice(0, 120), mime: shot.type, base64 } });
    },
    onSuccess: done,
    onError,
  });
  const ret = useMutation({ mutationFn: () => send(path + '/return', { clientKey: returnKey, reason }), onSuccess: done, onError });
  const e = o.evidence;
  return (
    <div className="space-y-2 border-t border-line pt-2 text-[14px] break-words" data-testid={`gf-payout-${o.id}`}>
      <p>
        实付 <Money cents={o.amountCents} /> · {formatDateTime(o.paidAt)} · 出纳 {o.paidByName}
      </p>
      <p>
        银行流水 {o.bankRef} · 收款账号 {o.payeeAccount}
      </p>
      {o.returnNote ? (
        <p className="text-clay">退汇待核对，未恢复可付额 · {o.returnNote}</p>
      ) : (
        view.canReportReturn &&
        (returning ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input value={reason} onChange={(x) => setReason(x.target.value)} placeholder="退汇原因及银行依据" />
            <Button size="sm" disabled={reason.trim().length < 2} onClick={() => ret.mutate()} loading={ret.isPending}>
              登记退汇，保留原流水
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setReturning(false)}>
              取消
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setReturning(true)}>
            报告退汇
          </Button>
        ))
      )}
      {e && (
        <>
          <p>
            <Badge tone={e.closedAt ? 'moss' : e.overdue ? 'clay' : 'ember'}>{e.closedAt ? (e.late ? '逾期后补齐' : '已补齐') : e.overdue ? '逾期未补' : '待补截图和 OA 说明'}</Badge> 期限 {e.dueOn}{' '}
            {e.escalated ? ' · 已升级提醒' : ''}
          </p>
          {e.closedAt ? (
            <p>
              {e.closedBy} · {formatDateTime(e.closedAt)} · {e.note}{' '}
              <a href={`/api/gf/files/${e.fileId}`} className="text-pine underline">
                查看本笔截图
              </a>
            </p>
          ) : (
            view.canBackfill && (
              <div className="grid gap-2 sm:grid-cols-2">
                <Field label="微信截图（图片，最多 5 MB）">
                  <input type="file" className="block w-full min-w-0" accept="image/jpeg,image/webp,image/png" onChange={(x) => setShot(x.target.files?.[0] ?? null)} />
                </Field>
                <Field label="本笔 OA 补登说明">
                  <Input maxLength={500} value={note} onChange={(x) => setNote(x.target.value)} />
                </Field>
                <Button size="sm" disabled={!shot || shot.size > 5 * 1024 * 1024 || note.trim().length < 2} loading={m.isPending} onClick={() => m.mutate()}>
                  补登本笔，不重复审批
                </Button>
              </div>
            )
          )}
        </>
      )}
    </div>
  );
}
