// 房态看板的精简卡片（从 room-center.ts 搬出来，文件不超过 1,500 行，docs/GOVERNANCE.md）：
// 只为点单来看房态的账户（orderOnlyCard）、康美部只看房态的账户（statusOnlyCard，福田店 FT-13）。看板按账户的权限挑用哪一种。

import type { RoomCard } from '@shared/room-center';

/**
 * 只为点单来看房态的（回测整改 P07，Codex 安全审查 e1c3203）：只留挑房间要的——是哪间、什么状态、这次在用点了几单；
 * 不给客人、手牌与来访、技师与钟、金额、客房的房价与押金、预约、维修与打扫的说明
 */
export function orderOnlyCard(r: RoomCard): RoomCard {
  return {
    ...r,
    version: 0,
    guests: [],
    usage: null,
    // 开没开着照给（看板上本来就有「在用」，不带手牌与金额）：康美部靠它认得开着的轰趴房（第 59 节）
    usageOpen: r.usageOpen,
    usagePriced: false,
    hotel: null,
    maintenance: null,
    dirtySince: null,
    dirtyNote: '',
    dirtyOvernight: false,
    booking: null,
    merged: [],
    guestText: null,
    techText: null,
    since: null,
    amount: null,
    phase: null,
    plannedEnd: null,
    wormhole: r.wormhole ? { stay: null } : null,
    fee: null,
  };
}

/**
 * 康美部的账户（福田店 FT-13）：只留房态与客人的手牌号——没有项目、技师、钟、金额、客人姓名、出单员、备注、预约、维修与打扫的说明；
 * 房内点单的单数与金额照给（店主 2026-11-26 定：康美部能看到）；能给房里的客人挂零售、杂项（店主 2026-11-27），结账照旧在前厅收银台
 */
export function statusOnlyCard(r: RoomCard): RoomCard {
  const tags = [...r.guests.map((g) => g.tagCode), ...(r.usage ? [r.usage.tagCode] : []), ...(r.hotel?.stay ? [r.hotel.stay.tagCode] : [])];
  return {
    ...orderOnlyCard(r),
    status: r.status,
    guests: r.guests.map((g) => ({
      registrationId: null,
      // 来访编号照给（8.1.57，店主 2026-11-27）：康美部能给房里的客人挂零售、杂项（照旧到前厅收银台统一结账），挂的时候要指明是哪位客人
      visitId: g.visitId,
      tagCode: g.tagCode,
      guest: `手牌 ${g.tagCode}`,
      memberGradeLabel: null,
      sellerNo: '',
      sellerName: '',
      note: '',
      overnight: false,
      overnightPhotos: [],
      kind: 'normal',
      since: '',
      sessions: [],
      amount: 0,
      billAmount: 0,
      pending: null,
      queued: [],
      vip: false,
      vipLevel: 0,
      credits: [],
    })),
    guestText: tags.length ? tags.map((t) => `手牌 ${t}`).join('、') : r.wormhole?.stay ? `手牌 ${r.wormhole.stay.tagCode}` : null,
    // 房内点单的单数与金额照给（店主 2026-11-26：康美部能看到）
    orders: r.orders,
    wormhole: r.wormhole ? { stay: r.wormhole.stay ? { ...r.wormhole.stay, fee: 0 } : null } : null,
  };
}
