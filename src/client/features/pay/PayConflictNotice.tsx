/**
 * 防并发 BK2–BK6（店主 2026-12-22）：收款时，这几张手牌（几桌）别处还在收、或收了没入账的钱写在收款区最上面。
 *   · 到账的「接上」就记进这次收款；POS 刷的超过还差的接不了（多出的不能原路退），先在 POS 上退；
 *   · 还在支付中的写明是谁在收，等结果；
 *   · 特殊情况「先不用，请经理授权」：写原因、值班经理当场授权，结账带上授权编号（服务端按此刻没处理的几笔再核对）。
 * 真正的拦截在服务端（src/server/modules/pay-conflict.ts、pay-settled.ts），这里取不到也不影响。
 */
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { PayTxView } from '@shared/integrations';
import type { PayConflictGrantRequest } from '@shared/grants';
import { PAYMENT_METHOD_LABELS } from '@shared/labels';
import { formatYuan } from '@shared/money';
import { AuthorizeDialog } from '../../components/AuthorizeDialog';
import { ReasonDialog } from '../../components/ReasonDialog';
import { Button, Notice } from '../../components/ui';
import type { usePayRows } from '../frontdesk/payments';
import { payConflictsOf } from './payConflict';
import { payKeys, useOpenPayTxs, type PayScope } from './ScanPay';

export function PayConflictNotice({
  pay,
  scope,
  current,
  errorCode,
  canPass = true,
}: {
  pay: ReturnType<typeof usePayRows>;
  scope: PayScope;
  /** 这台机器自己正在等结果的那一笔（等待卡里已经写着，不重复） */
  current?: number | null;
  /** 结账被拒的代码：拒了马上重取一次 */
  errorCode?: string | null;
  /** 能不能请经理放行（外出收预付、团员离场不在这里结账，不给） */
  canPass?: boolean;
}) {
  const qc = useQueryClient();
  const open = useOpenPayTxs();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const { setConflictGrant } = pay;
  // 打开收款、换了要结的手牌时马上取一次，不等半分钟一次的定时
  const scopeKey = [...(scope.visitIds ?? []), '|', ...(scope.tableSessionIds ?? [])].join();
  useEffect(() => {
    void qc.invalidateQueries({ queryKey: payKeys.open });
    setConflictGrant(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);
  useEffect(() => {
    if (errorCode === 'PAY_TX_PENDING' || errorCode === 'GRANT_SCOPE') void qc.invalidateQueries({ queryKey: payKeys.open });
    if (errorCode?.startsWith('GRANT_')) setConflictGrant(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [errorCode]);
  const rows = payConflictsOf(open.data ?? [], scope, { attached: pay.rows.flatMap((r) => (r.payTx ? [r.payTx.id] : [])), current: current ?? null });
  if (!rows.length) return null;
  const passed = !!pay.conflictGrant;
  const attach = (t: PayTxView) => pay.addPreset(t.provider, t.amountCents, { payTx: t, ref: t.providerTradeNo ?? '', ...(t.provider === 'bank_card' ? { via: 'POS机' } : {}) });
  const line = (t: PayTxView) => `${t.staffName} 的${PAYMENT_METHOD_LABELS[t.provider]} ${formatYuan(t.amountCents - t.refundCents)}`;
  return (
    <>
      <Notice tone="warning" title={passed ? '还有没处理的钱：值班经理已授权先结账' : '先别再收：这次要结的已经有别的收款'} data-testid="pay-conflict">
        <ul className="space-y-1.5">
          {rows.map((t) => {
            const tooMuch = t.provider === 'bank_card' && t.amountCents > Math.max(0, pay.remaining ?? 0);
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{line(t)}</span>
                <span>
                  {t.status === 'paying' ? '还在支付中：等结果，或由收款的人先撤销' : t.refundCents > 0 ? '退过一部分：剩下的要退回客人' : tooMuch ? '比还差的多：先在 POS 上退' : '到账了没入账'}
                </span>
                {t.status === 'paid' && t.refundCents === 0 && !tooMuch && (
                  <Button size="sm" variant="secondary" disabled={pay.locked} onClick={() => attach(t)} data-testid={`pay-conflict-attach-${t.id}`}>
                    接上这一笔
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        {passed ? (
          <p className="mt-1.5">结完账，这几笔还要在顶上「扫码收款待处理」里退回客人。</p>
        ) : (
          canPass && (
            <Button size="sm" variant="ghost" className="mt-1.5" disabled={pay.locked} onClick={() => setAsking(true)} data-testid="pay-conflict-pass">
              先不用它们，请值班经理授权
            </Button>
          )
        )}
      </Notice>
      <ReasonDialog
        open={asking && reason === null}
        title="还有没处理的钱，先结账"
        description="放过的几笔不会自动退：结完账要另外退回客人。写清原因，再请值班经理授权。"
        confirmLabel="去授权"
        testId="pay-conflict"
        onClose={() => setAsking(false)}
        onConfirm={(r) => setReason(r)}
      />
      {asking && reason !== null && (
        <AuthorizeDialog<PayConflictGrantRequest>
          open
          request={{ purpose: 'pay_conflict', scope: { visitIds: [...(scope.visitIds ?? [])], tableSessionIds: [...(scope.tableSessionIds ?? [])], txIds: rows.map((t) => t.id), reason } }}
          lines={[...rows.map(line), `先不用这几笔，直接结账 · 原因：${reason}`]}
          onClose={() => {
            setAsking(false);
            setReason(null);
          }}
          onGranted={(g) => {
            setAsking(false);
            setReason(null);
            setConflictGrant(g.grantId);
          }}
        />
      )}
    </>
  );
}
