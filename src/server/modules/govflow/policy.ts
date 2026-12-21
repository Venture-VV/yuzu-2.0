// 01、47、UX08。由试算和提交共同调用，不依赖客户端传入审批人或风险结论。
import { GF_CC_ROLES, GF_CONTROL_FLAGS, GF_MAX_NODES, nodeLabel, planFlow, type GfNode, type GfRole, type SeatContext } from '@shared/govflow';
import type { PolicyView } from '@shared/govflow-control';
import type { Db } from '../../db';
import { unprocessable } from '../../lib/errors';
import { hashRequest } from '../../lib/idempotency';
import type { DocRow } from './engine';
import { loadGfRules } from './rules';
import { withProxies } from './proxies';

export async function riskFlags(db: Db, doc: Pick<DocRow, 'docType' | 'flags' | 'payload'> & { id?: number }) {
  const flags = new Set(doc.flags);
  const p = doc.payload;
  if (doc.docType === 'supplier_admission' || p.needsAdmission === true) flags.add('new_supplier');
  if (doc.docType === 'sku_batch' && p.core === true) flags.add('core_category');
  if (doc.docType === 'sku_batch' && doc.id) {
    const rows = await db`SELECT m.active,m.core FROM gf_skus k LEFT JOIN gf_materials m ON m.id=k.material_id WHERE k.doc_id=${doc.id}`;
    if (!rows.length || rows.some((r) => !r.active)) throw unprocessable('GF_SOURCE', '请先核实 SKU 的有效物料主档');
    if (rows.some((r) => r.core)) flags.add('core_category');
  }
  if (doc.docType === 'sku_price_change' && Array.isArray(p.abnormal)) {
    if (p.abnormal.includes('core_category')) flags.add('core_category');
    if (p.abnormal.some((f) => f !== 'core_category')) flags.add('price_abnormal');
  }
  if (doc.docType === 'contract' || doc.docType === 'sku_price_change') {
    const ids = doc.docType === 'contract' ? (Array.isArray(p.lines) ? p.lines.map((l) => Number(l?.skuId)) : []) : [Number(p.skuId)];
    if (ids.length && ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
      const rows = await db`SELECT k.id,m.core FROM gf_skus k JOIN gf_materials m ON m.id=k.material_id WHERE k.id IN ${db(ids)}`;
      if (rows.length !== new Set(ids).size) throw unprocessable('GF_SOURCE', '请先核实 SKU 和物料主档');
      if (rows.some((r) => r.core)) flags.add('core_category');
    }
  }
  // 上游模块只能增加风险，普通表单无法用空数组删除已识别的风险。
  if (p.procurementMethod === 'tender' || p.tender === true) flags.add('tender');
  if (p.procurementMethod === 'single_source' || p.singleSource === true) flags.add('single_source');
  return [...flags];
}
export async function preparePlan(db: Db, doc: DocRow, template: GfNode[], initial: SeatContext, day: string) {
  let homeDepartmentId: number | null = null;
  let homeHeadId: number | null = null;
  const warnings: string[] = [];
  const flags = await riskFlags(db, doc);
  if (template.some((n) => n.kind === 'dept_head') && ['petty_purchase', 'general'].includes(doc.docType)) {
    const [r] = await db`SELECT s.department_id,h.id AS head_id FROM staff s
      LEFT JOIN departments d ON d.id=s.department_id AND d.active LEFT JOIN staff h ON h.id=d.head_id AND h.active
      WHERE s.id=${doc.createdBy} AND s.active`;
    if (!r?.headId) warnings.push('申请人所属部门没有设负责人或负责人停用，请先核实组织架构');
    else {
      homeDepartmentId = Number(r.departmentId);
      homeHeadId = Number(r.headId);
      if (homeHeadId !== initial.deptHeadId && doc.departmentId !== homeDepartmentId) template = [{ kind: 'dept_head', stage: 'review', homeHead: true }, ...template];
    }
  }
  const ctx = await withProxies(db, { ...initial, homeHeadId }, doc, day);
  const plan = planFlow(template, { ...ctx, flags });
  if (!plan.nodes.length || plan.nodes.length > GF_MAX_NODES) throw unprocessable('GF_FLOW_INVALID', '审批链为空或超出长度，不能截掉必审节点');
  if (plan.nodes.some((n) => n.homeHead)) plan.notes.push('跨部门申请，先由申请部门确认，再由费用承担部门审批');
  if (!initial.deptHeadId && template.some((n) => n.kind === 'dept_head')) warnings.push('费用承担部门还没有设负责人（或没选部门、负责人已停用）');
  return { ctx, plan, homeDepartmentId, warnings, flags };
}

export async function policyFor(db: Db, doc: DocRow, nodes: GfNode[], flags: string[], configVersion: number | null, day: string, roles?: readonly GfRole[]) {
  const rules = await loadGfRules(db);
  const ccRoles = roles ?? GF_CC_ROLES;
  const version = hashRequest({ revision: 1, docType: doc.docType, entity: doc.entityId, nodes, flags: GF_CONTROL_FLAGS.filter((f) => flags.includes(f)), rules, ccRoles, configVersion }).slice(0, 12);
  // 额度按零采申请日归属，代理和角色有效性仍在每次办理时按门店当天核验。
  const applicationDay = doc.docType === 'petty_purchase' && doc.id > 0 && typeof doc.payload.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(doc.payload.day) ? doc.payload.day : day;
  const policy: PolicyView = { version, day: applicationDay, entityId: doc.entityId, specialBackfillWorkdays: rules.specialBackfillWorkdays, description: nodes.map(nodeLabel).join(' → ') };
  const controlFlags = GF_CONTROL_FLAGS.filter((f) => flags.includes(f));
  // 摘要只留在审批快照。证据、金额、主体或制度中任何一项变化都须重新核验。
  const riskDigest = controlFlags.length
    ? hashRequest({
        policy: version,
        title: doc.title,
        note: (doc as DocRow & { note?: string }).note,
        departmentId: doc.departmentId,
        subjectStaffId: doc.subjectStaffId,
        performerId: doc.performerId,
        amount: doc.amountCents,
        flags: [...flags].sort(),
        payload: doc.payload,
      })
    : null;
  return { policy, rules, ccRoles, controlFlags, riskDigest };
}
