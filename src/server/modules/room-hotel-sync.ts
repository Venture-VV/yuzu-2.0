// 空间台账导入《房间列表》以后的客房那一步（店主 2026-12-13，TZ5、TZ9，docs/SPACES.md 第 14 节）：
// 房间类型写客房（业态「客房」）的那几间，房间与房型的空间写好以后，另起一个事务把「客房」模块的房间建好、挂上同号的空间——
// 房态「客房」页签只数这些房间（入住、按晚收房费），只建空间的话页签上没有。
//   · 客房房型按房间列表的「房间类型」找「房间 → 客房」里已有的（不分大小写、不管空格；在用的先），每晚房价用它的，导入不建房型、不改价；
//     找不到的：已经有客房房间的照它原来的房型（只挂上、启用），新房间不建、写明「先在房间 → 客房里建好再导一次」（店主选的做法）；
//   · 没有房间的新建，挂着别的空间、停用着的改挂、启用；房型与表里的不一样的改（有人住的不改、写明）；
//   · 以新表为准（TZ9）：表里没有的客房房间停用，表里没有的「客房」空间一起停（有人住、有人用着的不停、写明；表里的一间都没建成的不停）；
//     停用的空间上挂着的（已停用的）房间取消挂接（挂着客房的空间不能停用，与后台改空间同一条）。
// 客房功能没开的门店不做（没有「客房」页签、不用入住单）。原来价目表切换生效时也这样建（room-catalog-sync.ts，店主 2026-12-12），
// 2026-12-13 起价目表只管价格（TZ2），改由这里做。都已经一样的什么都不写。
// 加锁（docs/LOCKING.md 第 5 节）：台账咨询锁 → 客房房间（id 升序 FOR UPDATE）→ 客房房型（id 升序 FOR SHARE，只读不改）→
// 空间（表里的、挂着的与所有「客房」空间，id 升序 FOR UPDATE），与入住（房间 → 房型）、客房后台改房间（房间 → 空间）同向，拿到锁以后再核对有没有人住。

import { MAX_ROOM_FLOOR } from '@shared/rooms';
import { ROOM_BUSINESS_TYPE } from '@shared/spaces';
import type { HotelImportResult } from '@shared/space-import';
import { writeAudit } from '../lib/audit';
import type { Deps, OpContext } from '../lib/context';
import { currentStoreId } from '../lib/store-context';
import { setTxTimeouts } from '../lib/tx';
import { busySpaceIds } from './room-types';
import { loadRoomRules } from './rooms';
import { lockLedger } from './spaces';

/** 名字比较时不分大小写、不管空格 */
const nameKey = (name: string) => name.replace(/\s+/g, '').toLowerCase();

/**
 * wanted：房号 → 房间列表里的「房间类型」（客房那几间）；replace：以新表为准。
 * 返回新建、改了、停用的客房房间与没做成的原因；客房功能没开、表里没有客房的返回 null
 */
