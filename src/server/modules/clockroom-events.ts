// 钟房日志（8.2.2 从 clockroom.ts 拆出来：那个文件快到 1500 行）：按营业日列出钟房的每一件事，每条写成一句话。

import { CALL_TYPE_LABELS, type CallType } from '@shared/technicians';
import {
  EARLY_FINISH_SOURCE_LABELS,
  EVENT_KIND_LABELS,
  EXTEND_MODE_LABELS,
  type ClockEarlyFinishAlert,
  type ClockEvent,
  type ClockEventKind,
  type EarlyFinishSource,
  type ExtendMode,
} from '@shared/clockroom';
import { ROLL_MARK_LABELS, ROLL_MODE_LABELS, ROLL_RESULT_LABELS, type RollMark, type RollMode, type RollResult } from '@shared/clockroom-roll';
import { isLobbyBusinessType } from '@shared/room-center';
import { spaceLabel } from '@shared/spaces';
import type { Db } from '../db';
import { currentStoreId } from '../lib/store-context';
import { statusMap } from './clockroom';

const CALL: Record<CallType, string> = CALL_TYPE_LABELS;

/** 整班点到那一次是什么：「整班上班（早班）」 */
const rollOf = (d: Record<string, unknown>) => `${ROLL_MODE_LABELS[d.mode as RollMode] ?? '整班点到'}${typeof d.shift === 'string' && d.shift ? `（${d.shift}）` : ''}`;

