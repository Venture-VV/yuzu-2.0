// 店主 2026-12-15 第 3 批 3a（docs/ROOM_BILLING_1215.md 第 4.2、4.5 节）：房费怎么算，不要数据库。
//   · 第 4.5 节的算例一条一条做固定预期（双人足浴房、换房、轰趴房、客房钟点）；
//   · 整点后不加收、起开、满额转套餐几轮、只卖套餐升档、换房只补不退、钟点转过夜；
//   · 算不了的写原因：没定价、没选档、换房前后收费方式不一样。

import { describe, expect, it } from 'vitest';
import { billedHours, feeChoicesOf, feeQuoteText, feeRoundText, roomFeeQuote, type FeeChoice, type FeeQuote, type FeeSegment } from '../src/shared/room-fee-calc';
import { tryFee } from '../src/client/features/admin/roomFeePlanDraft';
import { defaultFeePlan, type RoomFeePlan } from '../src/shared/room-fees';

const base: RoomFeePlan = { ...defaultFeePlan('service'), mode: 'none' };
const hourly = (hourPrice: number, pkgs: [number, number][] = [], extra: Partial<RoomFeePlan> = {}): RoomFeePlan => ({
  ...base,
  mode: 'hourly',
  hourPrice,
  minHours: 2,
  autoPackage: pkgs.length > 0,
  packages: pkgs.map(([hours, price]) => ({ hours, price })),
  ...extra,
});
const tiers = (...list: [number, number][]): RoomFeePlan => ({ ...base, mode: 'package', corkage: true, packages: list.map(([hours, price]) => ({ hours, price })) });
const hotel = (night: number, ...clock: [number, number][]): RoomFeePlan => ({
  ...base,
  mode: 'hotel',
  nightPrice: night,
  graceMinutes: 15,
  packages: clock.map(([hours, price]) => ({ hours, price })),
});

// 运营表的价（第 3.3 节）
const footTwo = hourly(8800, [[12, 69900]]);
const footFour = hourly(12800, [[12, 109900]]);
const chess = hourly(6800);
const party70 = tiers([6, 99900], [12, 159900]);
const party40 = tiers([6, 89900], [12, 129900]);
const party150 = tiers([6, 159900], [12, 239900]);
const smallRoom = hotel(59900, [3, 39900]);

const T0 = Date.UTC(2026, 11, 16, 12, 0, 0);
const at = (h: number, m = 0) => T0 + (h * 60 + m) * 60_000;
const one = (plan: RoomFeePlan, room = 'F301'): FeeSegment[] => [{ startMs: T0, plan, room }];

function quote(segments: FeeSegment[], endMs: number, choice: FeeChoice | null = null): FeeQuote {
  const q = roomFeeQuote(segments, endMs, choice);
  if (typeof q === 'string') throw new Error(q);
  return q;
}
const yuan = (q: FeeQuote) => q.amount / 100;

