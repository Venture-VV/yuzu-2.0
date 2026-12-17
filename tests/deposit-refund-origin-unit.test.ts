// 收银台的两条纯规则（店主 2026-12-16），秒级、不连数据库：
//   · DL3 非现金押金、预付原路退：哪几笔要原路退、结账前怎么问（参考号与「退给谁」）；与服务端同一条 refundsByOrigin；
//   · 代付离场（docs/CASHIER_REVAMP.md 第 20 节）：只勾被代付的才走代付离场；付钱的离场时被代付的没跟上要拦、给三个改法。
import { expect, vi } from 'vitest';
import { test } from './steps';
import { refundsByOrigin, type TagDeposit } from '../src/shared/tag-deposit';
import { askDepositReturns, askRefundRef, originReturnsOf } from '../src/client/features/frontline/cashierDeskStay';
import { followerBlockOf, payByLeaveIdsOf } from '../src/client/features/frontline/cashierDeskPayByLeave';
import type { Ask } from '../src/client/features/frontline/cashierDeskModel';
import type { useToast } from '../src/client/components/Toast';

const dep = (depositNo: string, method: TagDeposit['method'], amount: number, more: Partial<TagDeposit> = {}): TagDeposit => ({
  id: Number(depositNo.replace(/\D/g, '')),
  depositNo,
  visitId: 1,
  method,
  amount,
  memberId: null,
  memberName: null,
  split: null,
  reason: '预付当前消费',
  ref: '',
  staffName: '收银员',
  createdAt: '2026-12-16T10:00:00Z',
  status: 'held',
  refundKind: null,
  refundedByName: null,
  refundedAt: null,
  ...more,
});

/** 空着回车：问句给了默认值（fallback）就用它 */
const ENTER = '⏎';
/** 依次给出答案的 askFor；toast 记下提示 */
function fakeAsk(answers: (string | null)[]) {
  const asked: Omit<Ask, 'resolve'>[] = [];
  const toasts: { title: string }[] = [];
  const askFor = (a: Omit<Ask, 'resolve'>) => {
    asked.push(a);
    const x = answers.shift() ?? null;
    return Promise.resolve(x === ENTER ? (a.fallback ?? null) : x);
  };
  const toast = ((t: { title: string }) => void toasts.push(t)) as unknown as ReturnType<typeof useToast>;
  return { askFor, toast, asked, toasts };
}

test('DL3：哪几笔要原路退', async ({ step }) => {
  await step('手工登记的微信、支付宝、银行卡要；扫码的（自动原路退）、现金、储值不要', () => {
    expect(refundsByOrigin({ method: 'bank_card' })).toBe(true);
    expect(refundsByOrigin({ method: 'wechat' })).toBe(true);
    expect(refundsByOrigin({ method: 'alipay', byScan: false })).toBe(true);
    expect(refundsByOrigin({ method: 'wechat', byScan: true })).toBe(false);
    expect(refundsByOrigin({ method: 'alipay', payTxId: 12 })).toBe(false);
    expect(refundsByOrigin({ method: 'cash' })).toBe(false);
    expect(refundsByOrigin({ method: 'wallet' })).toBe(false);
  });
  await step('结账核对：押着的、多出来的才算，多出 = 押金 − 这次抵掉的；没抵的整笔多出', () => {
    const ds = [
      dep('YJ1', 'bank_card', 10_000),
      dep('YJ2', 'wechat', 5_000),
      dep('YJ3', 'cash', 3_000),
      dep('YJ4', 'alipay', 2_000, { status: 'refunded' }),
      dep('YJ5', 'wechat', 800, { byScan: true }),
    ];
    const offsets = new Map([
      ['YJ1', 9_500],
      ['YJ2', 5_000],
    ]);
    expect(originReturnsOf(ds, offsets)).toEqual([{ depositNo: 'YJ1', method: 'bank_card', surplus: 500 }]);
    expect(originReturnsOf(ds, new Map())).toEqual([
      { depositNo: 'YJ1', method: 'bank_card', surplus: 10_000 },
      { depositNo: 'YJ2', method: 'wechat', surplus: 5_000 },
    ]);
  });
});

