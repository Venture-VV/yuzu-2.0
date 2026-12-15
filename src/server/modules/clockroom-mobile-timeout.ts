// 康美部开房派单 → 汤崎 OA 技师手机端接钟与超时处理（2026-12-15《技师需求开发》需求 3，迁移 686–687）：
//   1. 派单触发（armMobileDispatchTx）：带房间且待上钟的派单，若技师已关联员工账号且技师手机端开启，
//      记 mobile_dispatch_status = 'pending'、mobile_accept_deadline = at + 5 分钟，并写同步流水与通知；
//   2. 5 分钟未接自动倒牌（sweepMobileDispatchTimeouts 分支 A）：到期仍为 waiting + pending 时，
//      置 expired 并记录 mobile_expired_at，在岗技师排到队尾（queue_key = now），写钟房日志（to_end）与通知；
//   3. 接单 10 分钟未在对应终端起钟（sweepMobileDispatchTimeouts 分支 B）：到期仍为 waiting + accepted 且未告警时，
//      记 mobile_start_overdue_at，写钟房日志（call）与钟房站内提醒，驱动前端钟房标红该技师 + 右上角弹窗提醒。
// 锁顺序（docs/LOCKING.md 第 12 节）：每张独立事务，固定先 lockQueue → technician_sessions FOR UPDATE，与钟房常规动作同向、不成环。

import { spaceLabel } from '@shared/spaces';
import { CALL_TYPE_LABELS, type CallType } from '@shared/technicians';
import { MOBILE_DISPATCH_ACCEPT_MINUTES, MOBILE_DISPATCH_START_MINUTES } from '@shared/tech-mobile';
import type { Sql, Tx } from '../db';
import type { Deps } from '../lib/context';
import { currentStoreId, forEachStore } from '../lib/store-context';
import { eachIsolated } from '../lib/throttle';
import { businessDate, setTxTimeouts } from './frontdesk';
import { lockQueue, logEvent, offStatus, statusMap, writeStatus } from './clockroom';
import { notify } from './oa';
import { loadTechMobileSettings, storeRecipientsFor } from './tech-mobile';

/** 派单后挂上手机端 5 分钟待接钟倒计时（在 attachSessions 同一事务里调用，不额外加锁） */
export async function armMobileDispatchTx(
  tx: Tx,
  args: {
    sessionId: number;
    sessionNo: string;
    technicianId: number;
    itemName: string;
    clocks: number;
    callType: CallType;
    tagCode: string;
    roomLabel: string;
    staffId: number;
    at: Date;
  },
): Promise<boolean> {
  const settings = await loadTechMobileSettings(tx);
  if (!settings.enabled || !settings.dispatchAcceptEnabled) return false;
  const [tech] = await tx<{ id: number; storeId: number; staffId: number | null; techNo: string; name: string }[]>`
    SELECT id, store_id, staff_id, tech_no, name FROM technicians WHERE id = ${args.technicianId} AND active`;
  if (!tech || tech.staffId === null) return false;
  const deadline = new Date(args.at.getTime() + MOBILE_DISPATCH_ACCEPT_MINUTES * 60_000);
  await tx`
    UPDATE technician_sessions
    SET mobile_dispatch_status = 'pending',
        mobile_accept_deadline = ${deadline}
    WHERE id = ${args.sessionId}`;
  const summary = `派单待接钟：${args.roomLabel} · ${args.itemName} × ${args.clocks}（${CALL_TYPE_LABELS[args.callType]} · 手牌 ${args.tagCode}），请 ${MOBILE_DISPATCH_ACCEPT_MINUTES} 分钟内在手机端接钟`;
  await tx`
    INSERT INTO tech_mobile_events (store_id, technician_id, kind, source_side, target_side, ref_no, summary, actor_id)
    VALUES (${tech.storeId}, ${tech.id}, 'dispatch', 'clockroom', 'mobile', ${args.sessionNo.slice(0, 40)}, ${summary.slice(0, 300)}, ${args.staffId})`;
  if (settings.notifyOnDispatch) {
    await notify(tx, [Number(tech.staffId)], {
      kind: 'system',
      title: `新派单待接钟：${args.roomLabel} · ${args.itemName}`,
      body: `手牌 ${args.tagCode} · ${args.itemName} × ${args.clocks}（${CALL_TYPE_LABELS[args.callType]}），请 ${MOBILE_DISPATCH_ACCEPT_MINUTES} 分钟内在汤崎 OA 手机端接钟，超时将自动倒牌。`,
      link: '/pages/tech-mobile/index',
      ref: { type: 'tech_dispatch_pending', id: args.sessionId },
    });
  }
  return true;
}

type AcceptDueRow = { id: number; createdBy: number };
type StartDueRow = { id: number; createdBy: number };

