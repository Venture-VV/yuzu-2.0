// 防并发第一期 · 结账前核对没有没处理的钱（店主 2026-12-22，docs/PENDING_DECISIONS.md BK4、BK5；规则见 pay-conflict.ts 开头）。
// 单独一个文件：这里要核销当场授权（auth/grants.ts 会连到前台的模块），扫码收款（pay-terminal.ts）又被退款引用，
// 放在一起会循环引用，先加载退款的地方启动就报错（tests/refunds.test.ts）。

import type { Actor } from '../lib/context';
import type { Tx } from '../db';
import { writeAudit } from '../lib/audit';
import { conflict } from '../lib/errors';
import { consumePayConflictGrant } from '../auth/grants';
import { detailsOf, openTxsOf, textOf, type PayTarget } from './pay-conflict';

/**
 * 结账：来访（开台）已锁。还有没了结、又没写进这次收款的就拦；带了当场授权的核销后放过、记审计。
 * 放过的钱照旧留在「扫码收款待处理」里，要另外退回客人
 */
export async function assertPaySettled(tx: Tx, t: PayTarget, a: { usedTxIds: readonly number[]; grantId?: string; actor: Actor; key: string }): Promise<void> {
  const rows = (await openTxsOf(tx, t)).filter((r) => !a.usedTxIds.includes(Number(r.id)));
  if (!rows.length) return;
  if (!a.grantId) {
    throw conflict('PAY_TX_PENDING', `没有结账：还有${rows.map(textOf).join('、')}没处理。到账的先接上用掉或退回客人，支付中的等结果或撤销；特殊情况请值班经理授权`, detailsOf(rows));
  }
  const txIds = rows.map((r) => Number(r.id));
  const g = await consumePayConflictGrant(tx, { grantId: a.grantId, actor: a.actor, txIds, visitIds: t.visitIds, tableSessionIds: t.tableSessionIds, usedRef: `checkout:${a.key}` });
  await writeAudit(tx, {
    staffId: a.actor.id,
    action: 'pay_terminal',
    targetType: 'pay_transaction',
    targetId: txIds[0]!,
    detail: {
      op: 'conflict_pass',
      txIds,
      visitIds: [...t.visitIds],
      tableSessionIds: [...t.tableSessionIds],
      checkoutKey: a.key,
      reason: g.reason,
      approverId: g.approverId,
      approverName: g.approverName,
    },
  });
}