describe('第 4.5 节的算例', () => {
  it('双人足浴房：起开、整点后 10 分钟内不加收、过了按下一整小时', () => {
    const q = quote(one(footTwo), at(1, 30));
    expect(yuan(q)).toBe(176);
    expect(feeQuoteText(q)).toBe('起开 2 小时 ¥176');
    expect(yuan(quote(one(footTwo), at(3, 5)))).toBe(264);
    expect(feeQuoteText(quote(one(footTwo), at(3, 5)))).toBe('3 小时 ¥264');
    expect(yuan(quote(one(footTwo), at(3, 15)))).toBe(352);
  });

  it('双人足浴房：超过 7 小时 10 分转 12 小时套餐 ¥699，12 小时 30 分 ¥787，24 小时 ¥1398', () => {
    expect(yuan(quote(one(footTwo), at(7, 10)))).toBe(616);
    const q = quote(one(footTwo), at(7, 11));
    expect(yuan(q)).toBe(699);
    expect(feeQuoteText(q)).toBe('12 小时套餐 ¥699');
    expect(q.untilMs).toBe(at(12));
    expect(feeRoundText(q)).toBe('12 小时套餐');
    expect(feeRoundText(quote(one(footTwo), at(3, 5)))).toBeNull();
    const q2 = quote(one(footTwo), at(12, 30));
    expect(yuan(q2)).toBe(787);
    expect(feeQuoteText(q2)).toBe('12 小时套餐 ¥699 + 1 小时 ¥88 = ¥787');
    expect(q2.untilMs).toBeNull();
    expect(feeRoundText(q2)).toBeNull();
    const q3 = quote(one(footTwo), at(24));
    expect(yuan(q3)).toBe(1398);
    expect(feeQuoteText(q3)).toBe('12 小时套餐 ¥699 × 2 = ¥1,398');
  });

  it('双人足浴房 2 小时后换四人足浴棋牌房再 2 小时：2 × 88 + 2 × 128 = ¥432，不重新起开', () => {
    const segs: FeeSegment[] = [
      { startMs: T0, plan: footTwo, room: 'F301' },
      { startMs: at(2), plan: footFour, room: 'F312' },
    ];
    const q = quote(segs, at(4));
    expect(yuan(q)).toBe(432);
    expect(feeQuoteText(q)).toBe('F301 2 小时 ¥176 + F312 2 小时 ¥256 = ¥432');
    // 换过去 5 分钟就结束：还在第 3 小时的宽限里，只收旧房 2 小时
    expect(yuan(quote(segs, at(2, 5)))).toBe(176);
  });

  it('轰趴房 70 平：选 6 小时用了 7 小时升 12 小时档 ¥1599；13 小时 ¥1599 + 6 小时档 ¥999', () => {
    const q = quote(one(party70, 'H203'), at(7), { kind: 'package', hours: 6 });
    expect(yuan(q)).toBe(1599);
    expect(feeQuoteText(q)).toBe('12 小时档 ¥1,599');
    expect(q.untilMs).toBe(at(12));
    expect(feeRoundText(q)).toBe('12 小时档');
    const q2 = quote(one(party70, 'H203'), at(13), { kind: 'package', hours: 6 });
    expect(yuan(q2)).toBe(2598);
    expect(feeQuoteText(q2)).toBe('12 小时档 ¥1,599 + 6 小时档 ¥999 = ¥2,598');
    expect(q2.untilMs).toBe(at(18));
  });

  it('客房小房间钟点：3 小时 20 分超过 3 小时 + 15 分钟，转过夜 ¥599', () => {
    const clock = { kind: 'clock', hours: 3 } as const;
    expect(feeQuoteText(quote(one(smallRoom, 'R01'), at(3, 15), clock))).toBe('钟点 3 小时 ¥399');
    expect(feeRoundText(quote(one(smallRoom, 'R01'), at(3, 15), clock))).toBe('钟点 3 小时');
    const q = quote(one(smallRoom, 'R01'), at(3, 20), clock);
    expect(yuan(q)).toBe(599);
    expect(q.overnight).toBe(true);
    expect(feeQuoteText(q)).toBe('钟点超时转过夜 ¥599');
    expect(feeQuoteText(quote(one(smallRoom, 'R01'), at(1), { kind: 'night' }))).toBe('过夜 ¥599');
  });
});

