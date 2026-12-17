// 座位屏：对客技师照片墙与刷手牌下单（技师板块第 6 批，店主 2026-12-16，docs/TECH_1216.md 第 5、9 节；JF14–JF17、JF21、JF23–JF25）。
//
// 座位屏 = 绑在休息大厅床位上的包房终端（同一个终端号、同一套设备钥匙，JF17；绑定在 room-terminal.ts）。接口都在 /api/room-terminal/seat 下，
// 设备钥匙的 Cookie 只发给 /api/room-terminal，所以照片也从这里给。
//   · 照片墙：现有技师榜单（technician-ranking.ts，与钟房同一份数据）+ 名册；没照片、停牌、未挂牌的不上（JF14），今天没上牌、休假的灰显「今天休息」（JF25）；
//     第 5 批（三张榜 7 天口径、对客资料、3 张照片）合并后换成它的数据，形状不变（@shared/seat-screen 开头）；
//   · 项目：只列这位技师会做、能在这张床位上做的（JF21，与房态「项目与房间」同一个口径），价钱按这位技师的等级取专业价 / 资深价，不算折扣（JF24）；
//   · 刷手牌：只认芯片号（读卡器打进来的一串），不认手输的牌号——座位屏上谁都能碰，按牌号就能记到别人账上；
//   · 下单：带操作编号（类型照旧 bill_post，与前台挂账同一个外壳），一个事务里：核对手牌（在店、没结账、没锁、会员没停用）、
//     一张手牌同时只有一张没开始的座位屏单（JF23）、技师（今天在牌上、在忙就是「排这位的下一钟」，客人看到空闲而此刻刚被派走的拒绝重新确认，JF15），
//     挂账 + 派点钟（钟单写床位，待上钟，技师到床位后上钟）+ 记一行 seat_orders。不用员工确认（JF16）；
//   · 钟房撤销：下单后 SEAT_CANCEL_MINUTES 分钟内、钟单还没开始的，作废那条明细、取消钟单（与「取消派钟」同一套），这一单记原因与经办人。
//   · 后台预览（GET /api/seat-screen/preview，#733）：同一份照片墙给店员看，只读，不刷手牌、不下单。
//
// 锁（docs/LOCKING.md「座位屏」）：下单 = 来访 → 账单 → 技师队列 →（挂账里再锁一遍来访、账单，同一事务里不冲突）→ 钟单；
// 撤销 = 来访 → 账单 → 座位屏单 → 技师队列 → 钟单（与上钟同一顺序，锁住以后再核对待上钟）→ 明细。

import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { defaultTier } from '@shared/catalog';
import { CARD_UID_PATTERN, normalizeCardUid } from '@shared/frontdesk-risk';
import { isLobbyBusinessType } from '@shared/room-center';
import { maskTag } from '@shared/room-terminal';
import {
  SEAT_CANCEL_MINUTES,
  SEAT_CANCEL_REASON_MAX,
  type SeatItem,
  type SeatItemsView,
  type SeatOrderAdmin,
  type SeatOrderList,
  type SeatOrderView,
  type SeatTagCheck,
  type SeatTech,
  type SeatView,
} from '@shared/seat-screen';
import type { CustomerTech } from '@shared/technician-ranking';
import { canServe, TECH_TIER_LABELS, tierFor } from '@shared/technicians';
import type { Db } from '../db';
import { guard, guardAny } from '../auth/guard';
import { writeAudit } from '../lib/audit';
import { ctxOf, type Deps, type OpContext } from '../lib/context';
import { conflict, notFound, unprocessable } from '../lib/errors';
import { currentStoreId } from '../lib/store-context';
import { idParam, parse, positiveCents } from '../lib/validate';
import { assertBillUnlocked, assertOpen, businessDate, hashRequest, loadBills, lockVisits, runIdempotent, setTxTimeouts } from './frontdesk';
import { busySessionOf, lockQueue, lockSession, offStatus, statusMap, syncSessionAfterVoid } from './clockroom';
import { loadPricedItems, priceLine } from './pricing';
import { releaseQueued } from './room-center-queue';
import { itemIdsFittingSpace } from './room-waits';
import { deviceOf, requireBound, type Bound } from './room-terminal';
import { customerRanking } from './technician-ranking';
import { loadTechnicianRules, loadTechnicians } from './technicians';
import { readBlobBuffer } from './blobs';

