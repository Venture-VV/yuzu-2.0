// 钟房选房间（防并发 BK8）：房间装不下、里面有别人时，服务端拒绝里带的内容；页面据此问一句，或请值班经理放行。

/** 超过核定人数（房态中心的登记、换房同一个编号） */
export const ROOM_FULL_CODE = 'ROOM_FULL';
/** 里面有别人、还没满：看过再确认就照常排 */
export const ROOM_OCCUPIED_CODE = 'ROOM_OCCUPIED';

export interface RoomTaken {
  spaceId: number;
  /** 要排进去的客人 */
  visitId: number;
  room: string;
  /** 核定人数；没填的为 null */
  capacity: number | null;
  /** 房里现在的别的客人 */
  guests: { visitId: number; tagCode: string }[];
}

/** 拒绝里带的内容；对不上样子的当作没有（照一般的拒绝提示） */
export function roomTakenOf(details: Record<string, unknown> | undefined): RoomTaken | null {
  const t = details?.taken as RoomTaken | undefined;
  return t && Number.isSafeInteger(t.spaceId) && Array.isArray(t.guests) ? t : null;
}

/** 「核定 2 人，现在 2 位：手牌 A001、A002」 */
export const roomTakenText = (t: RoomTaken) => `${t.capacity ? `核定 ${t.capacity} 人，` : ''}现在 ${t.guests.length} 位：手牌 ${t.guests.map((g) => g.tagCode).join('、')}`;
