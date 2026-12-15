// 后台「休息大厅分区与床位」按排列床位（店主 2026-12-14：分区不再自己建「第几排」，按床位号的排 L1 排分，docs/CRM_ROOM_FLOW.md 第 50 节；
// 2026-12-11 的多选放进分区随之去掉）；房态页的分区那一行只在休息大厅页签出、按排分。不要数据库。
import { describe, expect, it } from 'vitest';
import { test } from './steps';
import { compareLobbyRows, lobbyRowName, lobbyRowOf } from '../src/shared/room-center';
import { bedGroups, bedRowOf } from '../src/client/features/admin/hallBedSelect';
import { isLobbyBed, zoneBedsOf } from '../src/client/features/frontline/roomDeskModel';

const bed = (spaceId: number, code: string, bedNo: string | null = null) => ({ spaceId, code, bedNo });
const BEDS = [bed(1, 'L201'), bed(2, 'L102'), bed(3, 'L103'), bed(4, 'X9', 'L101'), bed(5, 'L202'), bed(6, 'S1'), bed(7, 'M105')];

test('床位的排', async ({ step }) => {
  await step('排按床位号（改过床位号的按床位号）：字母 + 第一位数字；只有字母、数字不到两位的分不出', () => {
    expect(BEDS.map(bedRowOf)).toEqual(['L2', 'L1', 'L1', 'L1', 'L2', null, 'M1']);
    expect(lobbyRowOf(' l305 ')).toBe('L3');
    expect(lobbyRowOf('BED')).toBeNull();
    expect(lobbyRowName('L1')).toBe('L1排');
    expect(['L10', 'M1', 'L2', 'L1'].sort(compareLobbyRows)).toEqual(['L1', 'L2', 'L10', 'M1']);
  });
  await step('后台按排分组：排按字母、数字，组里照床位的先后，分不出排的放最后；只有一排也分（排名照写）', () => {
    expect(bedGroups(BEDS).map((g) => [g.row, g.beds.map((b) => b.spaceId)])).toEqual([
      ['L1', [2, 3, 4]],
      ['L2', [1, 5]],
      ['M1', [7]],
      [null, [6]],
    ]);
    expect(bedGroups([bed(1, 'L101'), bed(2, 'L102')]).map((g) => g.row)).toEqual(['L1']);
    expect(bedGroups([])).toEqual([]);
  });
});

// 房态页的分区那一行（店主 2026-12-11：「休息大厅排位信息应该只显示在康美养生里的休息大厅模块」）。
// 拦的缺陷：看板上开单即占用的棋牌房、轰趴房 kind 也是 hall，被当成床位——足浴房（里面有棋牌房）、轰趴房、「全部」页签都多出一行分区。
describe('房态页的休息大厅分区那一行', () => {
  const r = (code: string, kind: 'service' | 'hall' | 'party', businessType: string) => ({ code, kind, businessType });
  const tab = [r('C301', 'service', '足浴'), r('E301', 'hall', '棋牌房'), r('P210', 'hall', '轰趴房'), r('L101', 'hall', '休息大厅'), r('X201', 'hall', '大厅电竞')];

  it('只数休息大厅的床位（棋牌房、轰趴房、大厅电竞不算）；「全部」页签没有', () => {
    expect(zoneBedsOf(tab, false).map((x) => x.code)).toEqual(['L101']);
    expect(tab.filter(isLobbyBed).map((x) => x.code)).toEqual(['L101']);
    expect(zoneBedsOf(tab, true)).toEqual([]);
    expect(zoneBedsOf(tab.slice(0, 3), false)).toEqual([]);
  });
});