/** 照片走座位屏自己的地址（设备钥匙的 Cookie 只发给 /api/room-terminal 下） */
const seatPhotoUrl = (photoId: number) => `/api/room-terminal/seat/photos/${photoId}`;

interface Seat extends Bound {
  label: string;
}

/** 这台设备绑的床位（座位屏）；绑的是技师房（包房终端）的拒绝 */
async function requireSeat(db: Db, req: FastifyRequest): Promise<Seat> {
  const t = await requireBound(db, req.actor, deviceOf(req));
  const [sp] = await db<{ code: string; businessType: string }[]>`
    SELECT coalesce(bed_no, code) AS code, business_type FROM spaces WHERE id = ${t.spaceId}`;
  if (!sp || !isLobbyBusinessType(sp.businessType)) throw conflict('NOT_SEAT_SCREEN', '这台设备绑的是技师房（包房终端），不是休息大厅的床位');
  // 对客只写床位号（L105），不带空间的显示名
  return { ...t, label: sp.code };
}

// ───────────────────────── 照片墙 ─────────────────────────

/** 第 5 批的照片地址 /api/technician-photos/:id → 座位屏自己的地址（设备钥匙的 Cookie 只发给 /api/room-terminal 下） */
const seatPhotosOf = (urls: readonly string[]) => urls.flatMap((u) => (/\/(\d+)$/.exec(u) ? [seatPhotoUrl(Number(/\/(\d+)$/.exec(u)![1]))] : []));

/** 对客三种状态：第 5 批的 rest（今天休息：休假、没上牌）就是座位屏的 off（JF25 灰显、不能下单） */
const seatStatusOf = (s: CustomerTech['status']): SeatTech['status'] => (s === 'rest' ? 'off' : s);

/**
 * 照片墙：第 5 批的 customerRanking（三张榜、全部技师；谁上墙在那里筛好：在职、挂牌、没停牌、有照片、开了对客展示，JF14、JF22），
 * 换成座位屏的照片地址与三种状态
 */
export async function seatView(deps: Deps, seat: Seat): Promise<SeatView> {
  return buildSeatView(deps, { spaceId: seat.spaceId, label: seat.label }, seatPhotosOf);
}

/** 照片墙的数据；photos 把第 5 批的照片地址换成这台设备打得开的（座位屏走设备钥匙、后台预览照原样） */
async function buildSeatView(deps: Deps, bed: SeatView['bed'], photos: (urls: readonly string[]) => string[]): Promise<SeatView> {
  const r = await customerRanking(deps.sql, deps);
  const newcomers = new Set(r.boards.newcomer.map((e) => e.techId));
  const techs: SeatTech[] = r.techs.map((t) => ({
    id: t.id,
    techNo: t.techNo,
    name: t.name,
    kind: t.kind,
    gradeLabel: t.gradeLabel,
    star: t.star,
    photos: photos(t.photos),
    intro: t.intro,
    specialties: t.skillTags,
    status: seatStatusOf(t.status),
    freeInMinutes: t.freeInMinutes,
    hiredDays: t.hiredDays,
    yearsInStore: t.yearsInStore,
    isNew: newcomers.has(t.id),
    popularity: t.popularity,
  }));
  return {
    serverTime: new Date().toISOString(),
    bed,
    windowDays: r.window.days,
    display: r.display,
    kinds: r.kinds,
    techs: techs.filter((t) => t.photos.length > 0),
    boards: { newcomer: r.boards.newcomer, popular: r.boards.popular, overall: r.boards.overall },
    all: r.all,
  };
}

/**
 * 墙上那位技师：与第 5 批上墙的条件一样（在职、挂牌、没停牌、开了对客展示、有照片，JF14、JF22）；不在墙上的为 null。
 * 下单时在技师队列锁里调，只读名册这一行，不算整张榜
 */
