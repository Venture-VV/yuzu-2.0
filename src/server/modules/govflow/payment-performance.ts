// 13：节点只认已签 ERP 合同的生效版本。OA 申请和登记实付都沿用合同锁，出纳付款不能改选节点。
import { PAYMENT_STAGES, PAYMENT_STAGE_LABELS, type PaymentStage } from '@shared/contracts';
import type { Db, Tx } from '../../db';
import { conflict, forbidden, notFound, unprocessable } from '../../lib/errors';
import { contractReceivedPoIds, poThreeWay, threeWayProblems, contractPlan } from '../payments/index';
import { currentEntity, signedContract } from './contract-tasks';
import { docScope, gfToday, loadDoc, rolesOf, type DocRow } from './engine';

type Match = { contractId: number; contractNo: string; title: string; entityId: number; supplierId: number; totalCents: number; signedOn: string; version: number; bankOk: boolean };
async function matches(db: Db, doc: DocRow, contractId?: number, lock = false) {
  // 只允许匹配同一主体、部门和供应商。无 ERP 供应商编号的服务合同由财务逐份核对已签相对方及 OA 在库供应商。
  const entity = await currentEntity(db);
  if (!doc.entityId || doc.entityId !== entity || !doc.departmentId || !doc.payload.supplierId || !Number(doc.payload.taxInclusiveCents))
    throw conflict('GF_CONTRACT_SCOPE', '合同须明确本店主体、责任部门、入库供应商和含税金额');
  const kind = String(doc.payload.confirmedType);
  const categories = kind === 'engineering' ? ['service', 'other'] : kind === 'cooperation' ? ['other'] : [kind];
  const rows = await db<Match[]>`
    SELECT c.id AS contract_id,c.contract_no,c.title,c.entity_id,g.id AS supplier_id,c.total_cents,c.signed_on,c.current_version AS version,
      (c.supplier_id IS NULL OR s.bank_account='' OR (s.bank_verified_at IS NOT NULL AND s.bank_account=g.bank_account AND
       s.bank_payee=g.account_name AND s.bank_name=g.bank_name)) AS bank_ok
    FROM contracts c JOIN contract_revisions v ON v.id=c.current_revision_id AND v.contract_id=c.id
    JOIN gf_suppliers g ON g.id=${Number(doc.payload.supplierId)} LEFT JOIN suppliers s ON s.id=c.supplier_id
    WHERE c.entity_id=${entity} AND (c.department_id IS NULL OR c.department_id=${doc.departmentId}) AND c.category IN ${db(categories)}
      AND c.status IN ('signed','archived') AND c.signed_on<=${gfToday()}::date AND c.signed_at IS NOT NULL
      AND c.current_version>0 AND g.status='active' AND g.bank_account<>'' AND g.account_name<>'' AND g.pending_change_doc_id IS NULL
      AND (g.credit_code=s.credit_code OR (c.supplier_id IS NULL AND c.counterparty=g.name))
      AND g.name=${String(doc.payload.counterparty)}
      AND ${
        contractId
          ? db`c.id=${contractId}`
          : db`c.total_cents=${Number(doc.payload.taxInclusiveCents)}
       AND NOT EXISTS(SELECT 1 FROM gf_payment_contracts l WHERE l.contract_id=c.id)`
      }
    ORDER BY c.id ${lock ? db`FOR NO KEY UPDATE OF c` : db``}`;
  return rows;
}

