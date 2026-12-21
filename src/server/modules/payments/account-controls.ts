// 21：ERP 申请、批次和登记付款共用。已有 ERP 账户的以最近一次独立复核为准，OA 主档按信用代码或合同映射匹配。
// 拿 ERP 供应商锁后再共享锁 OA 供应商。只读跨系统资料，不反锁合同、申请或批次。
import type { Db } from '../../db';
import { conflict } from '../../lib/errors';
import { contractPlan } from './plan';
import { contractReceivedPoIds, poThreeWay, threeWayProblems } from './match';
import type { PaymentStage } from '@shared/contracts';

export interface AccountReview {
  requestId: number;
  requestNo: string;
  entityId: number;
  departmentId: number | null;
  eventId: number;
  changedBy: number | null;
  createdBy: number;
  bankPayee: string;
  tail: string;
  bankName: string;
  verifiedAt: string | null;
  pending: boolean;
  consistent: boolean;
  reviewed: boolean;
  inBatch: boolean;
  amountCents: number;
  requestVersion: number;
}
export async function accountReviews(db: Db, filter: { entityId: number } | { requestId: number } | { supplierId: number } | { contractId: number }) {
  return db<AccountReview[]>`
    SELECT r.id AS request_id,r.request_no,r.entity_id,r.department_id,r.created_by,r.version AS request_version,r.amount_cents,
      e.id AS event_id,e.changed_by,
      CASE WHEN s.id IS NULL THEN g.account_name ELSE s.bank_payee END AS bank_payee,
      CASE WHEN s.id IS NULL THEN g.bank_name ELSE s.bank_name END AS bank_name,
      right(coalesce(s.bank_account,g.bank_account),4) AS tail,b.verified_at::text AS verified_at,
      g.pending_change_doc_id IS NOT NULL AS pending,
      (g.id IS NULL OR (g.status='active' AND g.bank_account<>'' AND (s.id IS NULL OR
        (g.bank_account=s.bank_account AND g.account_name=s.bank_payee AND g.bank_name=s.bank_name)))) AS consistent,
      EXISTS(SELECT 1 FROM gf_erp_account_reviews a WHERE a.request_id=r.id AND a.event_id=e.id AND a.bank_verified_at=b.verified_at) AS reviewed,
      EXISTS(SELECT 1 FROM payment_batch_items b WHERE b.payment_request_id=r.id AND b.active) AS in_batch
    FROM payment_requests r LEFT JOIN suppliers s ON s.id=r.supplier_id
    LEFT JOIN gf_payment_contracts l ON l.contract_id=r.contract_id
    LEFT JOIN gf_suppliers g ON g.id=l.supplier_id OR (l.supplier_id IS NULL AND g.credit_code=s.credit_code)
    JOIN LATERAL (SELECT id,changed_by,created_at FROM gf_erp_account_events WHERE (supplier_id=s.id OR contract_id=r.contract_id)
      AND created_at>=r.created_at ORDER BY id DESC LIMIT 1) e ON true
    CROSS JOIN LATERAL (SELECT CASE WHEN s.id IS NULL AND g.id IS NOT NULL THEN e.created_at ELSE s.bank_verified_at END AS verified_at) b
    WHERE r.status IN ('submitted','returned','approved') AND ${'entityId' in filter ? db`r.entity_id=${filter.entityId}` : 'supplierId' in filter ? db`r.supplier_id=${filter.supplierId}` : 'contractId' in filter ? db`r.contract_id=${filter.contractId}` : db`r.id=${filter.requestId}`}
    ORDER BY r.id`;
}

export async function lockAccountProfiles(db: Db, ids: number[]) {
  if (!ids.length) return;
  await db`SELECT id FROM suppliers WHERE id IN (SELECT supplier_id FROM payment_requests WHERE id IN ${db(ids)}) ORDER BY id FOR SHARE`;
  await db`SELECT id FROM gf_suppliers WHERE id IN (
      SELECT g.id FROM payment_requests r LEFT JOIN suppliers s ON s.id=r.supplier_id
      LEFT JOIN gf_payment_contracts l ON l.contract_id=r.contract_id JOIN gf_suppliers g ON g.id=l.supplier_id OR g.credit_code=s.credit_code
      WHERE r.id IN ${db(ids)}) ORDER BY id FOR SHARE`;
}