async function seatTechnician(db: Db, id: number) {
  const t = (await loadTechnicians(db, [id])).get(id);
  if (!t || !t.active || t.leftOn || t.suspendedAt || !t.listed) return null;
  const [p] = await db<{ customerVisible: boolean; hasPhoto: boolean }[]>`
    SELECT customer_visible, (photo_id IS NOT NULL OR photo2_id IS NOT NULL OR photo3_id IS NOT NULL) AS has_photo
    FROM technicians WHERE id = ${id} AND store_id = ${currentStoreId()}`;
  return p?.customerVisible && p.hasPhoto ? t : null;
}

/** 这位技师在座位屏上能下的项目（JF21、JF24） */
export async function seatItems(deps: Deps, seat: { spaceId: number }, technicianId: number): Promise<SeatItemsView> {
  const { sql } = deps;
  const t = await seatTechnician(sql, technicianId);
  if (!t) throw notFound('这位技师现在不在照片墙上，请回到照片墙重新选');
  const rules = await loadTechnicianRules(sql);
  const ids = (await sql<{ id: number }[]>`SELECT id FROM service_items WHERE active AND technician_required ORDER BY sort_order, id`).map((r) => Number(r.id));
  const items = await loadPricedItems(sql, ids);
  const durations = new Map(
    ids.length
      ? (await sql<{ id: number; durationMinutes: number | null }[]>`SELECT id, duration_minutes FROM service_items WHERE id IN ${sql(ids)}`).map((r) => [Number(r.id), r.durationMinutes])
      : [],
  );
  const serves = ids.filter((id) => {
    const item = items.get(id)!;
    return item.priceMode === 'fixed' && !canServe(t, item, rules.tierByGrade);
  });
  const fits = await itemIdsFittingSpace(sql, seat.spaceId, serves);
  const out: SeatItem[] = [];
  for (const id of serves) {
    if (!fits.has(id)) continue;
    const item = items.get(id)!;
    const base = defaultTier(item.prices);
    if (!base) continue;
    const tier = tierFor(t, item, base, rules.tierByGrade);
    let priced;
    try {
      priced = priceLine(item, tier, 1, '');
    } catch {
      continue;
    }
    out.push({
      id,
      name: item.name,
      category: item.category || '其他',
      durationMinutes: durations.get(id) ?? null,
      priceCents: priced.unitPrice,
      tierLabel: item.prices.length > 1 ? `${TECH_TIER_LABELS[tier]}价` : '',
    });
  }
  return { technicianId, items: out, roomOnly: serves.length - out.length };
}

// ───────────────────────── 刷手牌 ─────────────────────────

const CardUid = z.string('请刷手牌').transform(normalizeCardUid).pipe(z.string().regex(CARD_UID_PATTERN, '没读清这张手牌：请把手牌贴近感应区再刷一次'));

interface TagHit {
  tagId: number;
  tagCode: string;
  visitId: number;
}

/** 芯片号 → 本店的手牌 → 在店的来访。不通过的抛给客人看的原因（屏上同时给「呼叫服务顾问」） */
async function tagOfCard(db: Db, uid: string): Promise<TagHit> {
  const [tag] = await db<{ id: number; code: string; locked: boolean; active: boolean }[]>`
    SELECT id, code, locked, active FROM hand_tags WHERE store_id = ${currentStoreId()} AND card_uid = ${uid} AND deleted_at IS NULL`;
  if (!tag || !tag.active) throw unprocessable('SEAT_TAG_UNKNOWN', '没认出这张手牌：请再刷一次，或呼叫服务顾问');
  if (tag.locked) throw conflict('SEAT_TAG_LOCKED', '这张手牌暂时不能下单，请呼叫服务顾问');
  const [visit] = await db<{ id: number; memberStatus: string | null }[]>`
    SELECT v.id, m.status AS member_status FROM visits v LEFT JOIN members m ON m.id = v.member_id
    WHERE v.tag_id = ${tag.id} AND v.status = 'open' AND v.store_id = ${currentStoreId()}`;
  if (!visit) throw conflict('SEAT_TAG_NOT_IN_STORE', '这张手牌不在店（已经结账或还没发牌），请呼叫服务顾问');
  if (visit.memberStatus === 'frozen') throw conflict('SEAT_MEMBER_FROZEN', '这位会员的账户暂时不能下单，请呼叫服务顾问');
  return { tagId: Number(tag.id), tagCode: tag.code, visitId: Number(visit.id) };
}