export async function syncHotelRoomsFromImport(deps: Deps, ctx: OpContext, input: { wanted: Map<string, string>; replace: boolean; fileName: string }): Promise<HotelImportResult | null> {
  const { wanted, replace } = input;
  if (wanted.size === 0) return null;
  if (!(await loadRoomRules(deps.sql)).enabled) return null;
  const store = currentStoreId();
  return deps.sql.begin(async (tx) => {
    await setTxTimeouts(tx);
    await lockLedger(tx);
    const blocked: string[] = [];
    // ① 客房房间（id 升序）→ ② 客房房型（只读）：与入住（房间 → 房型）同向
    const rooms = await tx<{ id: number; roomNo: string; roomTypeId: number; active: boolean; spaceId: number | null; sortOrder: number }[]>`
      SELECT id, room_no, room_type_id, active, space_id, sort_order FROM rooms WHERE store_id = ${store} ORDER BY id FOR UPDATE`;
    const types = await tx<{ id: number; name: string; active: boolean }[]>`
      SELECT id, name, active FROM room_types WHERE store_id = ${store} ORDER BY id FOR SHARE`;
    const typeOf = (label: string) => types.find((t) => t.active && nameKey(t.name) === nameKey(label)) ?? null;
    const noType = new Map<string, string[]>();

    // ③ 空间（id 升序；表里的、挂着的与所有「客房」空间），锁住以后再核对有没有人住
    const spaceRows = await tx<{ id: number; code: string; businessType: string; active: boolean; floor: string }[]>`
      SELECT s.id, s.code, s.business_type, s.active, coalesce(regexp_replace(f.code, '^L', ''), '') AS floor FROM spaces s LEFT JOIN floors f ON f.id = s.floor_id
      WHERE s.store_id = ${store}
        AND (s.business_type = ${ROOM_BUSINESS_TYPE} OR s.code IN ${tx([...wanted.keys()])} OR s.id = ANY(${rooms.flatMap((r) => (r.spaceId === null ? [] : [Number(r.spaceId)]))}::int[]))
      ORDER BY s.id FOR UPDATE OF s`;
    const occupied = new Set(
      (await tx<{ roomId: number }[]>`SELECT room_id FROM room_stays WHERE status = 'open' AND room_id = ANY(${rooms.map((r) => Number(r.id))}::int[])`).map((r) => Number(r.roomId)),
    );
    const spaceOf = (code: string) => spaceRows.find((s) => s.code === code && s.active && s.businessType === ROOM_BUSINESS_TYPE);
    const created: string[] = [];
    const updated: string[] = [];
    /** 表里有的房间（按 id）与「客房」空间（按 id）：以新表为准时这些不停 */
    const keptRooms = new Set<number>();
    const keptSpaces = new Set<number>();
    let order = Math.max(0, ...rooms.map((r) => r.sortOrder));
    const noSpace: string[] = [];
    for (const [code, label] of wanted) {
      const space = spaceOf(code);
      if (space) keptSpaces.add(Number(space.id));
      // 先认挂着这个空间的房间，再认同房号的（房号全店不重复，停用的也算）
      const room = (space && rooms.find((r) => r.spaceId !== null && Number(r.spaceId) === Number(space.id))) ?? rooms.find((r) => nameKey(r.roomNo) === nameKey(code));
      if (room) keptRooms.add(Number(room.id));
      if (!space) {
        noSpace.push(code);
        continue;
      }
      const type = typeOf(label);
      if (!room) {
        if (!type) {
          noType.set(label, [...(noType.get(label) ?? []), code]);
          continue;
        }
        order += 10;
        await tx`
          INSERT INTO rooms (room_no, floor, room_type_id, sort_order, active, created_by, space_id)
          VALUES (${code}, ${space.floor.slice(0, MAX_ROOM_FLOOR)}, ${type.id}, ${Math.min(order, 9999)}, true, ${ctx.actor.id}, ${space.id})`;
        created.push(code);
        continue;
      }
      const busy = occupied.has(Number(room.id));
      const relink = room.spaceId === null || Number(room.spaceId) !== Number(space.id);
      // 有人住的不换挂（房费明细上的房号要与入住时一致，与后台改房间同一条）
      if (relink && busy) {
        blocked.push(`${room.roomNo} 有人住，没挂到空间台账的 ${code} 上：退房以后再导一次`);
        continue;
      }
      if (room.roomNo !== code && rooms.some((x) => x.id !== room.id && nameKey(x.roomNo) === nameKey(code))) {
        blocked.push(`房号 ${code} 已经是另一间房的，${room.roomNo} 没改成 ${code}：到「房间 → 客房」里核对`);
        continue;
      }
      // 房型对不上的（没有这个名字的客房房型）照原来的房型
      const retype = type !== null && Number(room.roomTypeId) !== Number(type.id);
      if (retype && busy) blocked.push(`${code} 有人住，房型没改成「${label}」：退房以后再导一次`);
      const nextType = retype && !busy ? Number(type.id) : Number(room.roomTypeId);
      if (room.active && !relink && nextType === Number(room.roomTypeId) && room.roomNo === code) continue;
      await tx`UPDATE rooms SET room_no = ${code}, room_type_id = ${nextType}, active = true, space_id = ${space.id}, updated_at = now() WHERE id = ${room.id}`;
      updated.push(code);
    }
    for (const [label, codes] of noType) blocked.push(`「房间 → 客房」里没有「${label}」，${codes.join('、')} 只建了空间、没建客房房间：先在「房间 → 客房」里建好「${label}」并定好每晚房价，再导一次`);
    if (noSpace.length) blocked.push(`${noSpace.join('、')} 在空间台账里没有在用的「客房」空间，没建客房房间`);

    // 以新表为准：表里没有的客房房间停用，表里没有的「客房」空间一起停（有人住、有人用着的不停）。
    // 表里的客房一间都没建成的不停（不然客房全停了），写明
    const removed: string[] = [];
    /** 随空间停用取消挂接的房间（房间已停用） */
    const unlinked: string[] = [];
    const inPlace = keptRooms.size + created.length > 0;
    if (replace && !inPlace) blocked.push('表里的客房一间都没建成，原来的客房房间没停用');
    if (replace && inPlace) {
      const busySpaces = await busySpaceIds(
        tx,
        deps,
        spaceRows.filter((s) => s.active && !keptSpaces.has(Number(s.id))).map((s) => Number(s.id)),
      );
      const skip = new Set<number>();
      for (const r of rooms.filter((x) => x.active && !keptRooms.has(Number(x.id)))) {
        const sp = r.spaceId === null ? undefined : spaceRows.find((s) => Number(s.id) === Number(r.spaceId));
        if (occupied.has(Number(r.id)) || (sp && busySpaces.has(Number(sp.id)))) {
          blocked.push(`${r.roomNo} 不在表里，但有人住，没停用：退房以后再导一次，或到「房间 → 客房」里停`);
          if (sp) skip.add(Number(sp.id));
          continue;
        }
        await tx`UPDATE rooms SET active = false, updated_at = now() WHERE id = ${r.id}`;
        removed.push(r.roomNo);
      }
      // 「客房」空间：表里没有、没挂着表里的房间、没人用的停用（挂着停用了的房间的一起停）
      const keepSpaceOfRoom = new Set(rooms.filter((r) => keptRooms.has(Number(r.id)) && r.spaceId !== null).map((r) => Number(r.spaceId)));
      for (const sp of spaceRows.filter((s) => s.active && s.businessType === ROOM_BUSINESS_TYPE && !keptSpaces.has(Number(s.id)) && !keepSpaceOfRoom.has(Number(s.id)))) {
        if (skip.has(Number(sp.id))) continue;
        if (busySpaces.has(Number(sp.id))) {
          blocked.push(`空间 ${sp.code} 不在表里，但有人用着，没停用：用完以后再导一次`);
          continue;
        }
        await tx`UPDATE spaces SET active = false, version = version + 1, updated_at = now() WHERE id = ${sp.id}`;
        // 挂着的房间（上面已停用，或原来就停用着的）一起取消挂接：挂着客房的空间不能停用（后台改空间同一条，先取消挂接），
        // 不然 check「客房房间与空间台账挂接一致」判为挂接不符（2026-12-12 demo 启用价目草稿后 W301–W306 复现）
        const off = await tx<{ roomNo: string }[]>`UPDATE rooms SET space_id = NULL, updated_at = now() WHERE space_id = ${sp.id} AND NOT active RETURNING room_no`;
        unlinked.push(...off.map((r) => r.roomNo));
        if (!removed.includes(sp.code)) removed.push(sp.code);
      }
    }
    const result: HotelImportResult = { created, updated, removed, blocked };
    if (!created.length && !updated.length && !removed.length) return result;
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'room_saved',
      targetType: 'room',
      targetId: 'space_import',
      detail: {
        summary:
          `空间台账导入「${input.fileName}」按表建客房：` +
          [
            created.length ? `新建 ${created.join('、')}` : '',
            updated.length ? `挂上 / 改房型 / 启用 ${updated.join('、')}` : '',
            removed.length ? `停用表里没有的 ${removed.join('、')}` : '',
            unlinked.length ? `取消挂接 ${unlinked.join('、')}` : '',
          ]
            .filter(Boolean)
            .join('；'),
        source: 'space_import',
        replace,
        created,
        updated,
        removed,
        unlinked,
      },
      ip: ctx.ip,
    });
    return result;
  });
}
