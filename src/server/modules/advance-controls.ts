// C19 跨 OA / ERP 的人岗互锁。员工行 FOR SHARE 与离岗、停用和调岗的写锁互斥。
// 临时借款按本人跨门店核对；持有个人咨询锁后另起语句重读，不能沿用等待前的余额。
import type { Db, Tx } from '../db';
import { conflict, unprocessable } from '../lib/errors';
import { nextDocNo } from '../lib/tx';
import { currentStoreId, DEFAULT_STORE_ID } from '../lib/store-context';
import { storeTimeZone, todayIn } from '../lib/dates';

export async function advanceEntity(tx: Tx) {
  const [s] = await tx<{ entityId: number }[]>`SELECT entity_id FROM stores WHERE id=${currentStoreId()} AND active FOR SHARE`;
  if (!s?.entityId) throw unprocessable('GF_ADVANCE_ENTITY', '当前门店未配置有效经营主体');
  return s.entityId;
}

export async function lockEmployeeForFunds(tx: Tx, id: number) {
  const [staff] = await tx<{ departmentId: number | null; displayName: string }[]>`
    SELECT s.department_id,s.display_name FROM staff s
    WHERE s.id=${id} AND s.active AND NOT s.system AND s.role NOT IN ('tablet','other_store','designer','room_terminal')
      AND NOT EXISTS (SELECT FROM staff_profiles p WHERE p.staff_id=s.id AND p.status='left')
    FOR SHARE OF s`;
  if (!staff) throw unprocessable('HANDLER_INVALID', '责任人必须是在职员工');
  // 等到员工锁后重读挂店关系，调店可能刚刚提交。没有挂店的按默认门店。
  const [ok] = await tx`SELECT 1 FROM staff s WHERE s.id=${id} AND (s.role='owner' OR
    EXISTS (SELECT 1 FROM staff_stores ss WHERE ss.staff_id=s.id AND ss.store_id=${currentStoreId()}) OR
    (${currentStoreId()}=${DEFAULT_STORE_ID}::bigint AND NOT EXISTS(SELECT 1 FROM staff_stores ss WHERE ss.staff_id=s.id)))`;
  if (!ok) throw unprocessable('GF_ADVANCE_STORE', '责任人不在当前门店，请核对挂店关系');
  return staff;
}

export const lockBorrower = (tx: Tx, id: number) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${'gf_loan:' + id},0))`;

// 首次在到期日之后记入的核销也要保留逾期标记，即使员工逾期期间从未尝试新借。
// 只读当前审批事项对应的已发生流水，审批、未发放、撤销均不形成欠款。
export const loanFacts = (db: Db, holderId?: number) => db`
  SELECT e.doc_id,
    sum(CASE WHEN kind='issue' THEN amount_cents WHEN kind IN ('repay','writeoff') THEN -amount_cents ELSE 0 END)::bigint AS balance_cents,
    bool_or(kind='issue') AS issued, bool_or(kind='release') AS released, bool_or(kind='cancel') AS cancelled,
    max(biz_date) FILTER (WHERE kind IN ('repay','writeoff')) AS last_settled
  FROM gf_advance_events e WHERE e.kind IN ('issue','repay','writeoff','release','cancel')
    ${holderId ? db`AND e.holder_id=${holderId}` : db``} GROUP BY e.doc_id`;

export async function assertLoanAvailable(tx: Tx, id: number) {
  await lockBorrower(tx, id);
  const [hit] = await tx`SELECT d.id FROM gf_docs d JOIN (${loanFacts(tx, id)}) l ON l.doc_id=d.id
    WHERE l.issued AND NOT l.released AND d.due_on < ${todayIn(storeTimeZone())}::date
      AND (l.balance_cents>0 OR l.last_settled>d.due_on) LIMIT 1`;
  if (hit) throw conflict('GF_LOAN_BLOCKED', '存在逾期借款或待财总复核的结清单，请先还款或核销，财总复核后再借');
}

// 调用方已锁住目标员工。个人债务不可转给接任者，常设金即使零余额也要交清保管责任。
export async function assertFundsHandedOver(tx: Tx, id: number, retainedStores?: number[]) {
  const [held] = await tx`SELECT 1 FROM petty_accounts p WHERE custodian_id=${id}
     ${retainedStores ? tx`AND NOT EXISTS (SELECT FROM gf_advance_events x WHERE x.department_id=p.department_id AND x.kind IN ('open','fund','handover') AND x.store_id IN ${tx(retainedStores)})` : tx``} LIMIT 1`;
  if (held) throw conflict('GF_HANDOVER_REQUIRED', '仍是部门备用金保管人，请先在业财法办理余额交接');
  const [loan] = await tx`SELECT 1 FROM (${loanFacts(tx, id)}) l WHERE l.balance_cents>0
    ${retainedStores ? tx`AND EXISTS (SELECT FROM gf_advance_events x WHERE x.doc_id=l.doc_id AND x.kind='issue' AND x.store_id NOT IN ${tx(retainedStores)})` : tx``} LIMIT 1`;
  if (loan) throw conflict('GF_LOAN_OPEN', '个人借款尚未结清，请先还款或核销');
  // 旧 ERP 可以先打款，再指定常设保管人。责任尚未落到部门保管人时，不能留下无人承接的在手余额。
  const [unassigned] = await tx`SELECT 1 FROM petty_advances a
    LEFT JOIN petty_accounts p ON p.department_id=a.department_id
    WHERE a.status='active' AND a.handler_id=${id} AND p.custodian_id IS NULL
      ${retainedStores ? tx`AND NOT EXISTS(SELECT FROM gf_advance_events x WHERE x.advance_id=a.id AND x.kind='fund' AND x.store_id IN ${tx(retainedStores)})` : tx``}
      AND a.amount_cents
        - coalesce((SELECT sum(c.amount_cents) FROM expense_claims c WHERE c.advance_id=a.id AND c.status='confirmed'),0)
        - coalesce((SELECT sum(e.amount_cents) FROM gf_advance_events e WHERE e.advance_id=a.id AND e.kind='offset'),0)
        + coalesce((SELECT sum(CASE WHEN s.kind='return' THEN -s.amount_cents ELSE s.amount_cents END) FROM petty_settlements s WHERE s.advance_id=a.id AND s.status='active'),0)>0 LIMIT 1`;
  if (unassigned) throw conflict('GF_HANDOVER_REQUIRED', '尚有未指定部门保管人的在手备用金，请先退回或办理保管人复核');
}

export const lockPettyDepartment = (tx: Tx, id: number) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${'petty_use:' + id},0))`;