/** 这张手牌还没开始的座位屏单（JF23）；没有为 null */
async function pendingSeatOrder(db: Db, visitId: number) {
  const [o] = await db<{ techNo: string; techName: string }[]>`
    SELECT t.tech_no, coalesce(nullif(t.nickname, ''), t.name) AS tech_name
    FROM seat_orders so JOIN technician_sessions s ON s.id = so.session_id JOIN technicians t ON t.id = so.technician_id
    WHERE so.visit_id = ${visitId} AND so.status = 'placed' AND s.status = 'waiting' ORDER BY so.id LIMIT 1`;
  return o ?? null;
}
const pendingText = (o: { techNo: string; techName: string }) => `这张手牌已经点了 ${o.techNo} 号 ${o.techName}，还没开始：等这一单开始后再点，或呼叫服务顾问`;

/** 确认页前先核对手牌（只读）：在店、没锁、没有没开始的座位屏单 */
export async function checkSeatTag(deps: Deps, raw: unknown): Promise<SeatTagCheck> {
  const { cardUid } = parse(z.object({ cardUid: CardUid }), raw);
  const hit = await tagOfCard(deps.sql, cardUid);
  const pending = await pendingSeatOrder(deps.sql, hit.visitId);
  if (pending) throw conflict('SEAT_ORDER_PENDING', pendingText(pending));
  return { tagHint: maskTag(hit.tagCode) };
}

// ───────────────────────── 下单 ─────────────────────────

const OrderInput = z.object({
  clientKey: z.uuid('缺少有效的操作编号，请回到照片墙重新选'),
  cardUid: CardUid,
  technicianId: z.number().int().positive(),
  itemId: z.number().int().positive(),
  expectedTotal: positiveCents('费用'),
  queued: z.boolean(),
});

const orderSql = (db: Db) => db`
  SELECT so.id, so.client_key, so.status, coalesce(sp.bed_no, sp.code) AS bed_code, h.code AS tag_code,
         t.tech_no, coalesce(nullif(t.nickname, ''), t.name) AS tech_name, i.name AS item_name, so.amount_cents, so.queued, so.created_at,
         s.status AS session_status, so.cancel_reason, so.cancelled_at, cb.display_name AS cancelled_by_name
  FROM seat_orders so
  JOIN spaces sp ON sp.id = so.space_id JOIN hand_tags h ON h.id = so.tag_id JOIN technicians t ON t.id = so.technician_id
  JOIN service_items i ON i.id = so.item_id JOIN technician_sessions s ON s.id = so.session_id
  LEFT JOIN staff cb ON cb.id = so.cancelled_by`;

interface OrderRow {
  id: number;
  clientKey: string;
  status: 'placed' | 'cancelled';
  bedCode: string;
  tagCode: string;
  techNo: string;
  techName: string;
  itemName: string;
  amountCents: number;
  queued: boolean;
  createdAt: Date;
  sessionStatus: string;
  cancelReason: string;
  cancelledAt: Date | null;
  cancelledByName: string | null;
}

const orderView = (r: OrderRow): SeatOrderView => ({
  id: Number(r.id),
  clientKey: r.clientKey,
  status: r.status,
  bedLabel: r.bedCode,
  tagHint: maskTag(r.tagCode),
  techNo: r.techNo,
  techName: r.techName,
  itemName: r.itemName,
  amountCents: Number(r.amountCents),
  queued: r.queued,
  createdAt: new Date(r.createdAt).toISOString(),
  sessionStatus: r.sessionStatus,
});

/** 这台座位屏按操作编号查回的一单（结果待确认时用）；没有为 null */
async function seatOrderByKey(db: Db, terminalId: number, key: string): Promise<SeatOrderView | null> {
  const [r] = await db<OrderRow[]>`${orderSql(db)} WHERE so.client_key = ${key} AND so.terminal_id = ${terminalId} AND so.store_id = ${currentStoreId()}`;
  return r ? orderView(r) : null;
}

