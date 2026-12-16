// 项目安排刷手牌（店主 2026-12-16：「项目安排也要改可以支持刷手牌，光标在哪列就填入哪列」，docs/CRM_ROOM_FLOW.md 第 61 节，
// PENDING_DECISIONS DV8、DV9）：刷到的一张牌填进哪一位（placeSwipe），不要数据库。
// 拦的是：光标放在第 2 位却填进了第 1 位；光标不在哪一位时把已经填好的那一位换掉；同一张牌填进两位。
import { describe, expect, it } from 'vitest';
import { blankRow, placeSwipe, type ArrangeRow } from '../src/client/features/frontline/roomArrangeModel';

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
