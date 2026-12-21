// 47。写事务在原事项锁之后检查。取行锁和读事件必须分两条语句，等待别人提交后再取新快照。
import type { Db } from '../../db';
import { conflict, notFound } from '../../lib/errors';
import type { ControlState } from '@shared/govflow-control';

export async function controlState(db: Db, docId: number) {
  const [r] = await db<{ state: ControlState; createdAt: Date; dueOn: string | null; level: number }[]>`
    SELECT state,created_at,due_on::text AS due_on,level FROM gf_control_events WHERE doc_id=${docId} ORDER BY id DESC LIMIT 1`;
  return r;
}
// 已在途的付款、报销等也须遵守来源单后续发生的暂停。读页面时不锁定，不泄露来源单的意见。
export async function blockingHold(db: Db, docId: number, lock = false) {
  const visited = new Set<number>();
  let id = docId;
  while (id) {
    if (visited.has(id)) throw conflict('GF_SOURCE', '事项关联异常，请核实来源');
    visited.add(id);
    const [row] = await db<{ relatedDocId: number | null }[]>`SELECT related_doc_id FROM gf_docs WHERE id=${id} ${lock ? db`FOR SHARE` : db``}`;
    if (!row) throw notFound('没有这个事项');
    const latest = await controlState(db, id);
    if (latest && latest.state !== 'cleared') return { ...latest, source: id !== docId };
    id = Number(row.relatedDocId);
  }
  return null;
}

export async function assertNotPaused(db: Db, docId: number) {
  const hold = await blockingHold(db, docId, true);
  if (hold) throw conflict('GF_PAUSED', hold.source ? '关联来源事项已暂停，不能继续办理' : hold.state === 'terminated' ? '内控事项已终止，不能继续办理' : '事项已暂停，请从原单查看内控异议与恢复条件');
}