/**
 * 刷手牌下单（JF15–JF17、JF21、JF23、JF24）。操作编号的摘要按提交上来的算（床位、芯片号、技师、项目、标价、客人看到的忙闲）：
 * 原样重提按编号认出原来那一单，不再核对会变的前提（手牌这会儿结了账、技师这会儿派走了都照样返回原来那一单）。
 */
export async function placeSeatOrder(deps: Deps, seat: Seat, raw: unknown, ctx: OpContext): Promise<SeatOrderView> {
  const input = parse(OrderInput, raw);
  const { clientKey: key, ...payload } = input;
  const requestHash = hashRequest({ op: 'seat_order', spaceId: seat.spaceId, ...payload });
  const { PostInput, postChargesTx } = await loadBills();
  await runIdempotent(deps, { key, opType: 'bill_post', requestHash }, async (tx) => {
    const at = ctx.at ?? new Date();
    const hit = await tagOfCard(tx, input.cardUid);
    // 来访 → 账单 → 技师队列：锁住以后再核对手牌、没开始的单、技师忙不忙（挂账里再锁一遍是同一事务，不冲突）
    const visit = (await lockVisits(tx, [hit.visitId])).get(hit.visitId)!;
    assertOpen(visit);
    if (Number(visit.tagId) !== hit.tagId) throw conflict('SEAT_TAG_NOT_IN_STORE', '这张手牌刚刚换了客人，请呼叫服务顾问');
    assertBillUnlocked(visit);
    await tx`SELECT id FROM bills WHERE id = ${visit.billId} FOR UPDATE`;
    const pending = await pendingSeatOrder(tx, visit.id);
    if (pending) throw conflict('SEAT_ORDER_PENDING', pendingText(pending));
    await lockQueue(tx);
    const t = await seatTechnician(tx, input.technicianId);
    if (!t) throw conflict('SEAT_TECH_UNAVAILABLE', '这位技师现在不能下单了，请回到照片墙换一位，或呼叫服务顾问');
    const today = await businessDate(tx, deps, at);
    const state = ((await statusMap(tx, today)).get(t.id) ?? offStatus).state;
    if (state === 'off' || state === 'leave') throw conflict('SEAT_TECH_OFF', `${t.techNo} 号今天休息，请换一位技师`);
    const busy = state === 'rest' || (await busySessionOf(tx, t.id)) !== null;
    // 客人看到的是空闲、此刻刚被派走：不替客人排队，让客人看清楚再确认（JF15）
    if (busy && !input.queued) throw conflict('SEAT_TECH_JUST_TAKEN', `${t.techNo} 号刚刚被安排了，可以排这位的下一钟（做完手上这钟就来），或换一位空闲的技师`);
    const posted = await postChargesTx(
      tx,
      deps,
      visit.id,
      parse(PostInput, { clientKey: key, lines: [{ itemId: input.itemId, quantity: 1, technicianId: t.id, callType: 'designated' }], expectedTotal: input.expectedTotal }),
      { key, requestHash, backfill: null },
      ctx,
      { session: { dispatch: { startNow: false, spaceId: seat.spaceId, via: 'seat' } } },
    );
    const [line] = await tx<{ sessionId: number | null }[]>`SELECT session_id FROM bill_lines WHERE post_key = ${key} AND session_id IS NOT NULL ORDER BY id LIMIT 1`;
    if (!line?.sessionId) throw conflict('SEAT_DISPATCH_FAILED', '没派出钟单，请呼叫服务顾问');
    const [row] = await tx<{ id: number }[]>`
      INSERT INTO seat_orders (store_id, terminal_id, space_id, visit_id, tag_id, technician_id, item_id, session_id, amount_cents, queued, client_key, created_by, created_at)
      VALUES (${currentStoreId()}, ${seat.id}, ${seat.spaceId}, ${visit.id}, ${hit.tagId}, ${t.id}, ${input.itemId}, ${line.sessionId}, ${posted.total}, ${busy}, ${key}, ${ctx.actor.id}, ${at})
      RETURNING id`;
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'seat_order_placed',
      targetType: 'visit',
      targetId: visit.id,
      detail: {
        seatOrderId: Number(row!.id),
        bed: seat.label,
        tag: hit.tagCode,
        technician: `${t.techNo} 号 ${t.name}`,
        item: posted.lines[0]?.name ?? '',
        amount: posted.total,
        queued: busy,
        sessionId: Number(line.sessionId),
      },
      ip: ctx.ip,
      businessDate: today,
    });
    return visit.id;
  });
  const order = await seatOrderByKey(deps.sql, seat.id, key);
  // 编号用在了别的地方（同一个编号先挂过别的账）：按「编号用过」拒绝
  if (!order) throw conflict('IDEMPOTENCY_CONFLICT', '这一单的编号已经用过，请回到照片墙重新下单');
  return order;
}

