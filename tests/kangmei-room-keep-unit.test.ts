// 康美养生改房态、维修、派清房员 / 查房员的页面权限（店主 2026-12-16「关于房间的行为都要拥有这些操作权限」，docs/CRM_ROOM_FLOW.md 第 61 节），不要数据库：
// 技师房、床位认「客房打扫、维修」或「房间调度」其中一样；客房的改房态走客房自己的接口，照旧只认「客房打扫、维修」。
// 连库的那一半在 tests/kangmei-room-dispatch.test.ts：最后一条服务端照样认，第二条去掉「房间调度」以后拒绝。
import { describe, expect, it } from 'vitest';
import type { Permission } from '../src/shared/permissions';
import { canKeepRooms, KEEP_ROOMS_WHY } from '../src/client/features/frontline/roomDeskModel';

const holder =
  (...perms: Permission[]) =>
  (p: Permission) =>
    perms.includes(p);
const serviceRoom = { hotel: null };
const hotelRoom = { hotel: {} } as unknown as { hotel: null };

describe('康美养生改房态的权限', () => {
  it('技师房、床位：客房打扫、维修，或房间调度（康美部）；两样都没有的不行', () => {
    expect(canKeepRooms(holder('room.housekeep'), serviceRoom)).toBe(true);
    expect(canKeepRooms(holder('room.dispatch'), serviceRoom)).toBe(true);
    expect(canKeepRooms(holder('room.arrange', 'room.map', 'frontdesk.operate'), serviceRoom)).toBe(false);
    // 不指哪一间（页头的清房员、查房员、待清那一行的一键分配）：一样
    expect(canKeepRooms(holder('room.dispatch'))).toBe(true);
    expect(canKeepRooms(holder('technician.dispatch'))).toBe(false);
  });

  it('客房照旧只认客房打扫、维修；说法写两样', () => {
    expect(canKeepRooms(holder('room.dispatch'), hotelRoom)).toBe(false);
    expect(canKeepRooms(holder('room.housekeep'), hotelRoom)).toBe(true);
    expect(KEEP_ROOMS_WHY).toContain('客房打扫、维修');
    expect(KEEP_ROOMS_WHY).toContain('房间调度');
  });
});
