/**
 * 换房（F7，roomDeskOps.ts 的 move）定了去哪间以后的几步。从 roomDeskOps.ts 拆出来（一份文件不过 1500 行）。
 */
import { formatYuan } from '@shared/money';
import type { RoomCard as Room, RoomCheckoutPreview } from '@shared/room-center';
import { roomFeeText } from '@shared/room-center-1211';
import { api } from '../../lib/api';
import type { RoomOpsCtx } from './roomDeskOps';
import { askNote, openSessionsOf, roomName, sessionsOf } from './roomDeskModel';

type MoveToCtx = Pick<RoomOpsCtx, 'kit' | 'dispatchAct' | 'say' | 'fail'>;

/** 定了去哪间以后：说明、先结的房费、换过去 */
export async function moveTo(c: MoveToCtx, r: Room, to: Room, one: Room['guests'][number] | null, who: Room['guests'][number] | undefined, bed: boolean) {
  const { kit, say, fail } = c;
  // 选填的说明（照旧版换房框，R-8）
  const note = await askNote(kit, `${bed ? '换位置' : '换房'} · ${roomName(r)} → ${roomName(to)}`, '为什么换，例如 空调不凉、客人要安静的');
  if (note === null) return;
  const mover = one ?? (to.status === 'in_use' && r.guests.length === 1 ? (who ?? r.guests[0]!) : null);
  if (mover) {
    // JG50（店主 2026-12-17）：按摩类一间一份房费——最后一位换到正在计费的房，原来那间的房费结到现在挂他，先给前台看金额
    let seenRoomFee: number | null = null;
    if (r.guests.length === 1 && r.fee?.status === 'running' && to.fee?.status === 'running') {
      let p: RoomCheckoutPreview;
      try {
        p = await api.get<RoomCheckoutPreview>(`/api/room-center/rooms/${r.spaceId}/checkout-preview`);
      } catch (e) {
        return fail('房费没取到', e);
      }
      const fee = p.roomFee && p.roomFee.amount > 0 ? p.roomFee : null;
      if (fee) {
        const ok = await kit.askFor({
          title: `换房 · ${roomName(r)} → ${roomName(to)} · 先结房费`,
          prompt: `${roomName(to)}正在计费：${roomFeeText(fee)}，结到现在记进手牌 ${fee.tagCode} 的消费；过去以后算在${roomName(to)}那一份里，不另收`,
          options: [{ label: `记房费 ${formatYuan(fee.amount)} 并换房`, value: 'ok' }],
        });
        if (ok !== 'ok') return;
        seenRoomFee = fee.amount;
      }
    }
    const ok = await c.dispatchAct.run(
      'move-guest',
      { visitId: mover.visitId, toSpaceId: to.spaceId, expectedVersion: r.version, note, seenRoomFee },
      `换房（只换一位）手牌 ${mover.tagCode}：${r.code} → ${to.code}${note ? `（${note}）` : ''}`,
      to.spaceId!,
    );
    if (ok) {
      const leftNote = r.guests.length > 1 ? `${roomName(r)}其余 ${r.guests.length - 1} 位照常` : `${roomName(r)}${sessionsOf(r).some((x) => x.s.status !== 'waiting') ? '转待清' : '回到空闲'}`;
      say(`手牌 ${mover.tagCode} 从${roomName(r)}换到${roomName(to)}`, `钟和计时不变；${leftNote}`, to.key);
    }
    return;
  }
  const ok = await c.dispatchAct.run('move', { toSpaceId: to.spaceId, expectedVersion: r.version, note }, `${bed ? '换位置' : '换房'} ${r.code} → ${to.code}${note ? `（${note}）` : ''}`, to.spaceId!);
  // 原来那间转不转待清与服务端同一个口径（movedOutDirty）：床位只有休息的客人离开才转待清，只做项目的下钟即空（FT-12）
  const dirty = bed ? r.guests.some((g) => g.kind === 'rest') : openSessionsOf(r).some((x) => x.s.status !== 'waiting');
  if (ok) say(`${roomName(r)}换到${roomName(to)}`, `钟和计时不变；${roomName(r)}${dirty ? '转待清' : '回到空闲'}`, to.key);
}