// 已有门店证据的打款只允许原操作人在原门店重放。旧打款仍按原有幂等记录处理。
export async function verifyFundingReplay(db: Db, advanceId: number, actorId: number) {
  const [other] = await db`SELECT 1 FROM gf_advance_events WHERE kind='fund' AND advance_id=${advanceId}
    AND (actor_id<>${actorId} OR store_id<>${currentStoreId()})`;
  if (other) throw conflict('IDEMPOTENCY_CONFLICT', '此打款编号已由其他经办人或门店使用');
}

// 普通 ERP 打款仍按原有部门单据登记；保留主体与门店，旧单没有依据时不推定归属。
export async function fundDepartment(
  tx: Tx,
  input: { departmentId: number; handlerId: number; advanceDate: string; amountCents: number; method: string; evidence: string; note: string; clientKey: string },
  actorId: number,
) {
  const { departmentId, handlerId } = input;
  const entityId = await advanceEntity(tx);
  await lockEmployeeForFunds(tx, handlerId);
  const [dept] = await tx`SELECT id FROM departments WHERE id=${departmentId} AND active FOR SHARE`;
  if (!dept) throw unprocessable('DEPARTMENT_INVALID', '部门不存在或已停用');
  await assertLoanAvailable(tx, handlerId);
  await lockPettyDepartment(tx, departmentId);
  const [other] = await tx`SELECT 1 FROM gf_advance_events WHERE department_id=${departmentId} AND kind IN ('open','fund','handover')
    AND (entity_id<>${entityId} OR store_id<>${currentStoreId()}) LIMIT 1`;
  if (other) throw conflict('GF_ACCOUNT_SCOPE', '该部门备用金属于其他门店或主体，请核对原打款');
  const docNo = await nextDocNo(tx, 'petty_advance', 'BY', input.advanceDate);
  const [row] = await tx<{ id: number }[]>`
      INSERT INTO petty_advances (doc_no, department_id, handler_id, advance_date, amount_cents, method, evidence, note, client_key, created_by)
      VALUES (${docNo}, ${input.departmentId}, ${input.handlerId}, ${input.advanceDate}, ${input.amountCents}, ${input.method}, ${input.evidence},
              ${input.note}, ${input.clientKey}, ${actorId})
      RETURNING id`;
  await tx`INSERT INTO gf_advance_events(entity_id,department_id,advance_id,kind,holder_id,actor_id,amount_cents,evidence,biz_date)
      VALUES(${entityId},${input.departmentId},${row!.id},'fund',${input.handlerId},${actorId},${input.amountCents},${input.evidence},${input.advanceDate})`;
  return { id: row!.id, docNo };
}

// 借款核销、自购冲抵和报销共用同一票号锁，防止一张发票在两个入口同时生效。
export async function assertNotOffsetInvoice(tx: Tx, invoiceNo: string) {
  const invoice = invoiceNo.normalize('NFKC').replace(/\s+/g, '').toUpperCase();
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'gf_invoice:' + invoice},0))`;
  const [dup] = await tx`SELECT 1 FROM gf_advance_events WHERE kind IN ('writeoff','offset')
    AND upper(regexp_replace(normalize(evidence,NFKC),'[[:space:]]','','g'))=${invoice} LIMIT 1`;
  if (dup) throw conflict('GF_DUPLICATE_CLAIM', '该票号已用于借款核销或自购冲抵，不得重复报销');
  return invoice;
}
