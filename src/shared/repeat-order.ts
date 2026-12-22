// 重复下单提醒（防并发 BK7，店主 2026-12-22）：同一张手牌（一桌）几分钟内别人、或另一处登录刚点过同样的项目与规格，
// 提交时服务端先回 409 REPEAT_ORDER，页面问一句「再加一份吗」，点了继续照常入账。只提醒、不拦。

/** 页面带这个请求头才检查：值是已经给员工看过的明细编号（逗号分开），第一次提交带 `0`。不带的（客人自助、旧页面、断网补单）不检查 */
export const REPEAT_SEEN_HEADER = 'x-yuzu-repeat-seen';
export const REPEAT_ORDER_CODE = 'REPEAT_ORDER';
/** 默认往回看几分钟；后台可改，0 = 关 */
export const DEFAULT_REPEAT_MINUTES = 3;
export const MAX_REPEAT_MINUTES = 30;

/** 刚点过的一行 */
export interface RepeatLine {
  lineId: number;
  name: string;
  quantity: number;
  /** 谁点的 */
  by: string;
  /** 同一个账号、在另一处登录点的 */
  sameStaff: boolean;
  minutesAgo: number;
}

export const repeatAgo = (minutes: number) => (minutes < 1 ? '刚刚' : `${minutes} 分钟前`);

/** 「小王 1 分钟前点过搓澡 ×1」；同一个账号的写明是另一处登录 */
export const repeatLineText = (r: RepeatLine) => `${r.by}${r.sameStaff ? '（另一处登录）' : ''} ${repeatAgo(r.minutesAgo)}点过${r.name} ×${r.quantity}`;

export const seenHeaderValue = (ids: readonly number[]) => (ids.length ? ids.join(',') : '0');

/** 请求头 → 已看过的明细编号；没带的返回 undefined（不检查） */
export function parseRepeatSeen(raw: unknown): number[] | undefined {
  if (typeof raw !== 'string') return undefined;
  return raw
    .split(',')
    .slice(0, 200)
    .map(Number)
    .filter((n) => Number.isSafeInteger(n) && n > 0);
}

/** 拒绝里带的明细（页面用）；对不上样子的当作没有 */
export function repeatsOf(details: Record<string, unknown> | undefined): RepeatLine[] {
  const list = details?.repeats;
  return Array.isArray(list) ? (list as RepeatLine[]).filter((r) => !!r && Number.isSafeInteger(r.lineId)) : [];
}
