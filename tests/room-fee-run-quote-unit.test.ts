// 房间价格表 5e-1：计费单怎么算（@shared/room-fee-run-quote）。旧快照照第 3 批的算法一分不变；价格表快照照 5a。纯函数，不连库。
import { describe, expect, it } from 'vitest';
import { DEFAULT_STORE_TIMEZONE } from '../src/shared/business-date';
import { feeQuoteText, roomFeeQuote } from '../src/shared/room-fee-calc';
import { feeRunQuoteOf, feeStartPreview, priceChoicesOf, priceStartProblem, type FeeRunQuote } from '../src/shared/room-fee-run-quote';
import type { RoomFeePlan } from '../src/shared/room-fees';
import { fullPricePlan, type PlanClock } from '../src/shared/room-price-plan';

const CLOCK: PlanClock = { timeZone: DEFAULT_STORE_TIMEZONE, businessStartHour: 6 };
const at = (s: string) => new Date(`${s}+08:00`).getTime();
const iso = (s: string) => new Date(at(s)).toISOString();
const M = 60_000;
const ok = (q: FeeRunQuote | string): FeeRunQuote => {
  if (typeof q === 'string') throw new Error(q);
  return q;
};

const LEGACY: RoomFeePlan = {
  mode: 'hourly',
  hourPrice: 8800,
  minHours: 2,
  graceMinutes: 10,
  autoPackage: true,
  nightPrice: null,
  packages: [{ hours: 12, price: 69900 }],
  openAsk: 'ask',
  freeForService: true,
  corkage: false,
  capacityBlock: false,
};

describe('旧快照（5e 以前开始计费的单）：照第 3 批的算法，一分不变', () => {
  it('跟 roomFeeQuote 逐分钟一样（起开、按小时、满额转套餐）', () => {
    const start = at('2026-12-16T20:00');
    for (const minutes of [0, 30, 130, 131, 195, 600, 13 * 60 + 5, 30 * 60]) {
      const end = start + minutes * M;
      const old = roomFeeQuote([{ startMs: start, plan: LEGACY, room: 'F301' }], end);
      if (typeof old === 'string') throw new Error(old);
      const q = ok(feeRunQuoteOf([{ at: new Date(start).toISOString(), room: 'F301', plan: LEGACY }], null, end, CLOCK));
      expect([q.amount, q.text, q.priced]).toEqual([old.amount, feeQuoteText(old), false]);
    }
  });
  it('换过房的旧单照旧分段', () => {
    const segs = [
      { at: iso('2026-12-16T20:00'), room: 'F301', plan: LEGACY },
      { at: iso('2026-12-16T21:30'), room: 'F302', plan: { ...LEGACY, hourPrice: 9900 } },
    ];
    const end = at('2026-12-16T23:40');
    const old = roomFeeQuote(
      segs.map((s) => ({ startMs: Date.parse(s.at), plan: s.plan, room: s.room })),
      end,
    );
    expect(ok(feeRunQuoteOf(segs, null, end, CLOCK)).amount).toBe(typeof old === 'string' ? NaN : old.amount);
  });
});

