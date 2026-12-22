// 项目安排刷手牌（店主 2026-12-16：「项目安排也要改可以支持刷手牌，光标在哪列就填入哪列」，docs/CRM_ROOM_FLOW.md 第 62 节，
// PENDING_DECISIONS DV8、DV9）：刷到的一张牌填进哪一位（placeSwipe），不要数据库。
// 拦的是：光标放在第 2 位却填进了第 1 位；光标不在哪一位时把已经填好的那一位换掉；同一张牌填进两位；
// 刷卡（含被拒的那一下）把那一位关联的技师预约弄丢，或换了牌还挂着上一位客人的预约（#693 加的预约与点钟方式）。
import { describe, expect, it } from 'vitest';
import type { RoomGuestBooking } from '../src/shared/room-center';
import { blankRow, placeSwipe, swipeFillPatch, swipeSnapshot, type ArrangeRow } from '../src/client/features/frontline/roomArrangeModel';

const row = (id: string, tag = ''): ArrangeRow => ({ ...blankRow(id), tag });
const MAX = 8;
const at = (focused: string | null, touched: string | null = null, max = MAX) => ({ focused, touched, max });

describe('光标在哪一位就填哪一位', () => {
  it('光标在第 2 位（手牌还空着）：填第 2 位，不填第一位空着的', () => {
    expect(placeSwipe([row('a'), row('b')], 'A8071', at('b'))).toEqual({ kind: 'fill', rowId: 'b', n: 2, replaced: null });
  });

  it('光标在已经有手牌的那一位：换成这一张，写出原来的牌号', () => {
    expect(placeSwipe([row('a', 'A8071'), row('b')], 'A8072', at('a'))).toEqual({ kind: 'fill', rowId: 'a', n: 1, replaced: 'A8071' });
  });

  it('光标所在的那一位本来就是这张牌：照样填（重新查一次客人），不算换；框里小写、带空格的按牌号比', () => {
    expect(placeSwipe([row('a', ' a8071 '), row('b')], 'A8071', at('a'))).toEqual({ kind: 'fill', rowId: 'a', n: 1, replaced: null });
  });

  it('这张牌已经在别的一位：不填，说在第几位', () => {
    expect(placeSwipe([row('a', 'A8071'), row('b')], 'A8071', at('b'))).toEqual({ kind: 'elsewhere', n: 1 });
    expect(placeSwipe([row('a', 'A8071'), row('b')], 'A8071', at(null))).toEqual({ kind: 'elsewhere', n: 1 });
  });

  it('光标所在的那一位已经删掉了（id 对不上）：当光标不在哪一位里', () => {
    expect(placeSwipe([row('a', 'A8071'), row('b')], 'A8072', at('gone'))).toEqual({ kind: 'fill', rowId: 'b', n: 2, replaced: null });
  });
});

describe('光标不在哪一位里（iPad 点按钮不留光标、光标在底栏）', () => {
  it('刚点过的那一位手牌还空着：填它', () => {
    expect(placeSwipe([row('a'), row('b'), row('c')], 'A8071', at(null, 'c'))).toEqual({ kind: 'fill', rowId: 'c', n: 3, replaced: null });
  });

  it('刚点过的那一位已经有手牌：不换掉它，填第一位空着的', () => {
    expect(placeSwipe([row('a', 'A8071'), row('b'), row('c')], 'A8072', at(null, 'a'))).toEqual({ kind: 'fill', rowId: 'b', n: 2, replaced: null });
  });

  it('连着刷几张：一张一张填进空着的几位', () => {
    let rows = [row('a'), row('b')];
    for (const [code, n] of [
      ['A8071', 1],
      ['A8072', 2],
    ] as const) {
      const got = placeSwipe(rows, code, at(null));
      expect(got).toEqual({ kind: 'fill', rowId: rows[n - 1]!.id, n, replaced: null });
      rows = rows.map((r, i) => (i === n - 1 ? { ...r, tag: code } : r));
    }
    // 都有手牌了、还没到上限：加一位
    expect(placeSwipe(rows, 'A8073', at(null))).toEqual({ kind: 'add' });
  });

  it('都有手牌了、已经到上限：不填', () => {
    expect(placeSwipe([row('a', 'A8071'), row('b', 'A8072')], 'A8073', at(null, 'a', 2))).toEqual({ kind: 'full' });
  });

  it('到了上限、光标在某一位里：照样换那一位', () => {
    expect(placeSwipe([row('a', 'A8071'), row('b', 'A8072')], 'A8073', at('b', null, 2))).toEqual({ kind: 'fill', rowId: 'b', n: 2, replaced: 'A8072' });
  });
});

describe('刷卡与关联的技师预约（#693）', () => {
  const booking: RoomGuestBooking = {
    id: 1,
    bookingNo: 'TB001',
    bookingType: 'store',
    status: 'confirmed',
    stage: 'ready',
    startsAt: '2026-12-16T06:00:00.000Z',
    technicianId: 7,
    techNo: '007',
    techName: '甲',
    itemId: null,
    itemName: null,
    itemTier: null,
    defaultCallType: 'call',
    note: '',
  };
  const booked = (id: string, tag: string): ArrangeRow => ({ ...row(id, tag), booking, guestMassageOrderId: 42, callType: 'call' });

  it('刷卡前记下预约、对客按摩单与点钟方式：读卡器打进手牌框清掉的，认出是刷卡后能整个恢复', () => {
    const saved = swipeSnapshot([booked('a', 'A8071'), row('b')]);
    expect(saved.get('a')).toEqual({ tag: 'A8071', guest: null, lookupError: null, booking, guestMassageOrderId: 42, callType: 'call' });
    expect(saved.get('b')).toEqual({ tag: '', guest: null, lookupError: null, booking: null, guestMassageOrderId: null, callType: 'designated' });
  });

  it('换了一张牌：与手敲改手牌一样清掉预约与对客按摩单、点钟方式回到点钟', () => {
    expect(swipeFillPatch(booked('a', 'A8071'), 'A8072')).toEqual({ tag: 'A8072', guest: null, lookupError: null, booking: null, guestMassageOrderId: null, callType: 'designated' });
    // 空着的一位填进第一张牌也按换牌算（本来就没有预约）
    expect(swipeFillPatch(row('b'), 'A8072')).toEqual({ tag: 'A8072', guest: null, lookupError: null, booking: null, guestMassageOrderId: null, callType: 'designated' });
  });

  it('同一张牌再刷（框里小写、带空格也算同一张）：只重查客人，预约留着', () => {
    expect(swipeFillPatch(booked('a', ' a8071 '), 'A8071')).toEqual({ tag: 'A8071', guest: null, lookupError: null });
  });
});
