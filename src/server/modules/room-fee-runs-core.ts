// 房间计费单的读与收尾（店主 2026-12-15 第 3 批 3b，docs/ROOM_BILLING_1215.md 第 4.2 节，迁移 694）。
// 门店开关「新房费计价」打开以后，房间点「开始计费」建一张计费单（room-fee-runs.ts），存开始那一刻房型收费方案的快照；
// 退房、下钟后自动转待清、收银台结账时房费按它算（room-center-fees.ts 的 quoteRoomFee、cashierRoomFees），房间结束时收尾（这里的 endIdleFeeRunsTx）。
// 这个文件只读计费单、收尾，不引房态中心的写操作，免得互相引用。

import { roomFeeQuote, type FeeChoice, type FeeQuote } from '@shared/room-fee-calc';
import type { RoomFeePlan } from '@shared/room-fees';
import type { Db, Tx } from '../db';
import { conflict } from '../lib/errors';
import { currentStoreId } from '../lib/store-context';

/** 一段：开始计费或换进这间房那一刻的房间与收费方案快照 */
export interface FeeRunSegment {
  at: string;
  spaceId: number;
  room: string;
  categoryId: number;
  plan: RoomFeePlan;
}

export interface FeeRun {
  id: number;
  spaceId: number;
  /** 房费挂给谁：开始计费时先登记的那位 */
  visitId: number;
  status: 'running' | 'ended' | 'revoked';
  startedAt: string;
  startedBy: number;
  segments: FeeRunSegment[];
  choice: FeeChoice | null;
  version: number;
  /** 结束、撤销的时刻；在计费的为 null */
  endedAt: string | null;
}

const COLUMNS = (db: Db) => db`id, space_id, visit_id, status, started_at, started_by, segments, choice, version, ended_at`;

const runOf = (r: FeeRun): FeeRun => ({
  ...r,
  id: Number(r.id),
  spaceId: Number(r.spaceId),
  visitId: Number(r.visitId),
  startedBy: Number(r.startedBy),
  startedAt: new Date(r.startedAt).toISOString(),
  endedAt: r.endedAt ? new Date(r.endedAt).toISOString() : null,
});

/** 这几间房在计费的计费单（只读、不加锁） */
export async function runningFeeRuns(db: Db, spaceIds: number[]): Promise<Map<number, FeeRun>> {
  if (spaceIds.length === 0) return new Map();
  const rows = await db<FeeRun[]>`
    SELECT ${COLUMNS(db)} FROM room_fee_runs
    WHERE store_id = ${currentStoreId()} AND status = 'running' AND space_id IN ${db([...new Set(spaceIds)])}`;
  return new Map(rows.map((r) => [Number(r.spaceId), runOf(r)]));
}

/**
 * 这间房在计费的计费单；lock 时锁住这一行（调用方已锁房态行）。
 * 在计费的单就是这间房现在这一段的：房间空了就收尾（endIdleFeeRunsTx，退房、结账、撤房、自动转待清都调），房间从没人到有人之前
 * 也先收尾剩下的（endIdleFeeRunsTx，开房登记、换进来都调），所以不再按现在的登记单去推「这张单对不对得上这一段」——
 * 单独换走一位以后，留下的客人登记得晚于开始计费，那样推会把在计费的单当成旧单、房费不收（Codex 审查 #686）
 */
export async function runningFeeRun(db: Db, spaceId: number, lock = false): Promise<FeeRun | null> {
  const [row] = lock
    ? await db<FeeRun[]>`SELECT ${COLUMNS(db)} FROM room_fee_runs WHERE store_id = ${currentStoreId()} AND status = 'running' AND space_id = ${spaceId} FOR UPDATE`
    : await db<FeeRun[]>`SELECT ${COLUMNS(db)} FROM room_fee_runs WHERE store_id = ${currentStoreId()} AND status = 'running' AND space_id = ${spaceId}`;
  return row ? runOf(row) : null;
}

/**
 * 这间房这一段（从 segmentStart 开房起、到 until 为止）的计费单：这一段里开始计费的、没撤销的最近一张（在计费的或已经结束的）；没有为 null。
 * 结账、退房按它认这一段是不是照计费单收：在计费的照它收；已经结束的这一段房费已经收过，不再按旧规矩收（开关后来关了也一样）
 */