async function expireUnacceptedSession(deps: Pick<Deps, 'sql' | 'config'>, d: AcceptDueRow, now: Date): Promise<boolean> {
  return deps.sql.begin(async (tx) => {
    await setTxTimeouts(tx);
    await lockQueue(tx);
    const [s] = await tx<
      {
        id: number;
        storeId: number;
        sessionNo: string;
        technicianId: number;
        status: string;
        mobileDispatchStatus: string | null;
        mobileAcceptDeadline: Date | string | null;
        visitOpen: boolean;
        staffId: number | null;
        techNo: string;
        techName: string;
        itemName: string;
        tagCode: string;
        spaceCode: string | null;
        spaceName: string | null;
      }[]
    >`
      SELECT s.id, s.store_id, s.session_no, s.technician_id, s.status, s.mobile_dispatch_status, s.mobile_accept_deadline,
             (v.status = 'open') AS visit_open, t.staff_id, t.tech_no, t.name AS tech_name,
             i.name AS item_name, h.code AS tag_code, coalesce(sp.bed_no, sp.code) AS space_code, sp.display_name AS space_name
      FROM technician_sessions s
      JOIN visits v ON v.id = s.visit_id
      JOIN hand_tags h ON h.id = v.tag_id
      JOIN technicians t ON t.id = s.technician_id
      JOIN service_items i ON i.id = s.item_id
      LEFT JOIN spaces sp ON sp.id = s.space_id
      WHERE s.id = ${d.id} AND s.store_id = ${currentStoreId()} FOR UPDATE OF s`;
    if (!s || !s.visitOpen || s.status !== 'waiting' || s.mobileDispatchStatus !== 'pending' || !s.mobileAcceptDeadline) return false;
    if (new Date(s.mobileAcceptDeadline).getTime() > now.getTime()) return false;

    await tx`
      UPDATE technician_sessions
      SET mobile_dispatch_status = 'expired',
          mobile_expired_at = ${now}
      WHERE id = ${s.id}`;
    const today = await businessDate(tx, deps as Deps, now);
    const staffId = Number(d.createdBy);
    const statuses = await statusMap(tx, today);
    const st = statuses.get(Number(s.technicianId)) ?? offStatus;
    if (st.state === 'on') {
      await writeStatus(tx, Number(s.technicianId), today, { ...st, queueKey: now }, staffId, now);
    }
    const room = s.spaceCode ? spaceLabel(s.spaceCode, s.spaceName ?? '') : '';
    const reason = `手机端派单满 ${MOBILE_DISPATCH_ACCEPT_MINUTES} 分钟未接单，系统自动倒牌${room ? `（${room} · 手牌 ${s.tagCode} · ${s.itemName}）` : `（手牌 ${s.tagCode} · ${s.itemName}）`}`;
    await logEvent(tx, {
      technicianId: Number(s.technicianId),
      sessionId: Number(s.id),
      kind: 'to_end',
      detail: { auto: 'mobile_accept_timeout', reason, ...(room ? { room } : {}), tag: s.tagCode, item: s.itemName },
      staffId,
      businessDate: today,
      at: now,
    });
    await tx`
      INSERT INTO tech_mobile_events (store_id, technician_id, kind, source_side, target_side, ref_no, summary, actor_id)
      VALUES (${Number(s.storeId)}, ${Number(s.technicianId)}, 'dispatch', 'system', 'clockroom', ${s.sessionNo.slice(0, 40)}, ${reason.slice(0, 300)}, ${staffId})`;
    if (s.staffId !== null) {
      await notify(tx, [Number(s.staffId)], {
        kind: 'system',
        title: `派单超时已自动倒牌：${s.itemName}`,
        body: `你在 ${MOBILE_DISPATCH_ACCEPT_MINUTES} 分钟内未在手机端接钟（${room ? `${room} · ` : ''}手牌 ${s.tagCode}），系统已自动将你的排位倒至队尾。`,
        link: '/pages/tech-mobile/index',
        ref: { type: 'tech_dispatch_expired', id: Number(s.id) },
      });
    }
    return true;
  });
}

