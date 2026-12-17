// 钟房看板（技师板块第 1 批，docs/TECH_1216.md 第 3 节）：看板接口多给的几样——今天的轮次、上牌时刻与在牌上的分钟数、
// 房态候排的客人、各工种缺技师（JF2、JF6、JF7）；还有右栏「技师查询」（F8，第 3.4 节、JF20）：一位技师今天的班、近 7 天出勤与资料。
// 只读、不加表、不取锁；不引钟房模块（钟房引它）。

import type { AwaitingOrder, BoardRound, BoardTechnician, KindShortage, PendingLine } from '@shared/clockroom';
import { boardTimesOf, lateMinutesOf, shortageByKind, type TechLookup, type TechLookupClock, type TechLookupDay } from '@shared/clockroom-board';
import { normalizeClockroomAlerts, type ClockroomAlerts } from '@shared/clockroom-alerts';
import { minuteOfDay } from '@shared/business-date';
import { shiftDate } from '@shared/labels';
import { maskPhone } from '@shared/mask';
import { spaceLabel } from '@shared/spaces';
import type { CallType } from '@shared/technicians';
import type { Db } from '../db';
import type { Deps } from '../lib/context';
import { notFound } from '../lib/errors';
import { currentStoreId } from '../lib/store-context';
import { settingRow } from '../lib/store-settings';
import { businessDate } from './frontdesk';
import { loadPricedItems } from './pricing';
import { approvedLeavesOn } from './technician-day';
import { loadTechMobileSettings } from './tech-mobile';
import { loadTechnicians } from './technicians';

/** 上了钟的钟单（换项目换下来的那张不算，同房态） */
const counted = (db: Db) => db`s.status IN ('serving', 'done') AND NOT EXISTS (SELECT 1 FROM session_amendments a WHERE a.session_id = s.id AND a.new_session_id IS NOT NULL)`;

/** 今天的轮次：技师编号 → 按上钟先后（JF7：一张钟单一轮，加钟记在原钟单上不另算） */
async function todayRounds(db: Db, today: string): Promise<Map<number, BoardRound[]>> {
  const rows = await db<{ technicianId: number; callType: CallType; startedAt: Date }[]>`
    SELECT s.technician_id, s.call_type, s.started_at FROM technician_sessions s JOIN visits v ON v.id = s.visit_id
    WHERE s.business_date = ${today} AND v.store_id = ${currentStoreId()} AND ${counted(db)}
    ORDER BY s.started_at, s.id`;
  const out = new Map<number, BoardRound[]>();
  for (const r of rows) out.set(r.technicianId, [...(out.get(r.technicianId) ?? []), { callType: r.callType, at: new Date(r.startedAt).toISOString() }]);
  return out;
}

/** 某天上牌、回来、下牌、暂离、休假、停牌的钟房日志 */
async function boardEvents(db: Db, from: string, to: string, technicianId: number | null) {
  const rows = await db<{ technicianId: number; kind: string; createdAt: Date; businessDate: string }[]>`
    SELECT e.technician_id, e.kind, e.created_at, e.business_date::text AS business_date
    FROM technician_events e JOIN technicians t ON t.id = e.technician_id
    WHERE e.business_date BETWEEN ${from} AND ${to} AND e.kind IN ('sign_in', 'back', 'sign_out', 'rest', 'leave', 'suspend')
      AND t.store_id = ${currentStoreId()} ${technicianId === null ? db`` : db`AND e.technician_id = ${technicianId}`}
    ORDER BY e.created_at, e.id`;
  return rows.map((r) => ({ technicianId: r.technicianId, kind: r.kind, at: new Date(r.createdAt).getTime(), date: r.businessDate }));
}

/**
 * 钟房提醒设置（第 3 批，按店，键 clockroom_alerts）：与 clockroom-alerts.ts 的 loadClockroomAlerts 同一个读法，
 * 这里直接读设置表，不引那个模块（它引钟房模块，钟房模块引这里）
 */
export async function boardAlerts(db: Db): Promise<ClockroomAlerts> {
  return normalizeClockroomAlerts((await settingRow<unknown>(db, 'clockroom_alerts'))?.value);
}

/**
 * 某天任一时刻谁在打白板（整班下班的记录用，docs/TECH_1216.md 第 3.5 节「进日报」）：到那一刻一轮没上、在牌上满几小时（JF6）。
 * 按钟房日志与钟单当场算，不另存；返回判断函数，一天的几次整班下班共用一次查询
 */
