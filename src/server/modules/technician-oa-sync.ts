// 技师排班与休假自动镜像到 OA 考勤（店主 2026-12-22 技师板块 0→1 断点 2，迁移 1072）：
//   1. 以「技师管理 → 班次/排班/轮班/临时调班」为主数据源，对已绑定员工账号（technicians.staff_id）的技师，
//      自动镜像同步到 OA 班次（oa_shifts）与 OA 排班表（oa_schedules，直接 published 生效，供 WCP 我的排班、打卡、请假时长与考勤结算使用）；
//      已打过卡的 OA 排班班次保持不动，避免破坏考勤打卡关联；
//   2. 技师管理/钟房批准休假单（decideLeave）时同步写入 oa_attendance_covers（tech_leave_id = leave.id）并重算考勤；
//      销假（cancelLeave）时同步删除对应覆盖并重算考勤。
//
// 加锁顺序（严格无环，见 docs/LOCKING.md）：
//   · 班次/排班镜像：由调用方先持 lockTechAdmin → technician_shifts / technicians → 本模块按序取 lockSetup → oa_shifts → lockStaffAttendance(staffIds 升序) → oa_schedules；
//   · 休假覆盖同步：由调用方在 lockQueue 之前先持 lockStaffAttendance([staffId])（与 OA 请假审批同序），本模块只读写 oa_attendance_covers 与 resettleStaffDays。

import { shiftDate } from '@shared/labels';
import { SHIFT_WINDOW_DEFAULTS } from '@shared/oa';
import type { LeaveType } from '@shared/technician-admin';
import type { Tx } from '../db';
import type { Deps } from '../lib/context';
import { currentStoreId } from '../lib/store-context';
import { lockSetup, lockStaffAttendance, NOT_EMPLOYEE_ROLES, resettleStaffDays } from './oa';

export interface TechShiftMirrorInput {
  id: number;
  name: string;
  startMinute: number;
  endMinute: number;
  active: boolean;
  oaShiftId?: number | null;
}

export interface TechScheduleMirrorCell {
  staffId: number;
  date: string;
  techShiftId: number | null;
}

const OA_SHIFT_PREFIX = '技师·';

/** 生成不与本店其他 OA 班次撞名的镜像班次名（≤ 20 字） */
async function pickMirroredShiftName(tx: Tx, storeId: number, techShiftId: number, rawName: string, selfOaShiftId: number | null): Promise<string> {
  const trimmed = rawName.trim();
  const base = `${OA_SHIFT_PREFIX}${trimmed}`.slice(0, 20);
  const [dup] = await tx<{ id: number }[]>`
    SELECT id FROM oa_shifts
    WHERE store_id = ${storeId} AND lower(btrim(name)) = lower(btrim(${base}))
      ${selfOaShiftId === null ? tx`` : tx`AND id <> ${selfOaShiftId}`}
    LIMIT 1`;
  if (!dup) return base;
  const suffix = `#${techShiftId}`;
  return `${OA_SHIFT_PREFIX}${trimmed.slice(0, Math.max(1, 20 - OA_SHIFT_PREFIX.length - suffix.length))}${suffix}`;
}

/** 将一条技师班次镜像到 oa_shifts（新建或更新名称/时段/启停状态），返回关联的 oa_shift_id */
export async function mirrorTechShiftToOa(tx: Tx, shift: TechShiftMirrorInput, actorId: number, opts?: { setupLocked?: boolean }): Promise<number> {
  if (!opts?.setupLocked) await lockSetup(tx);
  const store = currentStoreId();
  let oaShiftId = shift.oaShiftId ?? null;
  if (oaShiftId === null) {
    const [row] = await tx<{ oaShiftId: number | null }[]>`SELECT oa_shift_id FROM technician_shifts WHERE id = ${shift.id}`;
    oaShiftId = row?.oaShiftId == null ? null : Number(row.oaShiftId);
  }
  const oaName = await pickMirroredShiftName(tx, store, shift.id, shift.name, oaShiftId);
  if (oaShiftId !== null) {
    await tx`
      UPDATE oa_shifts
      SET name = ${oaName}, start_minute = ${shift.startMinute}, end_minute = ${shift.endMinute},
          active = ${shift.active}, version = version + 1, updated_by = ${actorId}, updated_at = now()
      WHERE id = ${oaShiftId} AND store_id = ${store}`;
    return oaShiftId;
  }
  const w = SHIFT_WINDOW_DEFAULTS;
  const [created] = await tx<{ id: number }[]>`
    INSERT INTO oa_shifts (
      store_id, name, start_minute, end_minute,
      in_advance_minutes, late_grace_minutes, in_after_minutes, out_before_minutes, out_delay_minutes,
      active, created_by, updated_by
    )
    VALUES (
      ${store}, ${oaName}, ${shift.startMinute}, ${shift.endMinute},
      ${w.inAdvanceMinutes}, ${w.lateGraceMinutes}, ${w.inAfterMinutes}, ${w.outBeforeMinutes}, ${w.outDelayMinutes},
      ${shift.active}, ${actorId}, ${actorId}
    )
    RETURNING id`;
  const createdId = Number(created!.id);
  await tx`UPDATE technician_shifts SET oa_shift_id = ${createdId} WHERE id = ${shift.id}`;
  return createdId;
}