function eventText(kind: ClockEventKind, d: Record<string, unknown>): string {
  const s = (k: string) => (typeof d[k] === 'string' ? (d[k] as string) : '');
  if (d.roll && kind !== 'roll') return `${rollOf(d)}：${ROLL_RESULT_LABELS[d.result as RollResult] ?? ROLL_MARK_LABELS[d.mark as RollMark] ?? ''}`;
  switch (kind) {
    case 'dispatch':
      return `${s('tag')} ${s('item')} × ${d.clocks ?? 1}（${CALL[d.callType as CallType] ?? ''}）${s('room') ? `，房间 ${s('room')}` : ''}${d.via === 'frontdesk' ? '，前台挂账' : ''}${d.via === 'assign' ? '，前台已点、钟房补派' : ''}${d.booking ? '，按预约' : ''}${d.backfill ? '，补录纸质单' : ''}`;
    case 'transfer':
      return `${d.to ? `转给 ${s('to')}` : `从 ${s('from')} 转来`}（${s('sessionNo')}）${s('reason') ? `：${s('reason')}` : ''}`;
    case 'sign_in':
      if (d.auto === 'leave_return') return `休假到期（${s('leave')}），自动上牌、排到队尾`;
      return d.from === 'leave' ? `取消休假，上牌${s('reason') ? `：${s('reason')}` : ''}` : s('reason');
    case 'sign_out':
      if (d.auto === 'shift_off') return '整班下班时还在钟上：下钟后自动下牌';
      // 12.13 第 6 条：班次结束自动下牌（空闲的当场下；还在钟上的下钟后下）
      if (d.auto === 'shift_end') return `班次结束·自动下牌（${s('shift')}${d.end ? '' : '，下钟后'}）`;
      return d.from === 'leave' ? `取消休假${s('reason') ? `：${s('reason')}` : ''}` : s('reason');
    case 'resume':
      return `复牌${s('suspendedReason') ? `（停牌原因：${s('suspendedReason')}）` : ''}${s('reason') ? `：${s('reason')}` : ''}`;
    case 'room':
      return d.to ? `${d.from ? `房间 ${s('from')} → ` : '选房间 '}${s('to')}` : `清掉房间 ${s('from')}`;
    case 'queue':
      if (d.undo) return `撤销调位：${s('undone')}${Array.isArray(d.restored) && d.restored.length > 1 ? `（${d.restored.length} 位回到原来的位置）` : '，回到原来的位置'}`;
      return d.before ? `调到 ${s('before')} 号前面${s('reason') ? `：${s('reason')}` : ''}` : s('reason');
    case 'roll':
      if (d.auto === 'shift_end') {
        if (d.kept !== undefined) return `班次结束·下钟时已进了${s('kept') || '下一个班次'}：留在牌上，请人工下牌`;
        return `班次结束·还在钟上（${s('shift')}）：下钟后自动下牌，不再接新的钟`;
      }
      return `${rollOf(d)}：${ROLL_MARK_LABELS[d.mark as RollMark] ?? ''}${d.result && d.result !== d.mark ? ` · ${ROLL_RESULT_LABELS[d.result as RollResult] ?? ''}` : ''}`;
    case 'to_end':
      if (d.auto === 'mobile_accept_timeout') return s('reason') || '手机端派单满 5 分钟未接单，系统自动倒牌';
      return s('reason');
    case 'call':
      if (d.auto === 'mobile_start_overdue') return s('reason') || `接单满 10 分钟未在对应终端起钟${s('room') ? `（${s('room')}）` : ''}`;
      if (d.auto === 'mobile_accepted') return s('reason') || `技师手机端已确认接钟${s('room') ? `（${s('room')}）` : ''}`;
      return `再叫一次${s('room') ? `，去 ${s('room')}` : ''}${typeof d.position === 'number' ? `（排第 ${d.position} 位）` : ''}${s('reason') ? `：${s('reason')}` : ''}`;
    case 'skip':
      return `轮到时跳过，派给 ${s('to')}${s('reason') ? `：${s('reason')}` : ''}`;
    case 'extend': {
      const modeText = typeof d.extendMode === 'string' && d.extendMode in EXTEND_MODE_LABELS ? EXTEND_MODE_LABELS[d.extendMode as ExtendMode] : '加钟';
      const minText = typeof d.minutes === 'number' ? ` · ${d.minutes} 分钟` : '';
      return `${modeText} × ${d.clocks ?? 1}${minText}（${CALL[d.callType as CallType] ?? ''}）`;
    }
    case 'change':
      return d.to ? `换工种：${s('item')}，转给 ${s('to')}${s('reason') ? `（${s('reason')}）` : ''}` : `换项目：${s('from')} → ${s('item')}${s('reason') ? `（${s('reason')}）` : ''}`;
    case 'start': {
      const via = typeof d.via === 'string' && d.via in EARLY_FINISH_SOURCE_LABELS ? EARLY_FINISH_SOURCE_LABELS[d.via as EarlyFinishSource] : d.terminal ? '包房终端' : '';
      if (s('tagCheck')) return `核对手牌 ${s('tagCheck')} 起钟${d.byCardSwipe ? '（刷手牌）' : ''}${via ? ` · ${via}` : ''}`;
      return via ? `上钟 · ${via}` : s('reason');
    }
    case 'finish': {
      const via = typeof d.via === 'string' && d.via in EARLY_FINISH_SOURCE_LABELS ? EARLY_FINISH_SOURCE_LABELS[d.via as EarlyFinishSource] : '';
      const base = `${d.auto ? `自动下钟（${s('auto')}），` : ''}实际 ${d.minutes ?? '?'} 分钟（计划 ${d.planned ?? '?'} 分钟）`;
      if (d.earlyFinish) {
        const rem = typeof d.earlyRemainingMinutes === 'number' ? `距结束剩约 ${d.earlyRemainingMinutes} 分钟` : '提前超过 5 分钟';
        return `提前下钟（${rem}，原因：${s('earlyReason') || '未填'}${via ? `，来源：${via}` : ''}）· ${base}`;
      }
      return via ? `${base} · ${via}` : base;
    }
    default:
      return s('reason');
  }
}

/**
 * 能撤销的调排位（技师 12.02）：今天的调位、排到队尾（记了 moves 的），没撤销过，而且之后这几位的排位都没再动过
 * （排位值还是调完那一刻的：没派钟、没再调、没下牌）。撤销时服务端照样再核对一遍
 */
async function undoableIds(db: Db, today: string, rows: { id: number; kind: ClockEventKind; detail: Record<string, unknown> }[]): Promise<Set<number>> {
  const undone = new Set(rows.filter((r) => r.kind === 'queue' && r.detail?.undo).map((r) => Number(r.detail.undo)));
  const candidates = rows.filter((r) => (r.kind === 'queue' || r.kind === 'to_end') && Array.isArray(r.detail?.moves) && !undone.has(r.id));
  if (!candidates.length) return new Set();
  const statuses = await statusMap(db, today);
  const out = new Set<number>();
  for (const r of candidates) {
    const moves = r.detail.moves as { id: number; to: string }[];
    if (moves.every((m) => statuses.get(m.id)?.state === 'on' && statuses.get(m.id)?.queueKey?.getTime() === Date.parse(m.to))) out.add(r.id);
  }
  return out;
}