// 已关联 OA 的合同，ERP 申请、导出和实付复用同一节点上限。申请退回重提先扣掉旧占额。
export async function assertLinkedPlan(db: Db, plan: Awaited<ReturnType<typeof contractPlan>>, stage: PaymentStage, day: string, delta = 0) {
  if (!plan.oaLinked) return;
  const st = plan.stages.find((x) => x.stage === stage);
  const [c] = await db<{ signedOn: string }[]>`SELECT signed_on FROM contracts WHERE id=${plan.contractId} AND status IN ('signed','archived') AND signed_on<=${day}::date AND signed_at IS NOT NULL`;
  if (!c || !st || !plan.canRequest || !plan.oaLimitCents || !plan.currentVersion) throw conflict('GF_CONTRACT_HOLD', '关联OA的合同已变更或签署无效，请核对后办理');
  const total = plan.paidCents + plan.requestedCents + plan.legacyPaidCents + delta;
  if (total > plan.oaLimitCents || st.paidCents + st.requestedCents + delta > Math.min(st.payableCents, st.plannedCents))
    throw conflict('GF_OVERPAY', '超过当前关联合同或节点可付金额，含两端已付与在途');
  if (stage === 'prepay') return;
  const a = plan.latestAcceptance;
  if (!a || a.result !== 'pass' || a.acceptedOn < c.signedOn || (plan.performanceStart && a.acceptedOn < plan.performanceStart) || a.acceptedOn > day)
    throw conflict('GF_ACCEPTANCE_REQUIRED', '关联 OA 合同需有签署后有效的合格验收记录');
  if (
    plan.receivedCents !== null &&
    (!plan.lastDeliveryDate || plan.lastDeliveryDate > day || total > plan.receivedCents || threeWayProblems(await poThreeWay(db, await contractReceivedPoIds(db, plan.contractId))).length)
  )
    throw conflict('GF_ACCEPTANCE_REQUIRED', '请先核对采购收货净额及三单匹配');
}

export async function assertAccountCurrent(db: Db, requestId: number, executionDay?: string) {
  const [state] = await db<{ pending: boolean; unverified: boolean; mismatch: boolean; contractId: number | null; stage: PaymentStage }[]>`
    SELECT l.contract_id,r.stage,g.pending_change_doc_id IS NOT NULL AS pending,(s.bank_account<>'' AND s.bank_verified_at IS NULL) AS unverified,
      (g.id IS NOT NULL AND (g.status<>'active' OR (s.bank_account<>'' AND
        (s.bank_payee<>g.account_name OR s.bank_name<>g.bank_name OR s.bank_account<>g.bank_account)))) AS mismatch
    FROM payment_requests r LEFT JOIN suppliers s ON s.id=r.supplier_id LEFT JOIN gf_payment_contracts l ON l.contract_id=r.contract_id
    LEFT JOIN gf_suppliers g ON g.id=l.supplier_id OR (l.supplier_id IS NULL AND g.credit_code=s.credit_code)
    WHERE r.id=${requestId}`;
  if (state?.pending || state?.unverified) throw conflict('GF_ACCOUNT_PENDING', '收款账户变更在审或尚未复核，暂停付款');
  if (state?.mismatch) throw conflict('GF_ACCOUNT_CHANGED', '业财法与 ERP 收款资料不一致，暂停付款');
  const [r] = await accountReviews(db, { requestId });
  if (r && !r.reviewed) throw conflict('GF_ACCOUNT_REVIEW', '账户已变更，请财务核对网银受理状态并逐笔重新确认存量申请');
  if (executionDay && state?.contractId) await assertLinkedPlan(db, await contractPlan(db, state.contractId, executionDay), state.stage, executionDay);
}

// 不走付款申请的旧登记同样不得在变更审核期间执行。存量登记没有可替换的批次，换户后退回原单重办。
export async function assertLooseAccount(db: Db, supplierId: number, paymentId?: number) {
  await db`SELECT g.id FROM gf_suppliers g JOIN suppliers s ON s.credit_code=g.credit_code WHERE s.id=${supplierId} FOR SHARE OF g`;
  const [blocked] = await db`SELECT s.id FROM suppliers s LEFT JOIN gf_suppliers g ON g.credit_code=s.credit_code WHERE s.id=${supplierId}
    AND (g.pending_change_doc_id IS NOT NULL OR (s.bank_account<>'' AND (s.bank_verified_at IS NULL OR g.bank_account<>s.bank_account
      OR g.bank_name<>s.bank_name OR g.account_name<>s.bank_payee)))`;
  if (blocked) throw conflict('GF_ACCOUNT_PENDING', '收款账户审核中或两端资料不符，请先核对');
  if (paymentId) {
    const [stale] = await db`SELECT e.id FROM gf_erp_account_events e JOIN payments p ON p.supplier_id=e.supplier_id
      WHERE p.id=${paymentId} AND e.created_at>=p.created_at LIMIT 1`;
    if (stale) throw conflict('GF_ACCOUNT_CHANGED', '登记后发生换户，请核对银行在途并退回原单重办');
  }
}
