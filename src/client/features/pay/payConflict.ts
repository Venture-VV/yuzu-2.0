// 防并发 BK2–BK4 的算法（不碰页面，单元用例直接测）：与服务端 src/server/modules/pay-conflict.ts 同一个口径
import type { PayTxView } from '@shared/integrations';

/** 这几张手牌（几桌）还没了结、又没记进这次收款的：支付中，或到账没入账、没全退。current 是这台机器自己正在等的那一笔 */
export function payConflictsOf(
  txs: readonly PayTxView[],
  scope: { visitIds?: readonly number[]; tableSessionIds?: readonly number[] },
  o: { attached: readonly number[]; current: number | null },
): PayTxView[] {
  return txs.filter(
    (t) =>
      t.purpose === 'checkout' &&
      !!t.scope &&
      (t.scope.visitIds.some((x) => scope.visitIds?.includes(x)) || t.scope.tableSessionIds.some((x) => scope.tableSessionIds?.includes(x))) &&
      (t.status === 'paying' || (t.status === 'paid' && !t.consumed && t.refundCents < t.amountCents)) &&
      !o.attached.includes(t.id) &&
      t.id !== o.current,
  );
}