export async function clockEvents(db: Db, date: string, today?: string): Promise<ClockEvent[]> {
  const rows = await db<
    {
      id: number;
      createdAt: string;
      kind: ClockEventKind;
      technicianId: number | null;
      techNo: string | null;
      techName: string | null;
      sessionNo: string | null;
      staffName: string;
      detail: Record<string, unknown>;
    }[]
  >`
    SELECT e.id, e.created_at, e.kind, e.technician_id, t.tech_no, t.name AS tech_name, s.session_no, st.display_name AS staff_name, e.detail
    FROM technician_events e LEFT JOIN technicians t ON t.id = e.technician_id LEFT JOIN technician_sessions s ON s.id = e.session_id
    JOIN staff st ON st.id = e.staff_id
    WHERE e.business_date = ${date} AND coalesce(t.store_id, 1) = ${currentStoreId()} ORDER BY e.id DESC LIMIT 500`;
  const undoable = date === today ? await undoableIds(db, date, rows) : new Set<number>();
  return rows.map((r) => ({
    id: r.id,
    at: new Date(r.createdAt).toISOString(),
    kind: r.kind,
    technicianId: r.technicianId === null ? null : Number(r.technicianId),
    techNo: r.techNo,
    techName: r.techName,
    sessionNo: r.sessionNo,
    staffName: r.staffName,
    text: eventText(r.kind, r.detail ?? {}) || EVENT_KIND_LABELS[r.kind],
    ...(undoable.has(r.id) ? { undoable: true } : {}),
  }));
}

/** 读取当前营业日内由对客屏或技师手机端触发的「提前下钟（距结束 > 5 分钟）」提醒，供钟房页右上角实时弹窗 */
export async function loadEarlyFinishAlerts(db: Db, today: string): Promise<ClockEarlyFinishAlert[]> {
  const rows = await db<
    {
      eventId: number;
      sessionId: number;
      sessionNo: string;
      technicianId: number;
      techNo: string;
      techName: string;
      itemName: string;
      tagCode: string;
      spaceCode: string | null;
      spaceDisplayName: string | null;
      spaceBusinessType: string | null;
      detail: Record<string, unknown>;
      createdAt: string;
    }[]
  >`
    SELECT e.id::int AS event_id, s.id::int AS session_id, s.session_no,
           t.id::int AS technician_id, t.tech_no, t.name AS tech_name,
           i.name AS item_name, h.code AS tag_code,
           coalesce(sp.bed_no, sp.code) AS space_code, sp.display_name AS space_display_name, sp.business_type AS space_business_type,
           e.detail, e.created_at
    FROM technician_events e
    JOIN technicians t ON t.id = e.technician_id
    JOIN technician_sessions s ON s.id = e.session_id
    JOIN service_items i ON i.id = s.item_id
    JOIN visits v ON v.id = s.visit_id
    JOIN hand_tags h ON h.id = v.tag_id
    LEFT JOIN spaces sp ON sp.id = s.space_id
    WHERE e.business_date = ${today}
      AND e.kind = 'finish'
      AND e.detail->>'earlyFinish' = 'true'
      AND t.store_id = ${currentStoreId()}
    ORDER BY e.id DESC
    LIMIT 30`;
  return rows.map((r) => {
    const d = r.detail ?? {};
    const rawVia = typeof d.via === 'string' && d.via in EARLY_FINISH_SOURCE_LABELS ? (d.via as EarlyFinishSource) : 'clockroom';
    return {
      eventId: r.eventId,
      sessionId: r.sessionId,
      sessionNo: r.sessionNo,
      technicianId: r.technicianId,
      techNo: r.techNo,
      techName: r.techName,
      itemName: r.itemName,
      tagCode: r.tagCode,
      roomLabel: r.spaceCode ? (isLobbyBusinessType(r.spaceBusinessType ?? '') ? r.spaceCode : spaceLabel(r.spaceCode, r.spaceDisplayName ?? '')) : null,
      remainingMinutes: typeof d.earlyRemainingMinutes === 'number' ? d.earlyRemainingMinutes : 0,
      actualMinutes: typeof d.minutes === 'number' ? d.minutes : 0,
      plannedMinutes: typeof d.planned === 'number' ? d.planned : 0,
      reason: typeof d.earlyReason === 'string' ? d.earlyReason : '',
      source: rawVia,
      finishedAt: new Date(r.createdAt).toISOString(),
    };
  });
}
