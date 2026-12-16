// 座位屏（技师板块第 6 批）页面与服务端共用的算法：几张榜怎么排、筛选在排名之后、今天休息的只在三张榜里灰显（JF25）；
// 「结果待确认」的本机记录只认下单这一种请求的封闭格式。秒级用例，不连数据库。

import { describe, expect, it } from 'vitest';
import { seatBoardOf, seatStatusText, type SeatTech } from '../src/shared/seat-screen';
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
  isNew: false,
  popularity: 0,
  overallRank: id,
  ...patch,
});

const techs = [
  tech(1, { popularity: 3 }),
  tech(2, { popularity: 9, status: 'busy', freeInMinutes: 25 }),
  tech(3, { popularity: 9, status: 'off', kind: 'SPA' }),
  tech(4, { popularity: 1, isNew: true, hiredDays: 30 }),
  tech(5, { popularity: 1, isNew: true, hiredDays: 10, status: 'busy' }),
];
const ids = (r: { tech: SeatTech; rank: number | null }[]) => r.map((x) => [x.tech.id, x.rank]);
const all = { kind: null, idleOnly: false };

describe('座位屏的榜', () => {
  it('人气榜按人气值、同分按综合名次；今天休息的照列（JF25）', () => {
    expect(ids(seatBoardOf(techs, 'popular', all))).toEqual([
      [2, 1],
      [3, 2],
      [1, 3],
      [4, 4],
      [5, 5],
    ]);
  });
  it('新人榜只列新人，同分入职晚的在前；综合榜按综合名次', () => {
    expect(ids(seatBoardOf(techs, 'new', all))).toEqual([
      [5, 1],
      [4, 2],
    ]);
    expect(seatBoardOf(techs, 'overall', all).map((x) => x.tech.id)).toEqual([1, 2, 3, 4, 5]);
  });
  it('全部技师只列今天在店的、空闲的在前，不写名次', () => {
    expect(ids(seatBoardOf(techs, 'all', all))).toEqual([
      [1, null],
      [4, null],
      [2, null],
      [5, null],
    ]);
  });
  it('工种筛选在排名之前、只看空闲在排名之后（筛掉的人不让后面的进位）', () => {
    expect(ids(seatBoardOf(techs, 'popular', { kind: null, idleOnly: true }))).toEqual([
      [1, 3],
      [4, 4],
    ]);
    expect(ids(seatBoardOf(techs, 'popular', { kind: 'SPA', idleOnly: false }))).toEqual([[3, 1]]);
  });
  it('每张榜最多 10 位', () => {
    const many = Array.from({ length: 14 }, (_, i) => tech(i + 1, { popularity: i }));
    expect(seatBoardOf(many, 'popular', all)).toHaveLength(10);
    expect(seatBoardOf(many, 'all', all)).toHaveLength(14);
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
