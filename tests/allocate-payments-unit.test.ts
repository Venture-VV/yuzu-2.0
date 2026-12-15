// 收款区收的几笔钱按张拆（团员一起离场 CX80、锁牌外出 AW3，店主 2026-12-13「收钱方式跟收银一样就行」）：按张的先后每张收它那一份，
// 一笔不够一张的接着用下一笔，一笔给了一张有剩的接着给下一张；合计对不上报错；应收为 0 的那张不分。不要数据库。
import { expect } from 'vitest';
import { test } from './steps';
import { allocatePayments } from '../src/shared/tag-deposit';

test('几笔钱按张拆（allocatePayments）', async ({ step }) => {
  await step('一笔一张；一笔拆给两张；两笔给一张', () => {
    expect(allocatePayments([8800], [8800])).toEqual([{ card: 0, payment: 0, amount: 8800 }]);
    expect(allocatePayments([10_000, 7_600], [8800, 8800])).toEqual([
      { card: 0, payment: 0, amount: 8800 },
      { card: 1, payment: 0, amount: 1200 },
      { card: 1, payment: 1, amount: 7600 },
    ]);
    expect(allocatePayments([5000, 3800], [8800])).toEqual([
      { card: 0, payment: 0, amount: 5000 },
      { card: 0, payment: 1, amount: 3800 },
    ]);
  });
  await step('应收为 0 的那张不分；正好用完一笔接着下一笔', () => {
    expect(allocatePayments([100, 200], [0, 100, 0, 200])).toEqual([
      { card: 1, payment: 0, amount: 100 },
      { card: 3, payment: 1, amount: 200 },
    ]);
  });
  await step('合计对不上报错（调用方先核对，这里兜底）', () => {
    expect(() => allocatePayments([100], [101])).toThrow();
    expect(() => allocatePayments([101], [100])).toThrow();
  });
  await step('随便拆：每张分到的正好是它的应收，每笔用掉的正好是它的金额', () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % n;
    };
    for (let round = 0; round < 200; round += 1) {
      const dues = Array.from({ length: 1 + rnd(6) }, () => (rnd(4) === 0 ? 0 : 1 + rnd(20_000)));
      const total = dues.reduce((a, b) => a + b, 0);
      if (total === 0) continue;
      const cuts = Array.from({ length: rnd(4) }, () => 1 + rnd(total - 1)).sort((a, b) => a - b);
      const marks = [...new Set([0, ...cuts, total])].sort((a, b) => a - b);
      const payments = marks.slice(1).map((m, i) => m - marks[i]!);
      const parts = allocatePayments(payments, dues);
      dues.forEach((d, card) => expect(parts.filter((p) => p.card === card).reduce((n, p) => n + p.amount, 0)).toBe(d));
      payments.forEach((amt, payment) => expect(parts.filter((p) => p.payment === payment).reduce((n, p) => n + p.amount, 0)).toBe(amt));
      expect(parts.every((p) => p.amount > 0)).toBe(true);
    }
  });
});