describe('按小时', () => {
  it('整点后几分钟内不加收', () => {
    expect([0, 1, 10, 11, 60, 70, 71, 185].map((m) => billedHours(m, 10))).toEqual([0, 0, 0, 1, 1, 1, 2, 3]);
    expect(billedHours(65, 0)).toBe(2);
  });

  it('刚开始计费就是起开费（FJ7）；不满一分钟的秒不算', () => {
    expect(feeQuoteText(quote(one(footTwo), T0))).toBe('起开 2 小时 ¥176');
    expect(quote(one(footTwo), at(3, 10) + 59_000).usedMinutes).toBe(190);
    expect(yuan(quote(one(footTwo), at(3, 10) + 59_000))).toBe(264);
  });

  it('没设起开的至少收一小时；不封顶的一直按小时', () => {
    const noMin = hourly(6800, [], { minHours: 0 });
    expect(feeQuoteText(quote(one(noMin), at(0, 5)))).toBe('1 小时 ¥68');
    expect(yuan(quote(one(chess), at(30)))).toBe(30 * 68);
  });

  it('满额转：一样多也转；套餐用完接着按小时、再满再转', () => {
    const even = hourly(10000, [[6, 60000]]);
    const q = quote(one(even), at(5, 30));
    expect(feeQuoteText(q)).toBe('6 小时套餐 ¥600');
    // 12 小时 30 分：两轮套餐后 30 分钟过了宽限，再收 1 小时
    expect(feeQuoteText(quote(one(even), at(12, 30)))).toBe('6 小时套餐 ¥600 × 2 + 1 小时 ¥100 = ¥1,300');
    // 套餐用完 5 分钟：宽限里，不加收
    expect(yuan(quote(one(footTwo), at(12, 5)))).toBe(699);
  });

  it('几档满额转取最省的接法', () => {
    const two = hourly(8800, [
      [6, 39900],
      [12, 69900],
    ]);
    expect(feeQuoteText(quote(one(two), at(5)))).toBe('6 小时套餐 ¥399');
    expect(feeQuoteText(quote(one(two), at(7)))).toBe('6 小时套餐 ¥399 + 1 小时 ¥88 = ¥487');
    expect(feeQuoteText(quote(one(two), at(11)))).toBe('12 小时套餐 ¥699');
  });

  it('换房以后转套餐按现在这间房的套餐价，起开、转套餐从第一次开始计费算', () => {
    const segs: FeeSegment[] = [
      { startMs: T0, plan: footTwo, room: 'F301' },
      { startMs: at(3), plan: footFour, room: 'F312' },
    ];
    // 3 × 88 + 6 × 128 = 1032 ≥ 1099？不到，照按小时
    expect(yuan(quote(segs, at(9)))).toBe(3 * 88 + 6 * 128);
    // 3 × 88 + 7 × 128 = 1160 ≥ 1099：转四人房的 12 小时套餐
    const q = quote(segs, at(10));
    expect(feeQuoteText(q)).toBe('F312 12 小时套餐 ¥1,099');
    expect(q.untilMs).toBe(at(12));
    // 起开 2 小时没满就换房：第 2 小时按新房的价，不重新起开
    const early: FeeSegment[] = [
      { startMs: T0, plan: footTwo, room: 'F301' },
      { startMs: at(0, 30), plan: footFour, room: 'F312' },
    ];
    const q2 = quote(early, at(1));
    expect(yuan(q2)).toBe(88 + 128);
    expect(feeQuoteText(q2)).toBe('F301 1 小时 ¥88 + F312 1 小时 ¥128 = ¥216（起开）');
  });
});

describe('只卖套餐', () => {
  it('选的档没超就收这一档；用得少不退', () => {
    expect(feeQuoteText(quote(one(party70, 'H203'), at(1), { kind: 'package', hours: 6 }))).toBe('6 小时档 ¥999');
    expect(feeQuoteText(quote(one(party70, 'H203'), at(1), { kind: 'package', hours: 12 }))).toBe('12 小时档 ¥1,599');
    // 超出 10 分钟内不升档（宽限照收费方案，默认 10 分钟）
    expect(yuan(quote(one(party70, 'H203'), at(6, 10), { kind: 'package', hours: 6 }))).toBe(999);
    expect(yuan(quote(one(party70, 'H203'), at(6, 11), { kind: 'package', hours: 6 }))).toBe(1599);
  });

  it('超过最长的一档：按最长的一档一档收，零头加盖得住的最便宜一档', () => {
    expect(feeQuoteText(quote(one(party70, 'H203'), at(25), { kind: 'package', hours: 6 }))).toBe('12 小时档 ¥1,599 × 2 + 6 小时档 ¥999 = ¥4,197');
    expect(yuan(quote(one(party70, 'H203'), at(24, 10), { kind: 'package', hours: 6 }))).toBe(1599 * 2);
  });

  it('换房按新房同一档补差价，只补不退（FJ43）', () => {
    const toBig: FeeSegment[] = [
      { startMs: T0, plan: party40, room: 'H210' },
      { startMs: at(2), plan: party70, room: 'H203' },
    ];
    expect(feeQuoteText(quote(toBig, at(4), { kind: 'package', hours: 6 }))).toBe('H203 6 小时档 ¥999');
    const toSmall: FeeSegment[] = [
      { startMs: T0, plan: party150, room: 'H201' },
      { startMs: at(2), plan: party40, room: 'H210' },
    ];
    const q = quote(toSmall, at(4), { kind: 'package', hours: 6 });
    expect(yuan(q)).toBe(1599);
    expect(q.keptFrom).toBe('H201');
    expect(feeQuoteText(q)).toBe('H201 6 小时档 ¥1,599（换房只补不退）');
    expect(q.untilMs).toBe(at(6));
    // 换到小房以后超时升档：小房 12 小时档 ¥1299 还是没到大房 6 小时档，照收 ¥1599
    expect(yuan(quote(toSmall, at(7), { kind: 'package', hours: 6 }))).toBe(1599);
  });
});