/**
 * 将已绑定员工账号的技师排班格子批量镜像到 oa_schedules（status = 'published'）。
 * 跳过停用/非员工账号；不删除当天已经打过卡的 OA 排班，避免破坏考勤记录。
 */
export async function mirrorTechScheduleToOa(tx: Tx, rawCells: readonly TechScheduleMirrorCell[], actorId: number): Promise<void> {
  if (!rawCells.length) return;
  const store = currentStoreId();
  const dedup = new Map<string, TechScheduleMirrorCell>();
  for (const c of rawCells) dedup.set(`${c.staffId}|${c.date}`, c);
  const candidateStaffIds = [...new Set([...dedup.values()].map((c) => c.staffId))].sort((a, b) => a - b);
  const activeStaff = await tx<{ id: number }[]>`
    SELECT s.id FROM staff s LEFT JOIN staff_profiles p ON p.staff_id = s.id
    WHERE s.id IN ${tx(candidateStaffIds)} AND s.active AND NOT s.system
      AND s.role <> ALL(${NOT_EMPLOYEE_ROLES}) AND coalesce(p.status, 'active') = 'active'`;
  const activeSet = new Set(activeStaff.map((s) => Number(s.id)));
  const cells = [...dedup.values()].filter((c) => activeSet.has(c.staffId)).sort((a, b) => a.staffId - b.staffId || a.date.localeCompare(b.date));
  if (!cells.length) return;

  await lockSetup(tx);

  // 确保引用的所有技师班次都已映射到 oa_shifts
  const techShiftIds = [...new Set(cells.flatMap((c) => (c.techShiftId === null ? [] : [c.techShiftId])))].sort((a, b) => a - b);
  const oaShiftByTech = new Map<number, number>();
  if (techShiftIds.length) {
    const shiftRows = await tx<{ id: number; name: string; startMinute: number; endMinute: number; active: boolean; oaShiftId: number | null }[]>`
      SELECT id, name, start_minute, end_minute, active, oa_shift_id
      FROM technician_shifts WHERE id IN ${tx(techShiftIds)} AND store_id = ${store} ORDER BY id`;
    for (const sh of shiftRows) {
      const oaId =
        sh.oaShiftId !== null
          ? Number(sh.oaShiftId)
          : await mirrorTechShiftToOa(tx, { id: Number(sh.id), name: sh.name, startMinute: sh.startMinute, endMinute: sh.endMinute, active: sh.active, oaShiftId: null }, actorId, {
              setupLocked: true,
            });
      oaShiftByTech.set(Number(sh.id), oaId);
    }
  }

  const staffIds = [...new Set(cells.map((c) => c.staffId))].sort((a, b) => a - b);
  await lockStaffAttendance(tx, staffIds);

  for (const c of cells) {
    const targetOaShiftId = c.techShiftId === null ? null : (oaShiftByTech.get(c.techShiftId) ?? null);
    const existing = await tx<{ id: number; shiftId: number }[]>`
      SELECT id, shift_id FROM oa_schedules
      WHERE staff_id = ${c.staffId} AND work_date = ${c.date} AND store_id = ${store}
      ORDER BY shift_id FOR UPDATE`;
    const existingShiftIds = existing.map((r) => Number(r.shiftId));
    const punched = existingShiftIds.length
      ? new Set(
          (
            await tx<{ shiftId: number }[]>`
              SELECT DISTINCT shift_id FROM oa_punches
              WHERE staff_id = ${c.staffId} AND business_date = ${c.date} AND store_id = ${store} AND shift_id IN ${tx(existingShiftIds)}`
          ).map((r) => Number(r.shiftId)),
        )
      : new Set<number>();

    const toDelete = existing.filter((r) => {
      const sid = Number(r.shiftId);
      return sid !== targetOaShiftId && !punched.has(sid);
    });
    if (toDelete.length) {
      await tx`DELETE FROM oa_schedules WHERE id IN ${tx(toDelete.map((r) => Number(r.id)))}`;
    }

    if (targetOaShiftId !== null) {
      await tx`
        INSERT INTO oa_schedules (store_id, staff_id, work_date, shift_id, consecutive, status, pending_delete, draft_consecutive, published_at, published_by, created_by, updated_by)
        VALUES (${store}, ${c.staffId}, ${c.date}, ${targetOaShiftId}, false, 'published', false, NULL, now(), ${actorId}, ${actorId}, ${actorId})
        ON CONFLICT (staff_id, work_date, shift_id) DO UPDATE SET
          store_id = EXCLUDED.store_id,
          status = 'published',
          pending_delete = false,
          draft_consecutive = NULL,
          published_at = now(),
          published_by = EXCLUDED.published_by,
          updated_by = EXCLUDED.updated_by,
          updated_at = now()`;
    }
  }
}