// ───────────────────────── 钟房：列表与撤销（JF16） ─────────────────────────

const cancellableUntil = (r: OrderRow) => (r.status === 'placed' && r.sessionStatus === 'waiting' ? new Date(new Date(r.createdAt).getTime() + SEAT_CANCEL_MINUTES * 60_000).toISOString() : null);

export async function listSeatOrders(db: Db): Promise<SeatOrderList> {
  const rows = await db<OrderRow[]>`${orderSql(db)} WHERE so.store_id = ${currentStoreId()} AND so.created_at > now() - interval '12 hours' ORDER BY so.id DESC LIMIT 50`;
  const orders: SeatOrderAdmin[] = rows.map((r) => ({
    ...orderView(r),
    tagCode: r.tagCode,
    cancellableUntil: cancellableUntil(r),
    cancelReason: r.cancelReason,
    cancelledBy: r.cancelledByName,
    cancelledAt: r.cancelledAt ? new Date(r.cancelledAt).toISOString() : null,
  }));
  return { serverTime: new Date().toISOString(), orders };
}

const CancelInput = z.object({
  reason: z.string('请写撤销原因').trim().min(2, '撤销原因至少 2 个字').max(SEAT_CANCEL_REASON_MAX, `撤销原因最多 ${SEAT_CANCEL_REASON_MAX} 字`),
});

/**
 * 钟房撤销座位屏单（JF16）：下单后 SEAT_CANCEL_MINUTES 分钟内、钟单还没开始的；作废那条明细（原因「座位屏撤销：…」）、取消钟单，
 * 这一单只改状态并记原因、经办人、时刻。已经撤销的原样重提照样成功（不再动账）；过了时限、已经开始的按退钟走（钟房「退钟」）。
 */
