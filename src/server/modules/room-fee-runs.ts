// 房间开始计费、撤销计费（店主 2026-12-15 第 3 批 3b，docs/ROOM_BILLING_1215.md 第 4.2 节，FJ5–FJ7、FJ13、FJ37、FJ40–FJ42；迁移 694）。
// 门店开关「新房费计价」打开以后，技师服务房开了房默认「未计费」（FJ4、FJ5），前台点「开始计费」才计：
//   · 开始计费：存这间房房型收费方案的快照（FJ42），先把起开费挂进先登记那位客人的手牌（FJ7、FJ40；只卖套餐的挂选的那一档）；
//   · 房间结束（退房、下钟后自动转待清、收银台最后一位结账）按计费单算到那一刻，扣掉已经挂了的、挂余下的或差额（room-center-fees.ts）；
//   · 撤销计费：开始计费 15 分钟内能开房的人都能撤，超过要值班经理及以上（frontdesk.correct）；写原因，起开费那一行作废（FJ13）。
//     「当场授权」（别的经理到场输密码）留到 3d。
// 加锁顺序（docs/LOCKING.md 第 1 节「房态中心」）：房态行 → 来访 → 账单 → 登记单 → 计费单 → 明细。收银台结账不锁房态行，
// 也是来访 → 账单 → 登记单 → 计费单，两边不会互相等。操作编号记成调度一类 space_dispatch（与退房、换房一样），ref 是房间事件。

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can } from '@shared/permissions';
import { FEE_REVOKE_MINUTES, type RoomFeeAction } from '@shared/room-center';
import { newRoomFeeApplies } from '@shared/room-center-rules';
import { feeChoicesOf, feeQuoteText, roomFeeQuote, type FeeChoice } from '@shared/room-fee-calc';
import { feePlanText } from '@shared/room-fees';
import { formatYuan } from '@shared/money';
import { guard } from '../auth/guard';
import { ctxOf, type Actor, type Deps, type OpContext } from '../lib/context';
import { writeAudit } from '../lib/audit';
import { conflict, forbidden, unprocessable } from '../lib/errors';
import { parse } from '../lib/validate';
import { assertBillUnlocked, assertOpen, hashRequest, lockVisits } from './frontdesk';
import { assertRoomVersion, bumpRoomVersion, logRoomEvent } from './room-center-core';
import { chargeRoomEndFeeTx, loadRoomCenterRules, roomSegmentOf, type RoomFeeQuote } from './room-center-fees';
import { openRooms, roomCategoryOf, roomOf, runRoomOp } from './room-center-ops';
import { endFeeRunTx, runFitsSegment, runningFeeRun, type FeeRunSegment } from './room-fee-runs-core';
import { feePlansByCategory } from './room-fee-plans';

export const MAX_FEE_REVOKE_REASON = 64;

const clientKey = z.uuid('缺少有效的操作编号，请刷新页面后重试');
const expectedVersion = z.number('缺少房态版本号，请刷新页面后重试').int().min(0);

export const FeeStartInput = z.object({
  clientKey,
  expectedVersion,
  /** 只卖套餐的选哪一档（`feeChoicesOf` 的 value，如 package:6）；按小时的不带 */
  choice: z.string().trim().max(32, '选的档不正确').default(''),
});

export const FeeRevokeInput = z.object({
  clientKey,
  expectedVersion,
  runId: z.number('缺少计费单，请刷新页面后重试').int().positive(),
  reason: z.string('请填写撤销原因').trim().min(2, '请填写撤销原因（至少 2 个字）').max(MAX_FEE_REVOKE_REASON, `原因最多 ${MAX_FEE_REVOKE_REASON} 字`),
});