export async function segmentFeeRun(db: Db, spaceId: number, segmentStart: Date, until: Date): Promise<FeeRun | null> {
  const [row] = await db<FeeRun[]>`
    SELECT ${COLUMNS(db)} FROM room_fee_runs
    WHERE store_id = ${currentStoreId()} AND space_id = ${spaceId} AND status <> 'revoked' AND started_at >= ${segmentStart} AND started_at <= ${until}
    ORDER BY started_at DESC, id DESC LIMIT 1`;
  return row ? runOf(row) : null;
}

/** 这张计费单已经挂上的房费（起开费、之前结的；那一行被作废了的不算） */
export async function chargedOfRun(db: Db, runId: number): Promise<number> {
  const [row] = await db<{ amount: number }[]>`
    SELECT coalesce(sum(c.amount), 0)::int AS amount FROM room_fee_charges c JOIN bill_lines l ON l.id = c.bill_line_id
    WHERE c.run_id = ${runId} AND l.status = 'active'`;
  return Number(row?.amount ?? 0);
}

/** 计费单到 at 这一刻应收多少（@shared/room-fee-calc）；算不了返回原因 */
export function feeRunQuote(run: Pick<FeeRun, 'segments' | 'choice'>, at: Date): FeeQuote | string {
  return roomFeeQuote(
    run.segments.map((s) => ({ startMs: Date.parse(s.at), plan: s.plan, room: s.room })),
    at.getTime(),
    run.choice,
  );
}

/**
 * 房间结束（事务里，这几间房的登记单已经收尾以后调）：已经没有开着的登记单的房间，在计费的计费单记成结束。
 * 退房、下钟后自动转待清、收银台结账、撤房、撤销来访都调；房间从没人到有人之前（开房登记、换进来，房态行已锁）也调一次，
 * 把房间从别的路径空出来、没收尾的旧单先收尾，新开的房不接着它算。返回收尾了哪几张
 */
export async function endIdleFeeRunsTx(tx: Tx, spaceIds: number[], at: Date, staffId: number): Promise<number[]> {
  if (spaceIds.length === 0) return [];
  const rows = await tx<{ id: number }[]>`
    UPDATE room_fee_runs r SET status = 'ended', ended_at = greatest(${at}::timestamptz, r.started_at), ended_by = ${staffId}, version = r.version + 1
    WHERE r.store_id = ${currentStoreId()} AND r.status = 'running' AND r.space_id IN ${tx([...new Set(spaceIds)])}
      AND NOT EXISTS (SELECT 1 FROM room_registrations g WHERE g.space_id = r.space_id AND g.status = 'open' AND g.kind IN ('normal', 'bracket'))
    RETURNING r.id`;
  return rows.map((r) => Number(r.id));
}

/** 一张计费单记成结束（事务里，已锁那一行；换去的房间剩下没收尾的旧单） */
async function endFeeRunTx(tx: Tx, runId: number, at: Date, staffId: number): Promise<void> {
  await tx`
    UPDATE room_fee_runs SET status = 'ended', ended_at = greatest(${at}::timestamptz, started_at), ended_by = ${staffId}, version = version + 1
    WHERE id = ${runId} AND status = 'running'`;
}

/** 一张计费单最多几段（换几次房），与迁移 694 的约束一样 */
export const MAX_FEE_SEGMENTS = 50;

/**
 * 换房：计费单跟着换到新房间（事务里，两间房的房态行、登记单、这张计费单都已锁），接一段——照原来那一段的收费方案快照
 * （整间换、单独换都只能换同一个房型，FT-11；FJ42 开始计费以后按那一刻的价）。换去的房间剩下没收尾的旧单先收尾
 */
export async function moveFeeRunTx(tx: Tx, run: FeeRun, to: { spaceId: number; room: string }, at: Date, staffId: number): Promise<void> {
  if (run.segments.length >= MAX_FEE_SEGMENTS) {
    throw conflict('FEE_RUN_SEGMENTS', `这间房计费以来已经换了 ${MAX_FEE_SEGMENTS - 1} 次房：先退房结房费，再开房重新计费`);
  }
  const stale = await runningFeeRun(tx, to.spaceId, true);
  if (stale) await endFeeRunTx(tx, stale.id, at, staffId);
  const last = run.segments[run.segments.length - 1]!;
  const next: FeeRunSegment = { ...last, at: new Date(Math.max(at.getTime(), Date.parse(last.at))).toISOString(), spaceId: to.spaceId, room: to.room };
  await tx`
    UPDATE room_fee_runs SET space_id = ${to.spaceId}, segments = ${tx.json([...run.segments, next] as never)}, version = version + 1
    WHERE id = ${run.id} AND status = 'running'`;
}
