import { useState } from 'react';
import { errorMessage } from '../../lib/api';

/**
 * 后台表单存一次的状态：请求在路上时 busy，失败时 error 写着原因（下一次开始时清掉）。
 * 只管「失败了把服务端的话写出来」这一种；要分「结果待确认」、失败后还要重取的，各页自己写。
 */
export function useSaving() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}