/** 开始计费：建计费单、挂起开费（金额为 0 的不挂）、记「开始计费」房间事件与审计 */
export async function startRoomFee(deps: Deps, spaceId: number, raw: unknown, ctx: OpContext): Promise<void> {
  const { clientKey: key, ...input } = parse(FeeStartInput, raw);
  await runRoomOp(deps, ctx, { key, opType: 'space_dispatch', requestHash: hashRequest({ op: 'room_fee_start', spaceId, ...input }) }, async (tx, at, today) => {
    const x = roomOf(await openRooms(tx, today, [spaceId]), spaceId);
    assertRoomVersion(x.version, input.expectedVersion, x.label);
    if (x.kind !== 'service') throw unprocessable('FEE_NOT_SERVICE', `${x.label} 不是技师服务房：这一步只管技师服务房，派对房、客房照原来的开单、入住单收`);
    const rules = await loadRoomCenterRules(tx);
    if (!rules.newRoomFee.enabled) throw unprocessable('NEW_ROOM_FEE_OFF', '门店还没打开「新房费计价」：房费照原来的规矩在退房、结账时算');
    const registered = x.room.guests.filter((g) => g.registration && (g.registration.kind === 'normal' || g.registration.kind === 'bracket'));
    const first = registered[0];
    if (!first) throw conflict('NO_REGISTRATION', `${x.label} 现在没有登记的客人：先开房登记手牌，再开始计费`);
    // 来访 → 账单 → 登记单（与退房同一个顺序）；房费挂先登记的那位（FJ40）
    const visitId = Number(first.visit.id);
    const v = (await lockVisits(tx, [visitId])).get(visitId)!;
    assertOpen(v);
    assertBillUnlocked(v, first.visit.tagCode);
    await tx`SELECT id FROM bills WHERE id = ${v.billId} FOR UPDATE`;
    const regIds = registered.map((g) => Number(g.registration!.id)).sort((a, b) => a - b);
    const locked = await tx<{ id: number }[]>`SELECT id FROM room_registrations WHERE id IN ${tx(regIds)} AND status = 'open' ORDER BY id FOR UPDATE`;
    if (locked.length !== regIds.length) throw conflict('ROOM_CHANGED', `${x.label} 的客人刚有变化（退房或结账了），请刷新后再开始计费`);
    const seg = await roomSegmentOf(tx, spaceId, regIds);
    if (!newRoomFeeApplies(rules, seg.start)) {
      throw unprocessable('NEW_ROOM_FEE_LATER', `${x.label} 是打开「新房费计价」以前开的房：房费照原来的规矩在退房、结账时算，退房以后再开的房才能开始计费`);
    }
    const current = await runningFeeRun(tx, spaceId, true);
    if (current && runFitsSegment(current, seg.start)) throw conflict('FEE_RUNNING', `${x.label} 已经在计费了，请刷新`);
    // 之前一段剩下没收尾的（那间房早就空过）先收尾
    if (current) await endFeeRunTx(tx, current.id, at, ctx.actor.id);
    const cat = await roomCategoryOf(tx, x.room.space);
    const categoryId = cat.key.startsWith('c') ? Number(cat.key.slice(1)) : null;
    const plan = categoryId === null ? undefined : (await feePlansByCategory(tx)).get(categoryId);
    if (!plan || plan.mode === 'none') {
      throw unprocessable('NO_FEE_PLAN', `${x.label} 的房型「${cat.name}」${plan ? '不收房费' : '还没定收费'}：店主在后台「房间 → 房型与房价」改收费`);
    }
    if (plan.mode === 'hotel') throw unprocessable('FEE_NOT_SERVICE', `${x.label} 的房型按客房收，入住在入住单里办`);
    const options = feeChoicesOf(plan);
    let choice: FeeChoice | null = null;
    if (options.length) {
      const picked = options.find((o) => o.value === input.choice);
      if (!picked) throw unprocessable('FEE_CHOICE', `${x.label} 只卖套餐，先选一档（${options.map((o) => o.label).join('、')}）`);
      choice = picked.choice;
    } else if (input.choice) {
      throw unprocessable('FEE_CHOICE', `${x.label} 按小时收，不用选档`);
    }
    const segment: FeeRunSegment = { at: at.toISOString(), spaceId, room: x.room.space.code, categoryId: categoryId!, plan };
    // 起开费：这一刻按计费单算（按小时的是起开，只卖套餐的是选的那一档）
    const q0 = roomFeeQuote([{ startMs: at.getTime(), plan, room: segment.room }], at.getTime(), choice);
    if (typeof q0 === 'string') throw unprocessable('FEE_PLAN', `${x.label}：${q0}`);
    const [run] = await tx<{ id: number }[]>`
      INSERT INTO room_fee_runs (space_id, visit_id, started_at, started_by, segments, choice)
      VALUES (${spaceId}, ${visitId}, ${at}, ${ctx.actor.id}, ${tx.json([segment] as never)}, ${choice ? tx.json(choice as never) : null})
      RETURNING id`;
    const runId = Number(run!.id);
    const startText = feeQuoteText(q0);
    const detail = { room: x.label, tag: first.visit.tagCode, plan: startText, amount: q0.amount, runId, ...(choice ? { choice: options.find((o) => o.value === input.choice)!.label } : {}) };
    // 记成「房费」事件、写明是开始计费（不另加事件种类，见 @shared/room-center ROOM_FEE_ACTIONS）
    const eventId = await logRoomEvent(tx, {
      spaceId,
      kind: 'room_fee',
      registrationId: Number(first.registration!.id),
      detail: { ...detail, feeAction: 'start' satisfies RoomFeeAction },
      staffId: ctx.actor.id,
      at,
    });
    if (q0.amount > 0) {
      const hours = q0.lines.reduce((n, l) => n + l.hours * l.count, 0);
      const quote: RoomFeeQuote = {
        mode: 'plan',
        itemId: null,
        tier: null,
        itemName: '房费',
        priceText: feePlanText(plan),
        hourPrice: 0,
        stepMinutes: 60,
        minutes: 0,
        chargedMinutes: Math.max(1, hours * 60),
        amount: q0.amount,
        capped: false,
        startsAt: at.toISOString(),
        freeMinutes: 0,
        includedMinutes: null,
        overMinutes: 0,
        alreadyCharged: 0,
        visitId,
        tagCode: first.visit.tagCode,
        planText: startText,
        runId,
      };
      await chargeRoomEndFeeTx(tx, quote, {
        registrationId: Number(first.registration!.id),
        spaceId,
        label: x.label,
        businessType: x.room.space.businessType,
        code: x.room.space.code,
        billId: Number(v.billId),
        key,
        at,
        today,
        staffId: ctx.actor.id,
      });
    }
    await bumpRoomVersion(tx, [spaceId], ctx.actor.id, at);
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'room_fee_start',
      targetType: 'space',
      targetId: spaceId,
      detail: { ...detail, plan: feePlanText(plan), start: startText },
      ip: ctx.ip,
      businessDate: today,
    });
    return eventId;
  });
}

