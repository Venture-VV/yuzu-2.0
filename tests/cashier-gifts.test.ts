// 按摩礼遇与水吧赠饮的纯函数（店主 2026-12-12 至 12-13，docs/CASHIER_GIFTS.md，docs/PENDING_DECISIONS.md AY1–AY15、WG1–WG8）。
// 结账、点单里怎么用见 tests/massage-gift.test.ts、tests/water-bar-v829.test.ts。全部是合成数据。

import { describe, expect, it } from 'vitest';
import { DEFAULT_MASSAGE_GIFT_RULES as R, massageGiftCap, massageGiftNote, massageGiftPlan, waterGiftLine, type MassageGiftVisit } from '../src/shared/cashier-gifts';

const H = 3_600_000;
const t0 = new Date('2026-12-13T06:00:00Z');
const visit = (visitId: number, member: boolean, massage: number, tickets: [number, 1 | 2][] = [[49_900, 1]]): MassageGiftVisit => ({
  visitId,
  tagCode: `A${String(visitId).padStart(3, '0')}`,
  member,
  massage,
  tickets: tickets.map(([base, segments], index) => ({ index, base, segments })),
});

describe('水吧赠饮：免哪一行', () => {
  const lines = [
    { lineId: 1, unitPrice: 1800, amount: 1800 },
    { lineId: 2, unitPrice: 3800, amount: 7600 },
    { lineId: 3, unitPrice: 0, amount: 0 },
  ];
  it('没免过就免单价最贵的那一行（一行只免一杯的钱）；0 元的不算', () => {
    expect(waterGiftLine(lines, null, t0, 2)?.lineId).toBe(2);
    expect(waterGiftLine([lines[2]!], null, t0, 2)).toBeNull();
  });
  it('上一杯满 N 小时才再免：差一分钟不免，正好满免', () => {
    expect(waterGiftLine(lines, new Date(t0.getTime() - 2 * H + 60_000), t0, 2)).toBeNull();
    expect(waterGiftLine(lines, new Date(t0.getTime() - 2 * H), t0, 2)?.lineId).toBe(2);
    expect(waterGiftLine(lines, new Date(t0.getTime() - H), t0, 1)?.lineId).toBe(2);
  });
});

describe('按摩礼遇：每张票最多减多少', () => {
  it('12 小时档减 12 小时裸票价，24 小时档减 24 小时的；含餐票只减裸票那部分；比裸票便宜的票（夜间票）减到票价为止', () => {
    expect(massageGiftCap(R, { base: 49_900, segments: 1 })).toBe(49_900);
    expect(massageGiftCap(R, { base: 59_900, segments: 2 })).toBe(59_900);
    expect(massageGiftCap(R, { base: 69_900, segments: 1 })).toBe(49_900);
    expect(massageGiftCap(R, { base: 89_900, segments: 2 })).toBe(59_900);
    expect(massageGiftCap(R, { base: 29_900, segments: 1 })).toBe(29_900);
    expect(massageGiftCap(R, { base: 0, segments: 1 })).toBe(0);
  });
});

describe('按摩礼遇：得几张、减谁的', () => {
  it('会员每满 ¥1600、非会员每满 ¥1800 得一张，按每张手牌自己的按摩算', () => {
    const p = massageGiftPlan(R, [visit(1, true, 160_000), visit(2, false, 179_999), visit(3, false, 180_000), visit(4, true, 159_999)]);
    expect(p.visits.map((v) => [v.visitId, v.earned, v.amount])).toEqual([
      [1, 1, 49_900],
      [3, 1, 49_900],
    ]);
    expect(p).toMatchObject({ total: 99_800, earned: 2, used: 2 });
  });

  it('先减本牌的票（在店两天的两张都能减，价高的先）；多的再减同行的，同行里也是价高的先；抵不完的作废', () => {
    const p = massageGiftPlan(R, [
      visit(1, true, 480_000, [
        [49_900, 1],
        [59_900, 2],
      ]),
      visit(2, false, 0, [[49_900, 1]]),
      visit(3, false, 0, [[59_900, 2]]),
    ]);
    const of = (id: number) => p.visits.find((v) => v.visitId === id)!;
    // 得 3 张：本牌两张（24 小时档那张先），第三张给同行里减得多的（24 小时档的 3 号）
    expect(of(1).cuts.map((c) => [c.index, c.amount])).toEqual([
      [1, 59_900],
      [0, 49_900],
    ]);
    expect(of(3).cuts).toEqual([{ index: 0, amount: 59_900, fromVisitId: 1, fromTagCode: 'A001' }]);
    expect(p.visits.find((v) => v.visitId === 2)).toBeUndefined();
    expect(p).toMatchObject({ total: 169_700, earned: 3, used: 3 });

    // 得 4 张、能减的只有 3 张：多的作废
    const q = massageGiftPlan(R, [visit(1, true, 640_000), visit(2, false, 0), visit(3, false, 0, [])]);
    expect(q).toMatchObject({ total: 99_800, earned: 4, used: 2 });
  });

  it('不能减的牌（打过折、免票、团队套餐里的：tickets 为空）自己不减，够数的照样能减同行的', () => {
    const p = massageGiftPlan(R, [visit(1, false, 180_000, []), visit(2, false, 0, [[69_900, 1]])]);
    expect(p.visits.map((v) => [v.visitId, v.earned, v.amount])).toEqual([
      [1, 1, 0],
      [2, 0, 49_900],
    ]);
  });

  it('后台关了、门槛不对的都不减', () => {
    expect(massageGiftPlan({ ...R, enabled: false }, [visit(1, true, 999_900)])).toMatchObject({ total: 0, earned: 0, visits: [] });
    expect(massageGiftPlan({ ...R, memberEvery: 0 }, [visit(1, true, 999_900)])).toMatchObject({ total: 0 });
  });

  it('账单、小票上那一句：减了多少、按摩多少、满多少；同行的写是谁的按摩', () => {
    const p = massageGiftPlan(R, [visit(1, true, 330_050), visit(2, false, 0)]);
    expect(massageGiftNote(p.visits.find((v) => v.visitId === 1)!)).toBe('按摩礼遇 −¥499（按摩 ¥3,300.50，满 ¥1,600 · 2 张）');
    expect(massageGiftNote(p.visits.find((v) => v.visitId === 2)!)).toBe('按摩礼遇 −¥499（同行 A001 的按摩）');
  });
});
