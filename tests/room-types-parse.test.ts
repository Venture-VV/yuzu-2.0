// 房号与「房间号」一格的写法（@shared/room-types，docs/SPACES.md 第 13 节）：区间展开、间数核对、尾号 4、压成区间。
// 第 4 批（店主 2026-12-15 FJ25）起八列的房型台账不再收，整行的读法（房型重复、房号重复、表头）在 tests/room-price-sheet-unit.test.ts。
import { expect } from 'vitest';
import { test } from './steps';
import { capacityOfLabel, compressRooms, expandRoomList, parseRoomNote } from '../src/shared/room-types';

test('房号与房间号的写法', async ({ step }) => {
  await step('验收基线：头疗房的房间号', () => {
    const r = parseRoomNote('单人间：S310—S311（2间）\n双人间：S312—S318（6间）');
    expect(r.errors).toEqual([]);
    expect(r.groups).toEqual([
      { label: '单人间', capacity: 1, rooms: ['S310', 'S311'], skipped: [] },
      // 文档原文 S312—S318 标 6 间：按不含尾号 4 算（SL3）
      { label: '双人间', capacity: 2, rooms: ['S312', 'S313', 'S315', 'S316', 'S317', 'S318'], skipped: ['S314'] },
    ]);
  });
  await step('各种分隔符、单间、半角冒号与括号、后一半只写数字', () => {
    expect(expandRoomList('S310-S312').rooms).toEqual(['S310', 'S311', 'S312']);
    expect(expandRoomList('S310~S311').rooms).toEqual(['S310', 'S311']);
    expect(expandRoomList('S310～312').rooms).toEqual(['S310', 'S311', 'S312']);
    expect(expandRoomList('S310、S315、S320——S321').rooms).toEqual(['S310', 'S315', 'S320', 'S321']);
    expect(expandRoomList('s310 — s311').rooms).toEqual(['S310', 'S311']);
    expect(expandRoomList('A08-A10').rooms).toEqual(['A08', 'A09', 'A10']);
    expect(expandRoomList('S320').rooms).toEqual(['S320']);
    expect(parseRoomNote('双人间:S312-S313(2间)').groups).toEqual([{ label: '双人间', capacity: 2, rooms: ['S312', 'S313'], skipped: [] }]);
    expect(parseRoomNote('S401').groups).toEqual([{ label: '', capacity: null, rooms: ['S401'], skipped: [] }]);
    // 明写的尾号 4 不跳；跳过以后仍对不上照样报错
    expect(parseRoomNote('S312—S313、S314（2间）').errors[0]).toContain('解析出 3 间但标注 2 间');
    expect(parseRoomNote('S310—S318（6间）').errors[0]).toContain('解析出 9 间但标注 6 间');
  });
  await step('写不对的房号与区间给原因', () => {
    expect(expandRoomList('S318—S310').error).toContain('比前面的小');
    expect(expandRoomList('S310—T311').error).toContain('字母不一样');
    expect(expandRoomList('S1—S9999').error).toContain('超过');
    expect(expandRoomList('310').error).toContain('写法不对');
  });
  await step('间数与标注不符', () => {
    expect(parseRoomNote('单人间：S310—S311（2间）\n双人间：S312—S313（6间）').errors).toEqual(['房间备注第 2 行（双人间）解析出 2 间但标注 6 间']);
  });
  await step('压成区间再展开回同样的房号（不丢不重）', () => {
    const codes = ['S312', 'S313', 'S314', 'S320', 'S401', 'A08', 'A09', 'A10'];
    expect(compressRooms(codes)).toBe('S312—S314、S320、S401、A08—A10');
    expect(expandRoomList(compressRooms(codes)).rooms).toEqual(codes);
    expect(compressRooms(['S1', 'S2', 'S3', 'S5'])).toBe('S1—S3、S5');
  });
  await step('几人房', () => {
    expect(capacityOfLabel('单人间')).toBe(1);
    expect(capacityOfLabel('双人间')).toBe(2);
    expect(capacityOfLabel('6人间')).toBe(6);
    expect(capacityOfLabel('大床房')).toBeNull();
  });
});
