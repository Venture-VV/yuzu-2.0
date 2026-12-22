// 防并发 BK2–BK4：收款区上面列出哪几笔（src/client/features/pay/payConflict.ts）。秒级，不连数据库。
import { expect, it } from 'vitest';
import type { PayTxView } from '../src/shared/integrations';
import { payConflictsOf, takenText } from '../src/client/features/pay/payConflict';

const tx = (id: number, extra: Partial<PayTxView> = {}): PayTxView => ({
  id,
  outTradeNo: `YZP${id}`,
  provider: 'wechat',
  purpose: 'checkout',
  amountCents: 100,
  status: 'paid',
  providerTradeNo: `REF${id}`,
  paidAt: null,
  failReason: null,
  refundCents: 0,
  consumed: null,
  scope: { visitIds: [1, 2], tagCodes: ['A01', 'A02'], tableSessionIds: [], tableNames: [] },
  staffId: 1,
  staffName: '小王',
  createdAt: '2026-12-22T03:00:00.000Z',
  refunds: [],
  ...extra,
});
const ids = (txs: PayTxView[], scope: Parameters<typeof payConflictsOf>[1], attached: number[] = [], current: number | null = null) =>
  payConflictsOf(txs, scope, { attached, current }).map((t) => t.id);

it('只列这几张手牌还没了结、又没记进这次收款的；自己正在等的那一笔不列', () => {
  const list = [
    tx(1),
    tx(2, { status: 'paying' }),
    tx(3, { status: 'closed' }),
    tx(4, { consumed: { kind: 'checkout', id: 9, docNo: 'JZ1' } }),
    tx(5, { refundCents: 100 }),
    tx(6, { refundCents: 40 }),
    tx(7, { scope: { visitIds: [3], tagCodes: ['A03'], tableSessionIds: [], tableNames: [] } }),
    tx(8, { purpose: 'recharge', scope: null }),
  ];
  expect(ids(list, { visitIds: [2] })).toEqual([1, 2, 6]);
  expect(ids(list, { visitIds: [2] }, [1], 2)).toEqual([6]);
  // 桌台编号和来访编号不串
  expect(ids(list, { tableSessionIds: [1, 2, 3] })).toEqual([]);
});

it('收预付之前的提示：写明谁收的、多少、怎么了结；退过一部分的只算剩下的', () => {
  expect(takenText([tx(1, { refundCents: 40 }), tx(2, { status: 'paying', staffName: '小李' })])).toBe(
    '小王 的微信 ¥0.60到账了没入账、小李 的微信 ¥1.00还在支付中。支付中的等结果或撤销；到账的结账时接上，或退回客人',
  );
});