export async function whiteboardJudge(db: Db, day: string) {
  const hours = (await boardAlerts(db)).whiteboardHours;
  const events = await boardEvents(db, day, day, null);
  const started = await db<{ technicianId: number; startedAt: Date }[]>`
    SELECT s.technician_id, s.started_at FROM technician_sessions s JOIN visits v ON v.id = s.visit_id
    WHERE s.business_date = ${day} AND v.store_id = ${currentStoreId()} AND s.started_at IS NOT NULL AND ${counted(db)}`;
  return (technicianId: number, at: number) => {
    if (started.some((s) => s.technicianId === technicianId && new Date(s.startedAt).getTime() <= at)) return false;
    const mine = events.filter((e) => e.technicianId === technicianId && e.at <= at);
    return (boardTimesOf(mine, at).get(technicianId)?.onBoardMinutes ?? 0) >= hours * 60;
  };
}

/** 房态先开房候排、还没派技师的客人（登记单开着、客人在店），候得久的在前 */
async function awaitingOrders(db: Db): Promise<AwaitingOrder[]> {
  const rows = await db<{ registrationId: number; tagCode: string; itemId: number; itemName: string; quantity: number | null; spaceCode: string; spaceName: string; openedAt: Date }[]>`
    SELECT r.id AS registration_id, h.code AS tag_code, r.pending_item_id AS item_id, i.name AS item_name, r.pending_quantity AS quantity,
           coalesce(sp.bed_no, sp.code) AS space_code, sp.display_name AS space_name, r.opened_at
    FROM room_registrations r JOIN visits v ON v.id = r.visit_id JOIN hand_tags h ON h.id = v.tag_id
    JOIN service_items i ON i.id = r.pending_item_id JOIN spaces sp ON sp.id = r.space_id
    WHERE r.status = 'open' AND r.session_id IS NULL AND r.pending_item_id IS NOT NULL AND v.status = 'open' AND r.store_id = ${currentStoreId()}
    ORDER BY r.opened_at, r.id`;
  return rows.map((r) => ({
    registrationId: Number(r.registrationId),
    tagCode: r.tagCode,
    itemId: r.itemId,
    itemName: r.itemName,
    quantity: r.quantity ?? 1,
    room: spaceLabel(r.spaceCode, r.spaceName),
    since: new Date(r.openedAt).toISOString(),
  }));
}

/**
 * 看板的技师补上轮次、上牌时刻、在牌上的分钟数；另给候排的客人与各工种缺技师。
 * 缺技师按待派钟 + 候排算（JF2），项目归哪个工种看会做的人（shortageByKind）
 */
export async function boardExtras(
  db: Db,
  a: { today: string; at: Date; technicians: BoardTechnician[]; pending: Pick<PendingLine, 'itemId' | 'postedAt'>[]; tierByGrade: boolean; kinds: readonly string[]; callLateMinutes: number },
): Promise<{ technicians: BoardTechnician[]; awaiting: AwaitingOrder[]; shortage: KindShortage[]; alerts: ClockroomAlerts; arriveMinutes: number; arriveFromLatest: boolean }> {
  const rounds = await todayRounds(db, a.today);
  const times = boardTimesOf(await boardEvents(db, a.today, a.today, null), a.at.getTime());
  const awaiting = await awaitingOrders(db);
  const orders = [...a.pending.map((p) => ({ itemId: p.itemId, since: new Date(p.postedAt).toISOString() })), ...awaiting.map((w) => ({ itemId: w.itemId, since: w.since }))];
  const items = orders.length ? await loadPricedItems(db, [...new Set(orders.map((o) => o.itemId))]) : new Map();
  const technicians = a.technicians.map((t) => {
    const time = times.get(t.id);
    return { ...t, rounds: rounds.get(t.id) ?? [], signedInAt: time?.signedInAt ? new Date(time.signedInAt).toISOString() : null, onBoardMinutes: time?.onBoardMinutes ?? 0 };
  });
  const alerts = await boardAlerts(db);
  // 没开手机端的叫号到房时限：照服务端起钟超时（clockroom-mobile-timeout.ts，JF5）——开了「开房派单占屏接钟」的用起钟时限，没开的照叫号超时
  const mobile = await loadTechMobileSettings(db);
  // 起算点也跟着这个开关：开了的照起钟超时（派钟、重叫、前一钟下钟里最晚的），没开的照叫号超时统计（派钟）
  const arriveFromLatest = mobile.enabled && mobile.dispatchAcceptEnabled;
  const arriveMinutes = arriveFromLatest ? alerts.startMinutes : a.callLateMinutes;
  return { technicians, awaiting, shortage: shortageByKind(technicians, orders, items, a.tierByGrade, a.kinds), alerts, arriveMinutes, arriveFromLatest };
}