const LEAVE_TYPE_PATTERNS: Record<LeaveType, string | null> = {
  sick: '%病%',
  annual: '%年%',
  rest: '%调休%',
  personal: '%事%',
  other: null,
};

async function matchOaLeaveTypeId(tx: Tx, leaveType: LeaveType): Promise<number | null> {
  const pat = LEAVE_TYPE_PATTERNS[leaveType];
  if (!pat) return null;
  const [row] = await tx<{ id: number }[]>`SELECT id FROM oa_leave_types WHERE active AND name LIKE ${pat} ORDER BY sort, id LIMIT 1`;
  return row ? Number(row.id) : null;
}

/**
 * 技师管理/钟房批准休假单 → 同步写入 oa_attendance_covers（已由调用方在 lockQueue 前持有 lockStaffAttendance）并重算考勤。
 * 若某一天已有 OA 请假覆盖则跳过，避免重复累计请假时长。
 */
export async function syncTechLeaveCoverToOa(
  tx: Tx,
  deps: Pick<Deps, 'config'>,
  a: { leaveId: number; staffId: number; fromDate: string; toDate: string; leaveType: LeaveType; at: Date },
): Promise<void> {
  const [grouped] = await tx`
    SELECT 1 FROM oa_group_members m JOIN oa_attendance_groups g ON g.id = m.group_id
    WHERE m.staff_id = ${a.staffId} AND g.active LIMIT 1`;
  const scheduled = grouped
    ? new Set(
        (
          await tx<{ d: string }[]>`
            SELECT DISTINCT work_date::text AS d FROM oa_schedules
            WHERE staff_id = ${a.staffId} AND status = 'published' AND work_date BETWEEN ${a.fromDate} AND ${a.toDate}`
        ).map((r) => r.d),
      )
    : null;
  const existing = new Set(
    (
      await tx<{ d: string }[]>`
        SELECT DISTINCT work_date::text AS d FROM oa_attendance_covers
        WHERE staff_id = ${a.staffId} AND kind = 'leave' AND work_date BETWEEN ${a.fromDate} AND ${a.toDate}`
    ).map((r) => r.d),
  );
  const days: { date: string; halves: number }[] = [];
  for (let d = a.fromDate; d <= a.toDate; d = shiftDate(d, 1)) {
    if (existing.has(d)) continue;
    days.push({ date: d, halves: scheduled && !scheduled.has(d) ? 0 : 2 });
  }
  if (!days.length) return;
  const leaveTypeId = await matchOaLeaveTypeId(tx, a.leaveType);
  await tx`
    INSERT INTO oa_attendance_covers (staff_id, work_date, kind, part, halves, leave_type_id, approval_id, tech_leave_id)
    SELECT ${a.staffId}, d, 'leave', 'full', h, ${leaveTypeId}, NULL, ${a.leaveId}
    FROM unnest(${days.map((x) => x.date)}::date[], ${days.map((x) => x.halves)}::int[]) AS t(d, h)
    ON CONFLICT (tech_leave_id, work_date) WHERE tech_leave_id IS NOT NULL DO NOTHING`;
  await resettleStaffDays(tx, deps.config.timezone, a.at, a.staffId, a.fromDate, a.toDate);
}

/** 技师管理销假 → 删除该休假单同步写入的 oa_attendance_covers 并重算考勤（调用方已持 lockStaffAttendance） */
export async function removeTechLeaveCoverFromOa(tx: Tx, deps: Pick<Deps, 'config'>, a: { leaveId: number; staffId: number; fromDate: string; toDate: string; at: Date }): Promise<void> {
  const deleted = await tx<{ id: number }[]>`DELETE FROM oa_attendance_covers WHERE tech_leave_id = ${a.leaveId} RETURNING id`;
  if (deleted.length) {
    await resettleStaffDays(tx, deps.config.timezone, a.at, a.staffId, a.fromDate, a.toDate);
  }
}

/** 绑定员工账号后，把该在用技师从今天起的已有技师排班补镜像到 OA（调用方需先持 lockTechAdmin → technicians FOR UPDATE） */
export async function mirrorExistingTechSchedulesToOa(tx: Tx, technicianId: number, staffId: number, today: string, actorId: number): Promise<void> {
  const upcoming = await tx<{ workDate: string; shiftId: number | null; isRest: boolean }[]>`
    SELECT work_date::text AS work_date, shift_id, is_rest FROM technician_schedule
    WHERE technician_id = ${technicianId} AND work_date >= ${today} AND (shift_id IS NOT NULL OR is_rest)
    ORDER BY work_date`;
  if (!upcoming.length) return;
  await mirrorTechScheduleToOa(
    tx,
    upcoming.map((u) => ({ staffId, date: u.workDate, techShiftId: u.isRest || u.shiftId === null ? null : Number(u.shiftId) })),
    actorId,
  );
}