export async function linkContract(tx: Tx, actorId: number, id: number, contractId: number) {
  const doc = await loadDoc(tx, id, true);
  if (doc.createdBy === actorId || doc.performerId === actorId || !(await rolesOf(tx, actorId, undefined, docScope(doc))).includes('finance_reviewer'))
    throw forbidden('请由独立财务审核人核对两份合同');
  await signedContract(tx, doc);
  const [c] = await matches(tx, doc, contractId, true);
  if (!c || c.totalCents !== Number(doc.payload.taxInclusiveCents) || !c.bankOk) throw conflict('GF_CONTRACT_MATCH', 'ERP 合同签署、主体、部门、相对方、账户或含税总额不符');
  const inserted = await tx`INSERT INTO gf_payment_contracts (doc_id,contract_id,supplier_id,entity_id,linked_by)
    VALUES (${id},${contractId},${c.supplierId},${c.entityId},${actorId}) ON CONFLICT DO NOTHING`;
  if (!inserted.count) throw conflict('GF_CONTRACT_LINKED', '合同已关联，请刷新核对原记录');
}

type Evidence = { contractId: number; version: number; stage: PaymentStage; acceptanceId: number | null };
async function performance(db: Db, doc: DocRow, exclude = 0, lock = false) {
  await signedContract(db, doc);
  const [l] = await db<{ contractId: number; supplierId: number; entityId: number }[]>`SELECT contract_id,supplier_id,entity_id FROM gf_payment_contracts WHERE doc_id=${doc.id}`;
  if (!l || l.supplierId !== Number(doc.payload.supplierId) || l.entityId !== doc.entityId) throw conflict('GF_CONTRACT_LINK', '请由财务在付款页核对并关联已签 ERP 合同');
  const [c] = await matches(db, doc, l.contractId, lock);
  if (!c || !c.bankOk) throw conflict('GF_CONTRACT_MATCH', '实际签署、主体、部门或收款账户不符，请先复核');
  const day = gfToday();
  const plan = await contractPlan(db, c.contractId, day, exclude);
  if (!plan.canRequest || plan.totalCents !== c.totalCents || !plan.currentVersion) throw conflict('GF_CONTRACT_HOLD', plan.whyNot ?? '生效合同金额或版本不符');
  const ceiling = Math.min(plan.totalCents, Number(doc.payload.taxInclusiveCents));
  const paid = plan.paidCents + plan.legacyPaidCents;
  const available = Math.max(0, ceiling - paid - plan.requestedCents);
  const passed = plan.latestAcceptance;
  const accepted =
    passed && passed.result === 'pass' && passed.acceptedOn >= c.signedOn && (!plan.performanceStart || passed.acceptedOn >= plan.performanceStart) && passed.acceptedOn <= day ? passed.id : null;
  const problems = plan.category === 'purchase' ? threeWayProblems(await poThreeWay(db, await contractReceivedPoIds(db, c.contractId))) : [];
  const stages = plan.stages
    .filter((x) => x.plannedCents > 0)
    .map((s) => {
      const pre = s.stage === 'prepay';
      const issue = pre
        ? ''
        : !accepted
          ? '缺少签署后且履约期已开始的合格验收记录'
          : problems.length
            ? '采购三单未核对'
            : plan.receivedCents !== null && (!plan.lastDeliveryDate || plan.lastDeliveryDate > day)
              ? '尚未有效收货'
              : '';
      const due = Math.min(s.payableCents, s.plannedCents);
      const receiptRoom = pre || plan.receivedCents === null ? available : Math.max(0, plan.receivedCents - paid - plan.requestedCents);
      const room = issue ? 0 : Math.min(s.availableCents, available, receiptRoom);
      return {
        stage: s.stage,
        label: PAYMENT_STAGE_LABELS[s.stage],
        planned: s.plannedCents,
        due,
        paid: s.paidCents,
        inFlight: s.requestedCents,
        room,
        acceptanceId: pre ? null : accepted,
        reason: issue || (!room ? s.reason : ''),
      };
    });
  return {
    contractId: c.contractId,
    contractNo: c.contractNo,
    version: c.version,
    ceiling,
    paid,
    inFlight: plan.requestedCents,
    available,
    priorUnallocated: plan.unallocatedCents + plan.legacyPaidCents,
    stages,
  };
}

