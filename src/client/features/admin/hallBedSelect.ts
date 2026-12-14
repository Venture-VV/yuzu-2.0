// 后台「休息大厅分区与床位」按排列床位（店主 2026-12-14：「不要分第几排了，直接按导入的 L1 排这样去分」，docs/CRM_ROOM_FLOW.md 第 50 节）。
// 排就是床位号的字母 + 第一位数字（L101～L109 = L1 排，第 29 节；与房态上休息大厅的分区同一条 `lobbyRowOf`）。
// 2026-12-11 的多选（勾床位、Shift 选一段、放进自己建的分区）随自己建分区一起去掉了。不带界面。

import { bedLabel, compareLobbyRows, lobbyRowOf } from '@shared/room-center';

type Bed = { spaceId: number; code: string; bedNo: string | null };

/** 床位号的「排」：字母 + 第一位数字（L101 → L1、A205 → A2）；只有字母、数字不到两位的（S1、BED）为 null */
export function bedRowOf(b: Pick<Bed, 'code' | 'bedNo'>): string | null {
  return lobbyRowOf(bedLabel(b));
}

/** 按排分组：排按字母、数字排（L1、L2……），组里照床位的先后；分不出排的放最后（row 为 null） */
export function bedGroups<B extends Bed>(beds: readonly B[]): { row: string | null; beds: B[] }[] {
  const rows = new Map<string | null, B[]>();
  for (const b of beds) {
    const row = bedRowOf(b);
    rows.set(row, [...(rows.get(row) ?? []), b]);
  }
  return [...rows].sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : compareLobbyRows(a, b))).map(([row, list]) => ({ row, beds: list }));
}