export async function cancelSeatOrder(deps: Deps, id: number, raw: unknown, ctx: OpContext): Promise<void> {
  const { reason } = parse(CancelInput, raw);
  const [peek] = await deps.sql<{ visitId: number }[]>`SELECT visit_id FROM seat_orders WHERE id = ${id} AND store_id = ${currentStoreId()}`;
  if (!peek) throw notFound('座位屏单不存在');
  let released = false;
  await deps.sql.begin(async (tx) => {
    await setTxTimeouts(tx);
    const at = ctx.at ?? new Date();
    // 来访 → 账单 → 座位屏单 → 技师队列 → 钟单 → 明细
    const visit = (await lockVisits(tx, [Number(peek.visitId)])).get(Number(peek.visitId))!;
    await tx`SELECT id FROM bills WHERE id = ${visit.billId} FOR UPDATE`;
    const [o] = await tx<{ status: string; sessionId: number; createdAt: Date; clientKey: string }[]>`
      SELECT status, session_id, created_at, client_key FROM seat_orders WHERE id = ${id} FOR UPDATE`;
    if (o!.status === 'cancelled') return;
    assertOpen(visit);
    assertBillUnlocked(visit);
    if (at.getTime() > new Date(o!.createdAt).getTime() + SEAT_CANCEL_MINUTES * 60_000) {
      throw conflict('SEAT_CANCEL_EXPIRED', `座位屏单下单超过 ${SEAT_CANCEL_MINUTES} 分钟，不能在这里撤销：请在钟房按「取消派钟 / 退钟」办`);
    }
    const sessionId = Number(o!.sessionId);
    // 技师队列 → 钟单一行（与上钟同一个顺序）：锁住以后再核对还是待上钟——同时有人点上钟的，等它提交后这里读到「在钟上」就拒绝，
    // 不经这条特殊撤销退掉已经开始的钟（Codex 审查 ca779b1 的 P1）
    await lockQueue(tx);
    const s = await lockSession(tx, sessionId);
    if (!s || s.status !== 'waiting') throw conflict('SEAT_ORDER_STARTED', `钟单 ${s?.sessionNo ?? ''} 已经开始或结束，不能在这里撤销：请在钟房按「退钟」办`);
    const text = `座位屏撤销：${reason}`;
    const lines = await tx<{ id: number; name: string; quantity: number; amount: number }[]>`
      SELECT id, name, quantity, amount FROM bill_lines WHERE session_id = ${sessionId} AND status = 'active' ORDER BY id FOR UPDATE`;
    for (const l of lines) await tx`UPDATE bill_lines SET status = 'voided', void_reason = ${text}, voided_by = ${ctx.actor.id}, voided_at = ${at} WHERE id = ${l.id}`;
    const total = lines.reduce((sum, l) => sum + Number(l.amount), 0);
    if (lines.length) await tx`UPDATE bills SET amount_cents = amount_cents - ${total}, line_count = line_count - ${lines.length} WHERE id = ${visit.billId}`;
    await syncSessionAfterVoid(tx, deps, sessionId, text, ctx.actor, at);
    await tx`UPDATE seat_orders SET status = 'cancelled', cancelled_by = ${ctx.actor.id}, cancelled_at = ${at}, cancel_reason = ${reason} WHERE id = ${id}`;
    const date = await businessDate(tx, deps, at);
    for (const l of lines) {
      await writeAudit(tx, {
        staffId: ctx.actor.id,
        action: 'frontdesk_void',
        targetType: 'visit',
        targetId: visit.id,
        detail: { visitNo: visit.visitNo, lineId: Number(l.id), name: l.name, quantity: l.quantity, amount: Number(l.amount), reason: text },
        ip: ctx.ip,
        businessDate: date,
      });
    }
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'seat_order_cancelled',
      targetType: 'visit',
      targetId: visit.id,
      detail: { seatOrderId: id, sessionId, reason, amount: total },
      ip: ctx.ip,
      businessDate: date,
    });
    released = true;
  });
  if (released) await releaseQueued(deps, { visitId: Number(peek.visitId), actor: ctx.actor });
}

// ───────────────────────── 后台预览 ─────────────────────────

/**
 * 后台「对客屏 → 预览座位屏」（#733）：座位屏只有绑了床位的终端号打得开，店员要看客人看到的样子走这里。
 * 与座位屏同一份照片墙；照片照第 5 批的地址（店员登录就能取）；项目按店里排在最前的一张休息大厅床位算（没有床位的不列项目）。
 * 只读：不能刷手牌、不能下单、不能呼叫服务顾问
 */
async function previewBed(db: Db): Promise<SeatView['bed']> {
  const rows = await db<{ id: number; code: string; businessType: string }[]>`
    SELECT sp.id, coalesce(sp.bed_no, sp.code) AS code, sp.business_type
    FROM spaces sp JOIN floors f ON f.id = sp.floor_id
    WHERE sp.store_id = ${currentStoreId()} AND sp.active AND sp.deleted_at IS NULL
    ORDER BY f.sort_order, f.code, coalesce(sp.bed_no, sp.code)`;
  const bed = rows.find((r) => isLobbyBusinessType(r.businessType));
  return bed ? { spaceId: Number(bed.id), label: bed.code } : { spaceId: 0, label: '' };
}

export async function seatPreview(deps: Deps): Promise<SeatView> {
  return buildSeatView(deps, await previewBed(deps.sql), (urls) => [...urls]);
}