describe('算不了的写原因', () => {
  it('没开始、没定价、没选档', () => {
    expect(roomFeeQuote([], T0)).toBe('还没开始计费');
    expect(roomFeeQuote(one({ ...footTwo, hourPrice: null }), at(1))).toBe('F301 没定每小时价');
    expect(roomFeeQuote(one(party70, 'H203'), at(1))).toBe('只卖套餐的房要先选一档');
    expect(roomFeeQuote(one(party70, 'H203'), at(1), { kind: 'package', hours: 8 })).toBe('H203 没有 8 小时的档');
    expect(roomFeeQuote(one(smallRoom, 'R01'), at(1))).toBe('客房要选过夜或钟点');
    expect(roomFeeQuote(one(smallRoom, 'R01'), at(1), { kind: 'clock', hours: 4 })).toBe('R01 没有 4 小时的钟点');
  });

  it('换房前后收费方式不一样、时刻颠倒、超过 90 天', () => {
    const mixed: FeeSegment[] = [
      { startMs: T0, plan: footTwo, room: 'F301' },
      { startMs: at(1), plan: party70, room: 'H203' },
    ];
    expect(roomFeeQuote(mixed, at(2))).toBe('换房前后收费方式不一样，先结束计费再换');
    expect(roomFeeQuote([...one(footTwo), { startMs: at(3), plan: footFour, room: 'F312' }], at(2))).toBe('换房的时刻要按先后、不能晚于结束');
    expect(roomFeeQuote(one(footTwo), at(24 * 91))).toBe('计费超过 90 天，核对开始计费的时刻');
  });

  it('不收房费的房：0', () => {
    const q = quote(one(base), at(5));
    expect(q.amount).toBe(0);
    expect(feeQuoteText(q)).toBe('不收房费');
  });
});

describe('开房能选的与价格总览的试算', () => {
  it('只卖套餐列几档，客房列过夜与钟点，按小时不用选', () => {
    expect(feeChoicesOf(party70).map((o) => o.label)).toEqual(['6 小时档 ¥999', '12 小时档 ¥1,599']);
    expect(feeChoicesOf(smallRoom).map((o) => [o.value, o.label])).toEqual([
      ['night', '过夜 ¥599'],
      ['clock:3', '钟点 3 小时 ¥399'],
    ]);
    expect(feeChoicesOf(footTwo)).toEqual([]);
  });

  it('试算：几小时几分，没选的按第一项；填得不对说哪里', () => {
    const room = { name: '双人足浴房' };
    const q = tryFee(room, footTwo, '3', '15', '');
    expect(typeof q !== 'string' && feeQuoteText(q)).toBe('4 小时 ¥352');
    const q2 = tryFee({ name: '轰趴房' }, party70, '7', '', '');
    expect(typeof q2 !== 'string' && feeQuoteText(q2)).toBe('12 小时档 ¥1,599');
    const q3 = tryFee({ name: '小房间' }, smallRoom, '3', '20', 'clock:3');
    expect(typeof q3 !== 'string' && feeQuoteText(q3)).toBe('钟点超时转过夜 ¥599');
    expect(tryFee(room, footTwo, '3', '60', '')).toBe('用时填整数：几小时、几分（0–59）');
    expect(tryFee(room, footTwo, '1.5', '', '')).toBe('用时填整数：几小时、几分（0–59）');
  });
});
