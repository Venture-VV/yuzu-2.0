// 座位屏（技师板块第 6 批）页面与服务端共用的算法：照第 5 批给的名次画榜、筛选在名次之后、全部技师照 all 的顺序；
// 「结果待确认」的本机记录只认下单这一种请求的封闭格式。秒级用例，不连数据库。

import { describe, expect, it } from 'vitest';
import { seatBoardOf, seatStatusText, type SeatBoardRow, type SeatRankEntry, type SeatTech, type SeatView } from '../src/shared/seat-screen';
import { seatOpLabel, SEAT_ORDER_URL } from '../src/client/features/seat-screen/seatOps';

const tech = (id: number, patch: Partial<SeatTech>): SeatTech => ({
  id,
  techNo: String(id).padStart(2, '0'),
  name: `技师${id}`,
  kind: '足疗',
  gradeLabel: '专业技师',
  star: 4,
  photos: ['/p'],
  intro: '',
  specialties: [],
  status: 'idle',
  freeInMinutes: null,
  hiredDays: 400,
  yearsInStore: 1,
  isNew: false,
  popularity: 0,
  ...patch,
});
const entry = (techId: number, rank: number | null, value: number | null = null, pinned = false): SeatRankEntry => ({ techId, rank, podium: null, pinned, value });

const view: Pick<SeatView, 'techs' | 'boards' | 'all'> = {
  techs: [tech(1, {}), tech(2, { status: 'busy', freeInMinutes: 25 }), tech(3, { status: 'off', kind: 'SPA' }), tech(4, { isNew: true, hiredDays: 30 })],
  boards: {
    popular: [entry(2, 1, 9), entry(3, 2, 9), entry(1, 3, 3)],
    overall: [entry(1, 1), entry(2, 2), entry(3, 3)],
    newcomer: [entry(4, null, 30, true)],
  },
  all: [1, 4, 2, 99],
};
const rows = (r: SeatBoardRow[]) => r.map((x) => [x.tech.id, x.rank]);
const all = { kind: null, idleOnly: false };

describe('座位屏的榜（名次照第 5 批服务端给的）', () => {
  it('三张榜照服务端的顺序与名次，今天休息的照列（JF25）；置顶的没有名次', () => {
    expect(rows(seatBoardOf(view, 'popular', all))).toEqual([
      [2, 1],
      [3, 2],
      [1, 3],
    ]);
    expect(seatBoardOf(view, 'newcomer', all)).toMatchObject([{ tech: { id: 4 }, rank: null, pinned: true, value: 30 }]);
  });
  it('全部技师照 all 的顺序、不写名次；墙上没有的编号跳过', () => {
    expect(rows(seatBoardOf(view, 'all', all))).toEqual([
      [1, null],
      [4, null],
      [2, null],
    ]);
  });
  it('工种筛选、只看空闲在名次之后（筛掉的人不让后面的进位）', () => {
    expect(rows(seatBoardOf(view, 'popular', { kind: null, idleOnly: true }))).toEqual([[1, 3]]);
    expect(rows(seatBoardOf(view, 'overall', { kind: 'SPA', idleOnly: false }))).toEqual([[3, 3]]);
  });
  it('状态小字：空闲 / 约 n 分钟后 / 马上空 / 服务中 / 今天休息', () => {
    expect(seatStatusText({ status: 'idle', freeInMinutes: null })).toBe('空闲');
    expect(seatStatusText({ status: 'busy', freeInMinutes: 25 })).toBe('约 25 分钟后');
    expect(seatStatusText({ status: 'busy', freeInMinutes: 1 })).toBe('马上空');
    expect(seatStatusText({ status: 'busy', freeInMinutes: null })).toBe('服务中');
    expect(seatStatusText({ status: 'off', freeInMinutes: null })).toBe('今天休息');
  });
});

describe('座位屏下单的本机记录', () => {
  const key = '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b';
  const body = { clientKey: key, cardUid: 'A1B2C3D4', technicianId: 3, itemId: 7, expectedTotal: 19800, queued: true };
  it('认得的下单请求按内容生成说明', () => {
    expect(seatOpLabel({ key, method: 'POST', url: SEAT_ORDER_URL, body })).toBe('刷手牌下的一单（¥198.00，排下一钟）');
  });
  it('地址、编号、字段对不上的不认（本机存储谁都能改）', () => {
    expect(seatOpLabel({ key, method: 'POST', url: '/api/room-terminal/calls', body })).toBeNull();
    expect(seatOpLabel({ key, method: 'POST', url: SEAT_ORDER_URL, body: { ...body, clientKey: 'x' } })).toBeNull();
    expect(seatOpLabel({ key, method: 'POST', url: SEAT_ORDER_URL, body: { ...body, extra: 1 } })).toBeNull();
    expect(seatOpLabel({ key, method: 'POST', url: SEAT_ORDER_URL, body: { ...body, expectedTotal: -1 } })).toBeNull();
    expect(seatOpLabel({ key, method: 'POST', url: SEAT_ORDER_URL, body: { ...body, cardUid: 'f001' } })).toBeNull();
  });
});