export async function seatPreviewItems(deps: Deps, technicianId: number): Promise<SeatItemsView> {
  const bed = await previewBed(deps.sql);
  if (!bed.spaceId) {
    if (!(await seatTechnician(deps.sql, technicianId))) throw notFound('这位技师现在不在照片墙上，请回到照片墙重新选');
    return { technicianId, items: [], roomOnly: 0 };
  }
  return seatItems(deps, bed, technicianId);
}

// ───────────────────────── 路由 ─────────────────────────

export function registerSeatScreenRoutes(app: FastifyInstance, deps: Deps) {
  const { sql } = deps;
  const terminal = guard('technician.roomTerminal');
  const seat = (req: FastifyRequest) => requireSeat(sql, req);

  app.get('/api/room-terminal/seat', { preHandler: terminal }, async (req) => seatView(deps, await seat(req)));
  app.get('/api/room-terminal/seat/techs/:id/items', { preHandler: terminal }, async (req) => seatItems(deps, await seat(req), parse(idParam, req.params).id));
  app.post('/api/room-terminal/seat/tag', { preHandler: terminal }, async (req) => {
    await seat(req);
    return checkSeatTag(deps, req.body);
  });
  app.post('/api/room-terminal/seat/orders', { preHandler: terminal }, async (req) => placeSeatOrder(deps, await seat(req), req.body, ctxOf(req)));
  // 结果待确认时按操作编号查回（只查这台座位屏下的）
  app.get('/api/room-terminal/seat/orders/:key', { preHandler: terminal }, async (req) => {
    const s = await seat(req);
    const { key } = parse(z.object({ key: z.uuid('操作编号不正确') }), req.params);
    const order = await seatOrderByKey(sql, s.id, key);
    if (!order) throw notFound('没查到这一单：没有记上');
    return order;
  });
  // 照片：只给开了对客展示的在职技师名册上挂着的那几张（本店，第 1–3 张）；内容不会变，浏览器长期缓存
  app.get('/api/room-terminal/seat/photos/:id', { preHandler: terminal }, async (req, reply) => {
    await seat(req);
    const { id } = parse(idParam, req.params);
    const [img] = await sql<{ mime: string; sizeBytes: number; data: Buffer | null; storage: 'db' | 'external'; objectKey: string | null }[]>`
      SELECT p.mime, p.size_bytes, p.data, p.storage, o.key AS object_key
      FROM technician_photos p LEFT JOIN blob_objects o ON o.id = p.object_id
      WHERE p.id = ${id} AND p.store_id = ${currentStoreId()}
        AND EXISTS (SELECT 1 FROM technicians t WHERE p.id IN (t.photo_id, t.photo2_id, t.photo3_id) AND t.store_id = ${currentStoreId()} AND t.active AND t.customer_visible)`;
    if (!img) throw notFound('照片不存在');
    const data = await readBlobBuffer(
      sql,
      deps.config,
      { storage: img.storage, data: img.data, objectKey: img.objectKey, sizeBytes: Number(img.sizeBytes) },
      { staffId: req.actor.id, via: 'technician_photo' },
    );
    reply.header('content-type', img.mime).header('cache-control', 'private, max-age=31536000, immutable');
    return reply.send(data);
  });

  // 后台预览：与第 5 批的榜、技师照片同一组只读权限（维护名册、钟房派钟、上钟轮播任一项）
  const read = guardAny('technician.manage', 'technician.dispatch', 'technician.board');
  app.get('/api/seat-screen/preview', { preHandler: read }, async () => seatPreview(deps));
  app.get('/api/seat-screen/preview/techs/:id/items', { preHandler: read }, async (req) => seatPreviewItems(deps, parse(idParam, req.params).id));

  // 钟房：最近的座位屏单、2 分钟内撤销
  const dispatch = guard('technician.dispatch');
  app.get('/api/seat-orders', { preHandler: dispatch }, async () => listSeatOrders(sql));
  app.post('/api/seat-orders/:id/cancel', { preHandler: dispatch }, async (req) => {
    await cancelSeatOrder(deps, parse(idParam, req.params).id, req.body, ctxOf(req));
    return listSeatOrders(sql);
  });
}
