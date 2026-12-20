// 价格表 5d-2：一行收费的表单草稿 ↔ 收费方案、试算的场景 → 时间线（src/client/features/admin/roomPriceDraft.ts）。
import { describe, expect, it } from 'vitest';
import { roomPriceQuote } from '../src/shared/room-price-plan';
import { planDraftOf, planOfDraft, tryTimeline, zonedMs } from '../src/client/features/admin/roomPriceDraft';

const CLOCK = { timeZone: 'Asia/Shanghai', businessStartHour: 6 };

describe('收费草稿', () => {
  it('来回不丢：金额按元写、存成分；别的收法的格子不提交', () => {
    const plan = { mode: 'hourly' as const, startPrice: 18800, startHours: 2, hourPrice: 8800, capPrice: 79900, capHours: 12 };
    const d = planDraftOf(plan);
    expect(d).toMatchObject({ startPrice: '188', startHours: '2', hourPrice: '88', capPrice: '799' });
    expect(planOfDraft(d)).toMatchObject(plan);
    expect(planOfDraft({ ...planDraftOf(null, 'person'), startPrice: '19', startHours: '1', hourPrice: '19.9' })).toMatchObject({ mode: 'person', capPrice: null, hourPrice: 1990 });
  });
  it('写不对的说哪一格', () => {
    expect(planOfDraft({ ...planDraftOf(null, 'hourly'), hourPrice: '八十八' })).toBe('「之后每小时」要填金额，如 88、19.9');
    expect(planOfDraft({ ...planDraftOf(null, 'package'), tiers: [{ hours: '6', price: '' }] })).toBe('第 1 档要填金额');
    expect(planOfDraft({ ...planDraftOf(null, 'massage'), hourPrice: '88', overnightPrice: '50' })).toBe('过夜价要比每小时贵');
    expect(planOfDraft(planDraftOf(null, 'free'))).toMatchObject({ mode: 'free', tiers: [] });
  });
});

describe('试算场景', () => {
  it('按小时 3 小时 15 分收 364（第 4.2 节算例）', () => {
    const plan = { mode: 'hourly' as const, startPrice: 18800, startHours: 2, hourPrice: 8800, capPrice: 79900, capHours: 12 };
    const tl = tryTimeline(plan, { start: '2026-12-16T14:00', end: '2026-12-16T17:15', tierHours: 0, stay: 'clock', people: 1, stillHere: false }, CLOCK);
    if (typeof tl === 'string') throw new Error(tl);
    const q = roomPriceQuote(plan, tl.timeline, tl.endMs, CLOCK);
    expect(typeof q === 'string' ? q : q.amount).toBe(36400);
  });
  it('按摩后计时：22:30 下钟、23:40 走、点了还在，收 88（第 4.1 节算例）', () => {
    const plan = { mode: 'massage' as const, freeMinutes: 30, hourPrice: 8800, overnightPrice: 49900 };
    const tl = tryTimeline(plan, { start: '2026-12-16T22:30', end: '2026-12-16T23:40', tierHours: 0, stay: 'clock', people: 1, stillHere: true }, CLOCK);
    if (typeof tl === 'string') throw new Error(tl);
    const q = roomPriceQuote(plan, tl.timeline, tl.endMs, CLOCK);
    expect(typeof q === 'string' ? q : q.amount).toBe(8800);
  });
  it('时刻按门店时区读；写不对、走早于开始的报错', () => {
    expect(zonedMs('2026-12-16T00:00', 'Asia/Shanghai')).toBe(Date.parse('2026-12-15T16:00:00Z'));
    expect(zonedMs('12/16 14:00', 'Asia/Shanghai')).toBeNull();
    const plan = { mode: 'hourly' as const, hourPrice: 8800 };
    expect(tryTimeline(plan, { start: '2026-12-16T14:00', end: '2026-12-16T13:00', tierHours: 0, stay: 'clock', people: 1, stillHere: false }, CLOCK)).toBe('走的时刻不能早于开始');
  });
});
