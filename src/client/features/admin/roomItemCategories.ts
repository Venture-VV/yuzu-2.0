// 房型能做哪几类康美项目（店主 2026-12-15 需求 4，docs/CRM_ROOM_FLOW.md 第 54 节）：休息大厅只做大堂的局部项目，足浴房做大堂项目加足浴类，
// SPA 房做 SPA、面护加大堂项目……没设的房型不限（升级前一样）。存在房态中心规则里（按房型编号）；项目自己配了可用房型、房间的照项目的。
// 前台先选房间只列这间能做的项目，先选项目只列能做的房间；登记、加项目、换项目、派钟、补单、换房服务端都核对。
// 店主 2026-12-15（FJ24、FJ35）起在「房间 → 项目与房间」那张表里改（RoomItemMatrixCard，带首选）；这里只留房型详情上写的那一句。

import type { RoomCategoriesAdmin, RoomCategory } from '@shared/room-center';

/** 能设能做的项目的房型：技师服务的房间、休息大厅 */
export const hostsItems = (c: Pick<RoomCategory, 'source'>) => c.source === 'service' || c.source === 'hall';

/** 房型这一行写的能做的项目：没设写「不限」；设了首选的另写一句 */
export function itemCategoriesText(d: Pick<RoomCategoriesAdmin, 'itemCategories' | 'itemPreferred'>, c: Pick<RoomCategory, 'id'>): string {
  const list = d.itemCategories[String(c.id)];
  const preferred = d.itemPreferred[String(c.id)] ?? [];
  const text = !list ? '不限（没设）' : list.length ? list.join('、') : '一样都不做';
  return preferred.length ? `${text}；首选：${preferred.join('、')}` : text;
}
