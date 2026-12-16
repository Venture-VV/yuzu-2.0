// 店主 2026-12-15 第 2 批 2e（@shared/room-hotel-link，docs/ROOM_BILLING_1215.md 第 10 节）：不要数据库。
// 客房房间归哪个房型（按房号直接指定 → 选了这间客房房型的 → 管「客房」业态的，只看在用的客房这一类）、客房房型的价钱怎么写、
// 第二个客房房型可以一种业态都不管。

import { describe, expect, it } from 'vitest';
import { categoryProblem, type RoomCategory } from '../src/shared/room-center';
import { hotelCategoryOf, hotelLinkText, hotelTypePriceText, type HotelRoomTypeOption } from '../src/shared/room-hotel-link';

const cat = (id: number, patch: Partial<RoomCategory> = {}): RoomCategory => ({
  id,
  name: `合成${id}`,
  source: 'hotel',
  businessTypes: [],
  sortOrder: id,
  active: true,
  version: 1,
  orderOutlets: null,
  codePrefix: null,
  groupName: '',
  department: null,
  hotelRoomTypeId: null,
  ...patch,
});

describe('客房房间归哪个房型', () => {
  const small = cat(1, { businessTypes: ['客房'], hotelRoomTypeId: 11 });
  const big = cat(2, { hotelRoomTypeId: 12 });
  const off = cat(3, { active: false, hotelRoomTypeId: 13 });
  const foot = cat(4, { source: 'service', businessTypes: ['足浴'] });
  const all = [small, big, off, foot];

  it('按房号直接指定的在先，其次是选了这间客房房型的，再其次是管「客房」业态的', () => {
    expect(hotelCategoryOf(all, { roomTypeId: 12, roomCategoryId: 1 })?.id).toBe(1);
    expect(hotelCategoryOf(all, { roomTypeId: 12, roomCategoryId: null })?.id).toBe(2);
    expect(hotelCategoryOf(all, { roomTypeId: 99, roomCategoryId: null })?.id).toBe(1);
    // 还没有客房房间的空间
    expect(hotelCategoryOf(all, { roomTypeId: null, roomCategoryId: 2 })?.id).toBe(2);
    expect(hotelCategoryOf(all, { roomTypeId: null, roomCategoryId: null })?.id).toBe(1);
  });

  it('停用的、不是客房这一类的不算', () => {
    expect(hotelCategoryOf(all, { roomTypeId: 13, roomCategoryId: 3 })?.id).toBe(1);
    expect(hotelCategoryOf(all, { roomTypeId: 11, roomCategoryId: 4 })?.id).toBe(1);
    expect(hotelCategoryOf([big, foot], { roomTypeId: 99, roomCategoryId: null })).toBeUndefined();
  });

  it('第二个客房房型可以一种业态都不管；别的种类照旧要选', () => {
    expect(categoryProblem('hotel', [])).toBeNull();
    expect(categoryProblem('party', [])).toBe('请至少选一种业态');
    expect(categoryProblem('hotel', ['足浴'])).toContain('客房');
  });
});

describe('客房房型的写法', () => {
  const types: HotelRoomTypeOption[] = [
    { id: 11, name: '合成小房间', kind: 'daily', price: 59900, blockMinutes: null, active: true },
    { id: 12, name: '合成钟点', kind: 'hourly', price: 39900, blockMinutes: 180, active: true },
    { id: 13, name: '合成半钟', kind: 'hourly', price: 9900, blockMinutes: 90, active: false },
  ];

  it('价钱：全天房每晚、钟点房每段', () => {
    expect(hotelTypePriceText(types[0]!)).toBe('全天房 每晚 ¥599.00');
    expect(hotelTypePriceText(types[1]!)).toBe('钟点房 每 3 小时 ¥399.00');
    expect(hotelTypePriceText(types[2]!)).toBe('钟点房 每 90 分钟 ¥99.00');
  });

  it('房型详情：没选、选了、停用了、找不到', () => {
    expect(hotelLinkText({ hotelRoomTypeId: null }, types)).toMatchObject({ missing: true });
    expect(hotelLinkText({ hotelRoomTypeId: 11 }, types)).toEqual({ text: '合成小房间（全天房 每晚 ¥599.00）', missing: false });
    expect(hotelLinkText({ hotelRoomTypeId: 13 }, types)).toEqual({ text: '合成半钟（钟点房 每 90 分钟 ¥99.00），已停用：请换一个', missing: true });
    expect(hotelLinkText({ hotelRoomTypeId: 99 }, types)).toEqual({ text: '选的客房房型找不到了：请重新选', missing: true });
  });
});