describe('价格表快照：照 5a', () => {
  const hourly = fullPricePlan({ mode: 'hourly', startPrice: 18800, startHours: 2, hourPrice: 8800, capPrice: 79900, capHours: 12 });
  const seg = (plan = hourly, extra = {}) => [{ at: iso('2026-12-16T14:00'), room: 'F301', price: { plan, department: '足浴包房', ...extra } }];

  it('按小时：起开价单独一格，3 小时 15 分收 364；开始那一刻先挂 188（起开 2 小时）', () => {
    expect(ok(feeRunQuoteOf(seg(), null, at('2026-12-16T17:15'), CLOCK))).toMatchObject({ amount: 36400, priced: true, text: '起开 2 小时 ¥188 + 之后 2 小时 ¥176 = ¥364' });
    expect(ok(feeRunQuoteOf(seg(), null, at('2026-12-16T14:00'), CLOCK))).toMatchObject({ amount: 18800, startHours: 2 });
    expect(feeStartPreview({ price: hourly }, at('2026-12-16T14:00'), CLOCK)).toEqual({ choices: [], startText: '起开 2 小时 ¥188' });
  });
  it('按小时带纯数字过夜价：过 0 点这一晚最多收过夜价，卡片写「过夜」到次日 12:00', () => {
    const plan = fullPricePlan({ mode: 'hourly', startPrice: 18800, startHours: 2, hourPrice: 8800, overnightPrice: 49900 });
    const q = ok(feeRunQuoteOf([{ at: iso('2026-12-16T22:00'), room: 'F301', price: { plan, department: '棋牌房' } }], null, at('2026-12-17T08:00'), CLOCK));
    expect([q.amount, q.round, q.untilMs]).toEqual([49900, '过夜', at('2026-12-17T12:00')]);
  });
  it('只卖套餐：要先选档；卡片写这一档到几点', () => {
    const plan = fullPricePlan({
      mode: 'package',
      tiers: [
        { hours: 6, price: 99900 },
        { hours: 12, price: 159900 },
      ],
    });
    expect(priceChoicesOf(plan).map((c) => c.value)).toEqual(['package:6', 'package:12']);
    expect(feeRunQuoteOf(seg(plan), null, at('2026-12-16T15:00'), CLOCK)).toMatch(/先选一档/);
    const q = ok(feeRunQuoteOf(seg(plan), { kind: 'package', hours: 6 }, at('2026-12-16T15:00'), CLOCK));
    expect([q.amount, q.round, q.untilMs]).toEqual([99900, '6 小时档', at('2026-12-16T20:00')]);
    expect(ok(feeRunQuoteOf(seg(plan), { kind: 'package', hours: 6 }, at('2026-12-17T03:00'), CLOCK)).amount).toBe(159900 + 99900);
  });
  it('按摩后计时：开始计费当一次「还在」，从免费结束起算；又上钟上钟期间不计、下钟后再免费再确认（JG18）', () => {
    const plan = fullPricePlan({ mode: 'massage', hourPrice: 8800, overnightPrice: 49900 });
    const services = [{ startMs: at('2026-12-16T21:00'), endMs: at('2026-12-16T22:30') }];
    const run = [{ at: iso('2026-12-16T23:20'), room: 'F301', price: { plan, department: '按摩房', services, stillHereAt: [at('2026-12-16T23:20')] } }];
    expect(ok(feeRunQuoteOf(run, null, at('2026-12-16T23:40'), CLOCK)).amount).toBe(8800);
    expect(ok(feeRunQuoteOf(run, null, at('2026-12-17T08:00'), CLOCK)).amount).toBe(49900);
    // 23:30 又上钟、00:30 下钟：23:00–23:30 收一小时，再免费到 01:00，没再确认的不收、标待确认
    const later = [{ startMs: at('2026-12-16T23:30'), endMs: at('2026-12-17T00:30') }];
    const q = ok(feeRunQuoteOf(run, null, at('2026-12-17T02:00'), CLOCK, later));
    expect([q.amount, q.pending, q.round]).toEqual([8800, true, null]);
  });
  it('客房、按人按小时这一批不在这里开始计费；不收的不收', () => {
    expect(priceStartProblem(fullPricePlan({ mode: 'hotel', startPrice: 49900, startHours: 3, overnightPrice: 69900 }))).toMatch(/入住单或使用单/);
    expect(ok(feeRunQuoteOf(seg(fullPricePlan({ mode: 'free' })), null, at('2026-12-16T18:00'), CLOCK)).amount).toBe(0);
  });
  it('换个门店时区照门店的 0 点算，不按进程时区', () => {
    const plan = fullPricePlan({ mode: 'hourly', startPrice: 18800, startHours: 2, hourPrice: 8800, overnightPrice: 49900 });
    const tz9: PlanClock = { timeZone: 'Asia/Tokyo', businessStartHour: 6 };
    const at9 = (s: string) => new Date(`${s}+09:00`).getTime();
    const q = ok(feeRunQuoteOf([{ at: new Date(at9('2026-12-16T22:00')).toISOString(), room: 'F301', price: { plan, department: '棋牌房' } }], null, at9('2026-12-17T08:00'), tz9));
    expect(q.amount).toBe(49900);
  });
});
