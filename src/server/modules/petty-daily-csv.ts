import type { PettyBalance, PettyDaily } from '@shared/expenses';
import { formatAmount } from '@shared/money';
import { toCsv } from '../lib/csv';
const yuan = (cents: number) => (cents < 0 ? '-' : '') + formatAmount(Math.abs(cents)).replace(/,/g, '');
const STATE_LABELS: Record<PettyBalance['state'], string> = { settled: '已平', open: '未退回', overdue: '超期未退', owed: '待补付' };

export function dailyCsv(d: PettyDaily) {
  return toCsv([
    [`备用金每日平账 ${d.from} 至 ${d.to}（应退回 = 打款 − 已确认支出；实际退回 = 退回 − 补付；未退回 = 应退回 − 实际退回）`],
    ['付款日', '部门', '打款单', '经办人', '打款（元）', '支出（元）', '待确认（元）', '应退回（元）', '实际退回（元）', '未退回（元）', '状态', '天数'],
    ...d.rows.flatMap((r) => [
      ...r.advances.map((a) => [
        r.date,
        r.department.name,
        a.docNo,
        a.handler.name,
        yuan(a.advanceCents),
        yuan(a.spentCents),
        yuan(a.pendingCents),
        yuan(a.dueCents),
        yuan(a.settledCents),
        yuan(a.outstandingCents),
        STATE_LABELS[a.state],
        a.ageDays,
      ]),
      [
        r.date,
        r.department.name,
        '当日合计',
        '',
        yuan(r.advanceCents),
        yuan(r.spentCents),
        yuan(r.pendingCents),
        yuan(r.dueCents),
        yuan(r.settledCents),
        yuan(r.outstandingCents),
        STATE_LABELS[r.state],
        '',
      ],
    ]),
    [],
    ['合计', '', '', '', yuan(d.totals.advanceCents), yuan(d.totals.spentCents), yuan(d.totals.pendingCents), yuan(d.totals.dueCents), yuan(d.totals.settledCents), yuan(d.totals.outstandingCents)],
  ]);
}
