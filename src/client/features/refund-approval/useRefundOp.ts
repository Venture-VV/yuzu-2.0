import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { invalidateRevenue } from '../../lib/revenue';
import { errorMessage, UncertainError } from '../../lib/api';
import { sendErpOp } from '../../lib/erpPending';
import { useSession } from '../../lib/session';
import { uuid } from '../../lib/utils';
import { useToast } from '../../components/Toast';

export const refundApprovalKeys = { requests: ['refund-requests'] as const, checks: ['refund-checks'] as const };

/** 申请单、每日核对、会员余额、日结一起刷新 */
export function useRefreshRefunds(): () => Promise<void> {
  const qc = useQueryClient();
  return async () => {
    await Promise.all([...Object.values(refundApprovalKeys), ['member'], ['members'], ['member-refunds'], ['activity']].map((queryKey) => qc.invalidateQueries({ queryKey })));
    await invalidateRevenue(qc);
  };
}

/**
 * 退储值审批的每一步（提交、核对、批准、驳回、撤回、办理、打款、每日核对）：带操作编号，先存本机再发；没收到结果的记在页面上方
 * 「结果待确认」；被明确拒绝的把原因留在 error 里，填的内容不丢。返回能不能关掉表单
 */
export function useRefundOp(type: 'refund_request' | 'refund_check' = 'refund_request') {
  const session = useSession();
  const toast = useToast();
  const refresh = useRefreshRefunds();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (o: { url: string; body: Record<string, unknown>; summary: string; done: string }): Promise<boolean> => {
    const key = uuid();
    setBusy(true);
    setError(null);
    try {
      await sendErpOp({ key, type, url: o.url, body: { ...o.body, clientKey: key }, summary: o.summary, staffName: session.staff.displayName });
      toast({ tone: 'success', title: o.done, body: o.summary });
      return true;
    } catch (e) {
      if (e instanceof UncertainError) {
        toast({ tone: 'error', title: '没收到结果', body: '记在页面上方的「结果待确认」里：查回、按原内容重新提交，或者作废' });
        return true;
      }
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
      await refresh();
    }
  };
  return { submit, busy, error, clearError: () => setError(null) };
}
