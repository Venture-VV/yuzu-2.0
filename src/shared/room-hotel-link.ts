// 房间第 2 批 2e（店主 2026-12-15 FJ23、FJ28，docs/ROOM_BILLING_1215.md 第 10 节）：客房这一类的房型挂一个客房房型（room_types，带每晚房价），
// 「新房费计价」打开以前客房照旧按客房房型收；在这个房型下建的客房自动建客房房间、挂上它，房间移到别的房型时客房房型跟着改，对不上的列出来。
// 客房房间归哪个房型：按房号直接指定的（空间的 room_category_id）在先，其次是选了这间挂的客房房型的那个房型，都没有归管「客房」业态的那个。

import { formatYuan } from './money';
import { ROOM_KIND_LABELS, type RoomKind as HotelKind } from './rooms';
import { ROOM_BUSINESS_TYPE } from './spaces';
import type { RoomCategory } from './room-center';

/** 能挂给房型的客房房型（「房间 → 客房」里建的） */
export interface HotelRoomTypeOption {
  id: number;
  name: string;
  kind: HotelKind;
  /** 分：全天房每晚、钟点房每段 */
  price: number;
  /** 钟点房每段分钟；全天房为 null */
  blockMinutes: number | null;
  active: boolean;
}

/** 一间客房房间（在用的）：挂的客房房型与归在哪个房型 */
export interface HotelRoomRow {
  roomId: number;
  roomNo: string;
  spaceId: number | null;
  /** 房间挂的客房房型：入住按它收 */
  typeId: number;
  typeName: string;
  /** 归在哪个房型（客房这一类的）；一个在用的客房房型都没有时为 null */
  categoryId: number | null;
  /** 归的房型选了客房房型、却跟这间挂的不一样 */
  mismatch: boolean;
  /** 有人住（不能移、不能改客房房型） */
  inUse: boolean;
}

export interface HotelLinkAdmin {
  /** 客房功能开着（没开不能建客房房间） */
  enabled: boolean;
  /** 客房房型（停用的也列，选过的照显示） */
  types: HotelRoomTypeOption[];
  rooms: HotelRoomRow[];
  /** 「客房」业态的在用空间还没有客房房间（不能入住）；categoryId 是它归的房型 */
  bare: { spaceId: number; code: string; categoryId: number | null }[];
}

export const EMPTY_HOTEL_LINK: HotelLinkAdmin = { enabled: false, types: [], rooms: [], bare: [] };

type HotelCategoryLike = Pick<RoomCategory, 'id' | 'source' | 'businessTypes' | 'active' | 'hotelRoomTypeId'>;

/**
 * 客房房间（或还没有房间的「客房」空间，roomTypeId 为 null）归哪个房型：只看在用的、客房这一类的房型——
 * 按房号直接指定的在先，其次是选了这间挂的客房房型的，再其次是管「客房」业态的；都没有为 undefined
 */
export function hotelCategoryOf<C extends HotelCategoryLike>(categories: readonly C[], room: { roomTypeId: number | null; roomCategoryId: number | null }): C | undefined {
  const hotel = categories.filter((c) => c.active && c.source === 'hotel');
  return (
    (room.roomCategoryId === null ? undefined : hotel.find((c) => c.id === Number(room.roomCategoryId))) ??
    (room.roomTypeId === null ? undefined : hotel.find((c) => c.hotelRoomTypeId === Number(room.roomTypeId))) ??
    hotel.find((c) => c.businessTypes.includes(ROOM_BUSINESS_TYPE))
  );
}

/** 「全天房 每晚 ¥599」「钟点房 每 3 小时 ¥399」 */
export function hotelTypePriceText(t: Pick<HotelRoomTypeOption, 'kind' | 'price' | 'blockMinutes'>): string {
  if (t.kind === 'daily') return `${ROOM_KIND_LABELS.daily} 每晚 ${formatYuan(t.price)}`;
  const m = t.blockMinutes ?? 60;
  return `${ROOM_KIND_LABELS.hourly} 每 ${m % 60 === 0 ? `${m / 60} 小时` : `${m} 分钟`} ${formatYuan(t.price)}`;
}

/** 房型详情里「客房房型」那一行：选了的写名字与价钱，停用了写明；没选的写怎么办 */
export function hotelLinkText(category: Pick<RoomCategory, 'hotelRoomTypeId'>, types: readonly HotelRoomTypeOption[]): { text: string; missing: boolean } {
  if (category.hotelRoomTypeId === null) return { text: '还没选：选了以后在这个房型下建的客房按它收、自动能入住', missing: true };
  const t = types.find((x) => x.id === category.hotelRoomTypeId);
  if (!t) return { text: '选的客房房型找不到了：请重新选', missing: true };
  return { text: `${t.name}（${hotelTypePriceText(t)}）${t.active ? '' : '，已停用：请换一个'}`, missing: !t.active };
}