test('DL3：结账前问清多出的怎么退', async ({ step }) => {
  await step('没有多出的：不问，返回空对象（结账请求什么都不加）', async () => {
    const f = fakeAsk([]);
    expect(await askDepositReturns([dep('YJ1', 'bank_card', 1_000)], new Map([['YJ1', 1_000]]), f.askFor, f.toast)).toEqual({});
    expect(f.asked).toHaveLength(0);
  });
  await step('银行卡多出：问参考号，收拾全角、小写、空格；别人付的银行卡也是原路退，不问退给谁', async () => {
    const f = fakeAsk(['ｐｏｓ 12３4']);
    const r = await askDepositReturns([dep('YJ1', 'bank_card', 1_500, { payerNote: '由 A8075 先付' })], new Map([['YJ1', 1_000]]), f.askFor, f.toast);
    expect(r).toEqual({ depositRefundRefs: [{ depositNo: 'YJ1', ref: 'POS1234' }] });
    expect(f.asked).toHaveLength(1);
    expect(f.asked[0]!.prompt).toContain('YJ1（银行卡）多 ¥5.00');
    expect(f.asked[0]!.prompt).toContain('原路退回');
  });
  await step('别人付的现金多出：照旧问退给谁；和原路退的一起问齐', async () => {
    const f = fakeAsk(['WX778899', '退给 A8075 本人']);
    const ds = [dep('YJ1', 'wechat', 2_000), dep('YJ2', 'cash', 1_000, { payerNote: '由 A8075 先付' })];
    const r = await askDepositReturns(ds, new Map([['YJ1', 1_000]]), f.askFor, f.toast);
    expect(r).toEqual({ depositRefundRefs: [{ depositNo: 'YJ1', ref: 'WX778899' }], depositReturnNote: '退给 A8075 本人' });
    expect(f.asked.map((a) => a.title)).toEqual(['原路退回', '多出的预付退给谁']);
  });
  await step('参考号没填、格式不对：这次先不结（null），格式不对的提示一句', async () => {
    const closed = fakeAsk([null]);
    expect(await askDepositReturns([dep('YJ1', 'alipay', 2_000)], new Map(), closed.askFor, closed.toast)).toBeNull();
    expect(closed.toasts).toHaveLength(0);
    const bad = fakeAsk(['12']);
    expect(await askRefundRef(bad.askFor, bad.toast, 'YJ1（支付宝）退 ¥20.00')).toBeNull();
    expect(bad.toasts.map((t) => t.title)).toEqual(['退款参考号不对，先不退']);
  });
  await step('两笔原路退，第一笔填了、第二笔取消（Codex 审查 5ca0996）：再结时第一笔写明填过、按多少退的，空着回车沿用，不会让人再退一次', async () => {
    const ds = [dep('YJ71', 'bank_card', 3_000), dep('YJ72', 'wechat', 2_000)];
    const first = fakeAsk(['pos 7101', null]);
    expect(await askDepositReturns(ds, new Map([['YJ71', 1_000]]), first.askFor, first.toast)).toBeNull();
    expect(first.asked.map((a) => a.fallback)).toEqual([undefined, undefined]);
    const again = fakeAsk([ENTER, 'WX7202']);
    const r = await askDepositReturns(ds, new Map([['YJ71', 1_000]]), again.askFor, again.toast);
    expect(r).toEqual({
      depositRefundRefs: [
        { depositNo: 'YJ71', ref: 'POS7101' },
        { depositNo: 'YJ72', ref: 'WX7202' },
      ],
    });
    expect(again.asked[0]).toMatchObject({ fallback: 'POS7101' });
    expect(again.asked[0]!.prompt).toContain('填过参考号 POS7101（按 ¥20.00 退的）');
    expect(again.asked[0]!.prompt).toContain('不要再退');
    // 没退成、换了新的参考号：记新的
    const third = fakeAsk(['POS7199', null]);
    expect(await askDepositReturns(ds, new Map([['YJ71', 1_000]]), third.askFor, third.toast)).toBeNull();
    expect(third.asked[1]).toMatchObject({ fallback: 'WX7202' });
    const fourth = fakeAsk([ENTER, ENTER]);
    expect(await askDepositReturns(ds, new Map([['YJ71', 1_000]]), fourth.askFor, fourth.toast)).toEqual({
      depositRefundRefs: [
        { depositNo: 'YJ71', ref: 'POS7199' },
        { depositNo: 'YJ72', ref: 'WX7202' },
      ],
    });
    // 单独退：同一条，带上编号与整笔金额也记；没带的（旧调用）不记、不沿用
    const one = fakeAsk(['ALI7301']);
    expect(await askRefundRef(one.askFor, one.toast, 'YJ73（支付宝）退 ¥20.00', { depositNo: 'YJ73', amount: 2_000 })).toBe('ALI7301');
    const oneAgain = fakeAsk([ENTER]);
    expect(await askRefundRef(oneAgain.askFor, oneAgain.toast, 'YJ73（支付宝）退 ¥20.00', { depositNo: 'YJ73', amount: 2_000 })).toBe('ALI7301');
    const plain = fakeAsk([ENTER]);
    expect(await askRefundRef(plain.askFor, plain.toast, 'YJ73（支付宝）退 ¥20.00')).toBeNull();
  });
  await step('记在本机存储：刷新页面（重新载入）以后还记得；本机存储里格式不对的、超过 3 天的不认', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
    try {
      vi.resetModules();
      const before = await import('../src/client/features/frontline/cashierDeskStay');
      const a = fakeAsk(['POS8101']);
      expect(await before.askRefundRef(a.askFor, a.toast, 'YJ81（银行卡）退 ¥10.00', { depositNo: 'YJ81', amount: 1_000 })).toBe('POS8101');
      const saved = JSON.parse(store.get('yuzu.cashier.originRefunds')!) as Record<string, { ref: string; at: number }>;
      expect(saved.YJ81).toMatchObject({ ref: 'POS8101', amount: 1_000 });
      saved.YJ82 = { ref: '<b>x</b>', amount: 500, at: Date.now() } as never;
      saved.YJ83 = { ref: 'POS8301', amount: 500, at: Date.now() - 4 * 86_400_000 } as never;
      store.set('yuzu.cashier.originRefunds', JSON.stringify(saved));
      vi.resetModules();
      const after = await import('../src/client/features/frontline/cashierDeskStay');
      const b = fakeAsk([ENTER, ENTER, ENTER]);
      expect(await after.askRefundRef(b.askFor, b.toast, 'YJ81', { depositNo: 'YJ81', amount: 1_000 })).toBe('POS8101');
      expect(await after.askRefundRef(b.askFor, b.toast, 'YJ82', { depositNo: 'YJ82', amount: 500 })).toBeNull();
      expect(await after.askRefundRef(b.askFor, b.toast, 'YJ83', { depositNo: 'YJ83', amount: 500 })).toBeNull();
      expect(b.asked.map((x) => x.fallback)).toEqual(['POS8101', undefined, undefined]);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

test('代付离场：勾选与拦截', async ({ step }) => {
  const payerOf = (id: number) => ({ 2: 1, 3: 1 })[id] ?? null;
  await step('只勾被代付的（付钱的没勾）：走代付离场；带上了别的或有买单不离场的：mixed；没有被代付的：null', () => {
    expect(payByLeaveIdsOf([2], [], payerOf)).toEqual([2]);
    expect(payByLeaveIdsOf([2, 3], [], payerOf)).toEqual([2, 3]);
    expect(payByLeaveIdsOf([2, 4], [], payerOf)).toBe('mixed');
    expect(payByLeaveIdsOf([2], [4], payerOf)).toBe('mixed');
    expect(payByLeaveIdsOf([1, 2], [], payerOf)).toBeNull();
    expect(payByLeaveIdsOf([4], [], payerOf)).toBeNull();
  });
  await step('付钱的离场、被代付的没跟上：拦下，给「勾上」「买单不离场」「撤销代付」；已代付离场的只给「勾上」', () => {
    const calls: string[] = [];
    const act = { tick: (id: number) => calls.push(`tick ${id}`), stay: (id: number) => calls.push(`stay ${id}`), revoke: (id: number) => calls.push(`revoke ${id}`) };
    const pair = { payeeId: 2, payeeCode: 'A002', payerId: 1, payerCode: 'A001', left: false };
    expect(followerBlockOf({ payIds: [1, 2], stayIds: [], payees: [pair] }, act)).toBeNull();
    expect(followerBlockOf({ payIds: [1], stayIds: [2], payees: [pair] }, act)).toBeNull();
    const open = followerBlockOf({ payIds: [1], stayIds: [], payees: [pair] }, act)!;
    expect(open.block).toContain('A002 由 A001 代付');
    expect(open.fixes.map((f) => f.text)).toEqual(['把 A002 也勾上', 'A002 买单不离场', '撤销 A002 的代付']);
    for (const f of open.fixes) f.run();
    expect(calls).toEqual(['tick 2', 'stay 2', 'revoke 2']);
    const left = followerBlockOf({ payIds: [1], stayIds: [], payees: [{ ...pair, left: true }] }, act)!;
    expect(left.block).toContain('A002 已经代付离场');
    expect(left.fixes.map((f) => f.text)).toEqual(['把 A002 也勾上']);
  });
});
