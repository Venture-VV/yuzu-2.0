import { useState } from 'react';
import type { ErpOpType } from '@shared/erp';
import { errorMessage, UncertainError } from '../../lib/api';
import { sendErpOp } from '../../lib/erpPending';
import { useSession } from '../../lib/session';
import { uuid } from '../../lib/utils';
import { useToast } from '../../components/Toast';
import { useInvalidateDeptItems } from './queries';

/**
 * 带操作编号的提交（虚拟资产、部门退库共用）：成了提示并刷新；没收到结果的记在页面上方「结果待确认」，不当成失败；
 * 被明确拒绝的把原因留在 error 里、填的内容不丢。返回是不是可以关掉表单
 */
export function useErpSubmit(type: ErpOpType) {
  const session = useSession();
  const toast = useToast();
  const invalidate = useInvalidateDeptItems();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (o: { url: string; method?: 'POST' | 'PUT'; body: Record<string, unknown>; summary: string; done: string }): Promise<boolean> => {
    const body = { ...o.body, clientKey: uuid() };
    setBusy(true);
    setError(null);
    try {
      await sendErpOp({ key: body.clientKey, type, url: o.url, ...(o.method ? { method: o.method } : {}), body, summary: o.summary, staffName: session.staff.displayName });
      toast({ tone: 'success', title: o.done, body: o.summary });
      return true;
    } catch (e) {
      if (e instanceof UncertainError) {
        toast({ tone: 'error', title: '没收到结果', body: '记在页面上方的「结果待确认」里，查回或按原内容重新提交' });
        return true;
      }
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
      await invalidate();
    }
  };
  return { submit, busy, error, clearError: () => setError(null) };
}
