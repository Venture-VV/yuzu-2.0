// 店主 2026-12-15 需求 2：过夜标准与免房费（docs/CRM_ROOM_FLOW.md 第 55 节，待确认 RF85–RF88）。
// 房费照常按「房间价格」表结（起步 + 超时，封顶过夜）；退房、收银台结账时把这间房客人的按摩加起来（照按摩礼遇的口径：
// 价目表按摩那几个板块，打折、改价以后的），到了后台「房态中心规则」里的今日过夜标准，前厅可以点「免房费（已达过夜标准）」免掉这间房的房费；
// 没到不能免，房费那一行也不能赠送、打折、改价压低。免的房费记成那一行的单项折扣（收 0），写明按摩多少、标准多少、谁免的。
// 房态退房、收银台核对与结账、页面共用这一份判断。

import { formatYuan } from './money';

/** 这间房此刻够不够免房费：按摩合计、今日过夜标准（0 = 后台没设）、到没到 */
export interface OvernightCheck {
  massage: number;
  standard: number;
  reached: boolean;
}

/** 到没到：后台没设（0）一律没到 */
export function overnightCheckOf(massage: number, standard: number): OvernightCheck {
  return { massage, standard, reached: standard > 0 && massage >= standard };
}

/** 按钮上、记录里的说法 */
export const OVERNIGHT_WAIVE_LABEL = '免房费（已达过夜标准）';

/** 记在单项折扣上的原因（最多 64 字）：「免房费（已达过夜标准）：按摩 ¥1,880.00 / 标准 ¥1,800.00」 */
export const overnightWaiveReason = (c: OvernightCheck) => `${OVERNIGHT_WAIVE_LABEL}：按摩 ${formatYuan(c.massage)} / 标准 ${formatYuan(c.standard)}`.slice(0, 64);

/** 给前台看的一句：到了说可以免，没到说差多少、不能免，后台没设说去哪设 */
export function overnightText(c: OvernightCheck): string {
  if (c.standard <= 0) return '后台没设今日过夜标准，房费不能免（在「房态中心规则」里设）';
  if (c.reached) return `按摩 ${formatYuan(c.massage)}，到了今日过夜标准 ${formatYuan(c.standard)}：可以免房费`;
  return `按摩 ${formatYuan(c.massage)}，没到今日过夜标准 ${formatYuan(c.standard)}（差 ${formatYuan(c.standard - c.massage)}）：房费不能免`;
}

/** 收银台、房态没到标准时拒绝的那一句 */
export const overnightRefusal = (room: string, c: OvernightCheck) => `${room} ${overnightText(c)}；照「房间价格」收`;