export async function contractOptions(db: Db, actorId: number, id: number) {
  const doc = await loadDoc(db, id);
  const roles = await rolesOf(db, actorId, undefined, docScope(doc));
  const reviewer = roles.includes('finance_reviewer');
  if (doc.createdBy !== actorId && doc.performerId !== actorId && !reviewer && !roles.includes('cashier') && !roles.includes('finance_chief') && !roles.includes('cfo'))
    throw forbidden('仅合同经办、履约和授权财务岗可查付款节点');
  await signedContract(db, doc);
  const [link] = await db`SELECT contract_id FROM gf_payment_contracts WHERE doc_id=${id}`;
  if (link) return { plan: await performance(db, doc), candidates: [] };
  const candidates = reviewer && doc.createdBy !== actorId && doc.performerId !== actorId ? await matches(db, doc) : [];
  return { plan: null, candidates };
}

export async function paymentEvidence(tx: Tx, contract: DocRow, input: { paymentNode: string; departmentId: number; prepay: boolean; amountCents: number }, actorId: number, exclude = 0) {
  if (!exclude && actorId !== contract.createdBy && actorId !== contract.performerId && !(await rolesOf(tx, actorId, undefined, docScope(contract))).includes('finance_reviewer'))
    throw forbidden('请由合同经办人、履约执行人或授权财务发起');
  if (input.departmentId !== contract.departmentId) throw conflict('GF_CONTRACT_SCOPE', '责任部门必须与合同一致');
  const p = await performance(tx, contract, exclude, true);
  const stage = p.stages.find((x) => x.stage === input.paymentNode);
  if (!stage || !PAYMENT_STAGES.includes(stage.stage) || input.prepay !== (stage.stage === 'prepay')) throw unprocessable('GF_PAYMENT_NODE', '请从已签合同选择真实付款节点，预付只能使用预付段');
  if (stage.stage !== 'prepay' && !stage.acceptanceId) throw conflict('GF_ACCEPTANCE_REQUIRED', stage.reason);
  if (input.amountCents > stage.room) throw conflict('GF_OVERPAY', '超过本节点剩余可付。' + stage.reason, { availableCents: stage.room });
  return { contractId: p.contractId, version: p.version, stage: stage.stage, acceptanceId: stage.acceptanceId } satisfies Evidence;
}

// 与供应商变更、合同变更同序。付款单锁后重读，旧单缺结构化证据不能从备注推断。
export async function lockPaymentSources(tx: Tx, id: number) {
  const doc = await loadDoc(tx, id);
  if (doc.docType !== 'payment') throw notFound('不是付款申请');
  if (doc.payload.contractDocId) await tx`SELECT id FROM gf_docs WHERE id=${Number(doc.payload.contractDocId)} FOR UPDATE`;
  if (doc.payload.supplierId) await tx`SELECT id FROM gf_suppliers WHERE id=${Number(doc.payload.supplierId)} FOR SHARE`;
}

export async function recheckPerformance(tx: Tx, doc: DocRow) {
  const p = doc.payload;
  if (!p.contractDocId || p.specialId) return;
  const evidence = p.performance as Evidence | undefined;
  if (!evidence) throw conflict('GF_PAYMENT_NODE', '历史申请缺少已核实的付款节点，须核对在途并补录对应关系');
  const contract = await loadDoc(tx, Number(p.contractDocId));
  const live = await paymentEvidence(
    tx,
    contract,
    { paymentNode: String(p.paymentNode), departmentId: doc.departmentId!, prepay: p.prepay === true, amountCents: doc.amountCents! },
    doc.createdBy,
    doc.id,
  );
  if (
    live.contractId !== evidence.contractId ||
    live.version !== evidence.version ||
    live.stage !== evidence.stage ||
    live.acceptanceId !== evidence.acceptanceId ||
    Number(p.supplierId) !== Number(contract.payload.supplierId) ||
    doc.entityId !== contract.entityId
  )
    throw conflict('GF_CONTRACT_STALE', '付款所依据的合同版本、节点或验收已变更，请先重新核对');
}