async function markStartOverdueSession(deps: Pick<Deps, 'sql' | 'config'>, d: StartDueRow, now: Date): Promise<boolean> {
  return deps.sql.begin(async (tx) => {
    await setTxTimeouts(tx);
    await lockQueue(tx);
    const [s] = await tx<
      {
        id: number;
        storeId: number;
        sessionNo: string;
        technicianId: number;
        status: string;
        mobileDispatchStatus: string | null;
        mobileStartDeadline: Date | string | null;
        mobileStartOverdueAt: Date | string | null;
        visitOpen: boolean;
        staffId: number | null;
        techNo: string;
        techName: string;
        itemName: string;
        tagCode: string;
        spaceCode: string | null;
        spaceName: string | null;
      }[]
    >`
      SELECT s.id, s.store_id, s.session_no, s.technician_id, s.status, s.mobile_dispatch_status, s.mobile_start_deadline, s.mobile_start_overdue_at,
             (v.status = 'open') AS visit_open, t.staff_id, t.tech_no, t.name AS tech_name,
             i.name AS item_name, h.code AS tag_code, coalesce(sp.bed_no, sp.code) AS space_code, sp.display_name AS space_name
      FROM technician_sessions s
      JOIN visits v ON v.id = s.visit_id
      JOIN hand_tags h ON h.id = v.tag_id
      JOIN technicians t ON t.id = s.technician_id
      JOIN service_items i ON i.id = s.item_id
      LEFT JOIN spaces sp ON sp.id = s.space_id
      WHERE s.id = ${d.id} AND s.store_id = ${currentStoreId()} FOR UPDATE OF s`;
    if (!s || !s.visitOpen || s.status !== 'waiting' || s.mobileDispatchStatus !== 'accepted' || s.mobileStartOverdueAt !== null || !s.mobileStartDeadline) {
      return false;
    }
    if (new Date(s.mobileStartDeadline).getTime() > now.getTime()) return false;

    await tx`
      UPDATE technician_sessions
      SET mobile_start_overdue_at = ${now}
      WHERE id = ${s.id}`;
    const today = await businessDate(tx, deps as Deps, now);
    const staffId = Number(d.createdBy);
    const room = s.spaceCode ? spaceLabel(s.spaceCode, s.spaceName ?? '') : '';
    const reason = `手机端接单满 ${MOBILE_DISPATCH_START_MINUTES} 分钟未在对应终端起钟${room ? `（${room} · 手牌 ${s.tagCode} · ${s.itemName}）` : `（手牌 ${s.tagCode} · ${s.itemName}）`}，钟房已标红并弹窗提醒`;
    await logEvent(tx, {
      technicianId: Number(s.technicianId),
      sessionId: Number(s.id),
      kind: 'call',
      detail: { auto: 'mobile_start_overdue', reason, ...(room ? { room } : {}), tag: s.tagCode, item: s.itemName },
      staffId,
      businessDate: today,
      at: now,
    });
    await tx`
      INSERT INTO tech_mobile_events (store_id, technician_id, kind, source_side, target_side, ref_no, summary, actor_id)
      VALUES (${Number(s.storeId)}, ${Number(s.technicianId)}, 'dispatch', 'system', 'clockroom', ${s.sessionNo.slice(0, 40)}, ${reason.slice(0, 300)}, ${staffId})`;
    const recipients = await storeRecipientsFor(tx, Number(s.storeId), 'technician.dispatch');
    if (recipients.length) {
      await notify(tx, recipients, {
        kind: 'system',
        title: `技师接单超时未起钟：${s.techNo} 号 ${s.techName}`,
        body: `${s.techNo} 号 ${s.techName} 手机端接单已满 ${MOBILE_DISPATCH_START_MINUTES} 分钟仍未在对应包房终端起钟（${room ? `${room} · ` : ''}手牌 ${s.tagCode} · ${s.itemName}），请及时核查。`,
        link: '/crm/clockroom',
        ref: { type: 'tech_start_overdue', id: Number(s.id) },
      });
    }
    return true;
  });
}

/** 扫检 5 分钟未接单自动倒牌 & 接单 10 分钟未在对应终端起钟标红告警 */
export async function sweepMobileDispatchTimeouts(deps: Pick<Deps, 'sql' | 'config'>, now = new Date()): Promise<{ expired: number; startOverdue: number }> {
  let expired = 0;
  let startOverdue = 0;
  await forEachStore(deps.sql as Sql, async () => {
    const store = currentStoreId();
    const acceptDue = await deps.sql<AcceptDueRow[]>`
      SELECT s.id, s.created_by
      FROM technician_sessions s
      JOIN visits v ON v.id = s.visit_id AND v.status = 'open'
      WHERE s.store_id = ${store}
        AND s.status = 'waiting'
        AND s.mobile_dispatch_status = 'pending'
        AND s.mobile_accept_deadline IS NOT NULL
        AND s.mobile_accept_deadline <= ${now}
      ORDER BY s.id
      LIMIT 200`;
    await eachIsolated(
      acceptDue,
      async (d) => {
        if (await expireUnacceptedSession(deps, d, now)) expired += 1;
      },
      (d) => `派单接钟超时 ${d.id}`,
    );

    const startDue = await deps.sql<StartDueRow[]>`
      SELECT s.id, s.created_by
      FROM technician_sessions s
      JOIN visits v ON v.id = s.visit_id AND v.status = 'open'
      WHERE s.store_id = ${store}
        AND s.status = 'waiting'
        AND s.mobile_dispatch_status = 'accepted'
        AND s.mobile_start_overdue_at IS NULL
        AND s.mobile_start_deadline IS NOT NULL
        AND s.mobile_start_deadline <= ${now}
      ORDER BY s.id
      LIMIT 200`;
    await eachIsolated(
      startDue,
      async (d) => {
        if (await markStartOverdueSession(deps, d, now)) startOverdue += 1;
      },
      (d) => `接单未起钟告警 ${d.id}`,
    );
  });
  return { expired, startOverdue };
}