/**
 * 撤销计费：计费单记成撤销，开始计费以来挂上的房费（起开费）作废、账单合计跟着减。开始计费 15 分钟内能开房的人都能撤，
 * 超过要值班经理及以上；房费挂的手牌已经结账离店、锁了单的拒绝（先反结账、解锁）
 */
export async function revokeRoomFee(deps: Deps, spaceId: number, raw: unknown, ctx: OpContext): Promise<void> {
  const { clientKey: key, ...input } = parse(FeeRevokeInput, raw);
  await runRoomOp(deps, ctx, { key, opType: 'space_dispatch', requestHash: hashRequest({ op: 'room_fee_revoke', spaceId, ...input }) }, async (tx, at, today) => {
    const x = roomOf(await openRooms(tx, today, [spaceId]), spaceId);
    assertRoomVersion(x.version, input.expectedVersion, x.label);
    const peek = await runningFeeRun(tx, spaceId);
    if (!peek || peek.id !== input.runId) throw conflict('FEE_NOT_RUNNING', `${x.label} 现在没在计费（可能已经撤销或房间已经结束），请刷新`);
    const elapsed = Math.floor((at.getTime() - Date.parse(peek.startedAt)) / 60_000);
    if (elapsed > FEE_REVOKE_MINUTES && !can(ctx.actor, 'frontdesk.correct')) {
      throw forbidden(`开始计费已经 ${elapsed} 分钟，超过 ${FEE_REVOKE_MINUTES} 分钟要值班经理及以上撤销`);
    }
    // 这张计费单挂上的房费：先看挂在哪几位的账上，再按 来访 → 账单 → 计费单 → 明细 锁
    const charged = await tx<{ lineId: number; visitId: number }[]>`
      SELECT l.id AS line_id, v.id AS visit_id FROM room_fee_charges c JOIN bill_lines l ON l.id = c.bill_line_id JOIN visits v ON v.bill_id = l.bill_id
      WHERE c.run_id = ${peek.id} AND l.status = 'active' ORDER BY l.id`;
    const visits = await lockVisits(
      tx,
      charged.map((c) => Number(c.visitId)),
    );
    for (const v of visits.values()) {
      assertOpen(v);
      assertBillUnlocked(v);
    }
    const billIds = [...new Set([...visits.values()].map((v) => Number(v.billId)))].sort((a, b) => a - b);
    if (billIds.length) await tx`SELECT id FROM bills WHERE id IN ${tx(billIds)} ORDER BY id FOR UPDATE`;
    const run = await runningFeeRun(tx, spaceId, true);
    if (!run || run.id !== peek.id) throw conflict('FEE_NOT_RUNNING', `${x.label} 的计费刚有变化，请刷新`);
    const lines = charged.length
      ? await tx<{ id: number; billId: number; name: string; amount: number }[]>`
          SELECT id, bill_id, name, amount FROM bill_lines WHERE id IN ${tx(charged.map((c) => Number(c.lineId)))} AND status = 'active' ORDER BY id FOR UPDATE`
      : [];
    if (lines.length !== charged.length) throw conflict('FEE_LINES_CHANGED', `${x.label} 的房费明细刚有变化（作废或结账了），请刷新`);
    const text = `撤销计费：${input.reason}`;
    for (const l of lines) await tx`UPDATE bill_lines SET status = 'voided', void_reason = ${text}, voided_by = ${ctx.actor.id}, voided_at = ${at} WHERE id = ${l.id}`;
    for (const billId of billIds) {
      const mine = lines.filter((l) => Number(l.billId) === billId);
      if (mine.length) await tx`UPDATE bills SET amount_cents = amount_cents - ${mine.reduce((n, l) => n + l.amount, 0)}, line_count = line_count - ${mine.length} WHERE id = ${billId}`;
    }
    await tx`
      UPDATE room_fee_runs SET status = 'revoked', ended_at = greatest(${at}::timestamptz, started_at), ended_by = ${ctx.actor.id}, revoke_reason = ${input.reason},
             version = version + 1
      WHERE id = ${run.id}`;
    await bumpRoomVersion(tx, [spaceId], ctx.actor.id, at);
    const voided = lines.reduce((n, l) => n + l.amount, 0);
    const detail = { room: x.label, reason: input.reason, runId: run.id, minutes: elapsed, amount: voided, startedAt: run.startedAt };
    const eventId = await logRoomEvent(tx, { spaceId, kind: 'room_fee', detail: { ...detail, feeAction: 'revoke' satisfies RoomFeeAction }, staffId: ctx.actor.id, at });
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'room_fee_revoke',
      targetType: 'space',
      targetId: spaceId,
      detail: { ...detail, voidedText: voided > 0 ? `作废房费 ${formatYuan(voided)}` : '没挂房费', lines: lines.map((l) => l.name), late: elapsed > FEE_REVOKE_MINUTES },
      ip: ctx.ip,
      businessDate: today,
    });
    return eventId;
  });
}

/** 路由（房态中心 registerRoomCenterRoutes 里调）：与退房同一个权限（钟房派钟）、同一类操作编号（space_dispatch） */
export function registerRoomFeeRoutes(app: FastifyInstance, deps: Deps, h: { board: (req: { actor: Actor }) => Promise<unknown>; space: (req: { params: unknown }) => Promise<number> }) {
  const dispatch = guard('technician.dispatch');
  app.post('/api/room-center/rooms/:id/fee-start', { preHandler: dispatch }, async (req) => {
    await startRoomFee(deps, await h.space(req), req.body, ctxOf(req));
    return h.board(req);
  });
  app.post('/api/room-center/rooms/:id/fee-revoke', { preHandler: dispatch }, async (req) => {
    await revokeRoomFee(deps, await h.space(req), req.body, ctxOf(req));
    return h.board(req);
  });
}
