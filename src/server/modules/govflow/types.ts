// 自定义模板只增加审核。内置必审、条件节点及三岗顺序由服务端保留，旧配置也要重验。
import { generalTemplate, GF_ESCALATION, type GfNode, type GfDocType } from '@shared/govflow';
import { flowConfigProblems } from '@shared/govflow-config';
import type { Db } from '../../db';
import { unprocessable } from '../../lib/errors';
import { activeFlowConfig, hooksOf, type DocRow, type FlowConfigRow } from './engine';

export async function builtinTemplate(db: Db, doc: DocRow): Promise<GfNode[]> {
  const fn = hooksOf(doc.docType).template;
  if (fn) return fn(doc, db);
  if (doc.docType !== 'general') throw new Error(`没有登记审批模板：${doc.docType}`);
  return generalTemplate({ amountCents: doc.amountCents ?? 0, contractLike: doc.payload.contractLike === true, flags: doc.flags });
}

function covers(custom: GfNode, required: GfNode, allowHigher: boolean) {
  if (custom.kind !== required.kind || custom.stage !== required.stage) return false;
  if (required.kind === 'all') return custom.kind === 'all' && required.roles.every((role) => custom.roles.includes(role));
  if (required.kind === 'role')
    return (
      custom.kind === 'role' &&
      (required.role === custom.role ||
        (allowHigher && required.stage === 'final' && GF_ESCALATION.includes(required.role) && GF_ESCALATION.indexOf(custom.role) > GF_ESCALATION.indexOf(required.role)))
    );
  return true;
}
function protectedNodes(doc: DocRow, builtin: GfNode[], configured: GfNode[]) {
  const problems = flowConfigProblems(doc.docType as GfDocType, configured);
  if (problems.length) throw unprocessable('GF_FLOW_INVALID', problems.join('；'));
  if (!builtin?.length) throw unprocessable('GF_FLOW_INVALID', '请先补齐试算字段，未取得必审流程');
  // 合同金额档可以包含连续多个终审节点。只替换一次配置中的终审占位，不能逐级覆盖前一级。
  const result = [...configured];
  if (doc.docType === 'contract') {
    const terminal = result.pop()!;
    const mandatory = builtin.filter((n) => n.stage === 'final');
    result.push(...mandatory);
    const last = mandatory.at(-1);
    if (last?.kind === 'role' && terminal.kind === 'role' && GF_ESCALATION.indexOf(terminal.role) > GF_ESCALATION.indexOf(last.role)) result.push(terminal);
  }
  let cursor = 0;
  for (const required of builtin) {
    const i = result.findIndex((n, j) => j >= cursor && covers(n, required, ['general', 'petty_purchase'].includes(doc.docType)));
    if (i >= 0) {
      cursor = i + 1;
      continue;
    }
    // 不同档位及业务条件涉及的额外岗位永远保留，不能把配置的低档终审放在高档终审之后冒充有效结论。
    if (required.stage === 'final' && doc.docType === 'general') {
      if (result.at(-1)?.stage === 'final') result.pop();
      result.push(required);
      cursor = result.length;
    } else {
      result.splice(cursor++, 0, required);
    }
  }
  return result;
}
export async function resolveTemplate(db: Db, doc: DocRow): Promise<{ nodes: GfNode[]; config: FlowConfigRow | null }> {
  const locked = hooksOf(doc.docType).lockedNodes?.(doc) ?? null;
  if (locked) return { nodes: locked, config: null };
  const config = await activeFlowConfig(db, doc.docType);
  const builtin = await builtinTemplate(db, doc);
  return { nodes: config?.nodes ? protectedNodes(doc, builtin, config.nodes) : builtin, config };
}
export async function templateFor(db: Db, doc: DocRow): Promise<GfNode[]> {
  // 同一事务读模板、阈值并固化版本，防止中间发布导致链与版本不对应。
  await db`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`gf_flow_config:${doc.docType}`},0))`;
  await db`SELECT pg_advisory_xact_lock_shared(hashtextextended('gf_rules',0))`;
  return (await resolveTemplate(db, doc)).nodes;
}
