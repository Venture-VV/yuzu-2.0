// 座位屏下单的「结果待确认」（AGENTS.md 开发约定；做法在 lib/localOps.ts）：下单带操作编号，发以前把原编号与原请求存进本机并读回核对，
// 存不了就不发；没收到结果的在照片墙上方列出来，只能原样重提，或按编号查回（查到了才算确认，查不到不能断定没记上）。
// 本机存储谁都能改：只认下单这一种请求的封闭格式，列表上的说明按请求内容重新生成。

import { CARD_UID_PATTERN } from '@shared/frontdesk-risk';
import { formatYuan } from '@shared/money';
import type { SeatOrderInput } from '@shared/seat-screen';
import { createLocalOps, type LocalOp } from '../../lib/localOps';
import { uuid } from '../../lib/utils';

export const SEAT_ORDER_URL = '/api/room-terminal/seat/orders';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELDS = ['clientKey', 'cardUid', 'technicianId', 'itemId', 'expectedTotal', 'queued'];
const posInt = (x: unknown) => Number.isInteger(x) && (x as number) > 0;

/** 认得的下单请求，返回列表上的说明（按内容生成）；认不得的返回 null */
export function seatOpLabel(op: Pick<LocalOp, 'key' | 'method' | 'url' | 'body'>): string | null {
  const b = op.body as Record<string, unknown> | null;
  if (op.method !== 'POST' || op.url !== SEAT_ORDER_URL || !UUID.test(op.key) || typeof b !== 'object' || b === null || Array.isArray(b)) return null;
  if (!Object.keys(b).every((k) => FIELDS.includes(k)) || b.clientKey !== op.key) return null;
  if (typeof b.cardUid !== 'string' || !CARD_UID_PATTERN.test(b.cardUid) || !posInt(b.technicianId) || !posInt(b.itemId) || !posInt(b.expectedTotal) || typeof b.queued !== 'boolean') return null;
  return `刷手牌下的一单（${formatYuan(b.expectedTotal as number)}${b.queued ? '，排下一钟' : ''}）`;
}

export const seatOps = createLocalOps('yuzu.seat-screen.pending', { accept: (o) => seatOpLabel(o) !== null });

/** 一次下单：新编号；客人刷手牌、确认以后才建 */
export function seatOrderOp(input: Omit<SeatOrderInput, 'clientKey'>, staffId: number): Omit<LocalOp, 'createdAt'> {
  const key = uuid();
  const body: SeatOrderInput = { clientKey: key, ...input };
  return { key, method: 'POST', url: SEAT_ORDER_URL, body, summary: seatOpLabel({ key, method: 'POST', url: SEAT_ORDER_URL, body }) ?? '', staffId };
}