/**
 * 技师查询（F8）：今天的班（班次、几点上牌、早到迟到、每一钟）、近 7 天出勤（每天几轮、排休、请假、迟到）、资料（入职、星级、打码电话）。
 * 只读排班表、钟房日志、钟单、休假单（JF20）；打码电话只给能看名册电话的（phone）
 */
export async function technicianLookup(db: Db, deps: Deps, id: number, opts: { phone: boolean }): Promise<TechLookup> {
  const t = (await loadTechnicians(db, [id])).get(id);
  if (!t) throw notFound('技师不存在');
  const at = new Date();
  const today = await businessDate(db, deps, at);
  const from = shiftDate(today, -6);
  const tz = deps.config.timezone;
  const sessions = await db<
    {
      sessionNo: string;
      callType: CallType;
      itemName: string;
      clocks: number;
      minutes: number;
      status: TechLookupClock['status'];
      createdAt: Date;
      startedAt: Date | null;
      endedAt: Date | null;
      spaceCode: string | null;
      spaceName: string | null;
      businessDate: string;
      counted: boolean;
    }[]
  >`
    SELECT s.session_no, s.call_type, i.name AS item_name, s.clocks, s.minutes, s.status, s.created_at, s.started_at, s.ended_at,
           coalesce(sp.bed_no, sp.code) AS space_code, sp.display_name AS space_name, s.business_date::text AS business_date,
           (${counted(db)}) AS counted
    FROM technician_sessions s JOIN visits v ON v.id = s.visit_id JOIN service_items i ON i.id = s.item_id LEFT JOIN spaces sp ON sp.id = s.space_id
    WHERE s.technician_id = ${id} AND s.business_date BETWEEN ${from} AND ${today} AND v.store_id = ${currentStoreId()}
    ORDER BY coalesce(s.started_at, s.created_at), s.id`;
  const schedule = await db<{ date: string; isRest: boolean; name: string | null; startMinute: number | null; endMinute: number | null }[]>`
    SELECT c.work_date::text AS date, c.is_rest, s.name, s.start_minute, s.end_minute
    FROM technician_schedule c LEFT JOIN technician_shifts s ON s.id = c.shift_id
    WHERE c.technician_id = ${id} AND c.work_date BETWEEN ${from} AND ${today}`;
  const events = await boardEvents(db, from, today, id);
  const [phone] = opts.phone ? await db<{ phone: string }[]>`SELECT phone FROM technicians WHERE id = ${id} AND store_id = ${currentStoreId()}` : [];
  const days: TechLookupDay[] = [];
  for (let i = 6; i >= 0; i -= 1) {
    const date = shiftDate(today, -i);
    const plan = schedule.find((x) => x.date === date);
    const first = events.find((e) => e.date === date && e.kind === 'sign_in');
    const onLeave = (await approvedLeavesOn(db, date)).some((l) => l.technicianId === id) || events.some((e) => e.date === date && e.kind === 'leave');
    const late = first && plan?.startMinute != null && !plan.isRest ? lateMinutesOf(minuteOfDay(new Date(first.at), tz), plan.startMinute) : null;
    days.push({
      date,
      rounds: sessions.filter((s) => s.businessDate === date && s.counted).length,
      rest: !!plan?.isRest,
      leave: onLeave,
      signedInAt: first ? new Date(first.at).toISOString() : null,
      lateMinutes: late,
    });
  }
  const plan = schedule.find((x) => x.date === today);
  const todayRow = days[days.length - 1]!;
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  return {
    technicianId: id,
    businessDate: today,
    shift: plan && !plan.isRest && plan.name !== null ? { name: plan.name, startMinute: plan.startMinute!, endMinute: plan.endMinute! } : null,
    restToday: !!plan?.isRest,
    signedInAt: todayRow.signedInAt,
    lateMinutes: todayRow.lateMinutes,
    clocks: sessions
      .filter((s) => s.businessDate === today)
      .map((s) => ({
        sessionNo: s.sessionNo,
        callType: s.callType,
        itemName: s.itemName,
        clocks: s.clocks,
        minutes: s.minutes,
        room: s.spaceCode ? spaceLabel(s.spaceCode, s.spaceName ?? '') : null,
        status: s.status,
        createdAt: new Date(s.createdAt).toISOString(),
        startedAt: iso(s.startedAt),
        endedAt: iso(s.endedAt),
      })),
    days,
    profile: { hiredOn: t.hiredOn, star: t.star, phoneMasked: phone?.phone ? maskPhone(phone.phone) : null },
  };
}
