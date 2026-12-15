// 技师提成绩效（店主 2026-12-13 第一份技师需求第 3 条，docs/TECH_1213.md 第 4 节）：技师管理「提成绩效」页签的数据与导出。
// 权限「技师提成绩效」（technician.performance，TO5：默认店主、店总，岗位保健部负责人〔高级管理员〕与总经办）。
// 口径与「技师业绩」「提成明细」相同：settledTechnicianLines + withCommission（结账时刻的规则版本，反结账的冲回，扩钟待确认按建议金额）。
// 只读：一次快照里读完；导出记审计。

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { formatAmount } from '@shared/money';
import { groupByKind, PERFORMANCE_NO_KIND, PERFORMANCE_OTHER_BOARD, sumPerformance, type PerformanceTotals, type TechPerformance, type TechPerformanceRow } from '@shared/technician-performance';
import { readSnapshot, type Db } from '../db';
import { guard } from '../auth/guard';
import { writeAudit } from '../lib/audit';
import type { Deps } from '../lib/context';
import { csvReply, toCsv } from '../lib/csv';
import { badRequest } from '../lib/errors';
import { currentStoreId } from '../lib/store-context';
import { parse } from '../lib/validate';
import { commissionSettings, settledTechnicianLines, withCommission } from './commission';
import { reportClock, reportPeriod } from './reports';
import { loadTechnicianKinds, loadTechnicians } from './technicians';

export async function technicianPerformance(db: Db, from: string, to: string): Promise<TechPerformance> {
  const lines = await withCommission(db, await settledTechnicianLines(db, from, to));
  const techs = await loadTechnicians(db);
  const groups = new Map((await db<{ id: number; name: string }[]>`SELECT id, name FROM technician_groups WHERE store_id = ${currentStoreId()}`).map((g) => [Number(g.id), g.name]));
  const current = (await commissionSettings(db)).current.rules.perMinute?.boards.map((b) => b.name) ?? [];
  const rows = new Map<number, TechPerformanceRow>();
  const rowOf = (id: number): TechPerformanceRow => {
    const had = rows.get(id);
    if (had) return had;
    const t = techs.get(id)!;
    const row: TechPerformanceRow = {
      technicianId: t.id,
      techNo: t.techNo,
      name: t.name,
      nickname: t.nickname,
      kind: t.kind,
      grade: t.grade,
      groupName: t.groupId === null ? null : (groups.get(Number(t.groupId)) ?? null),
      active: t.active,
      clocks: 0,
      designated: 0,
      rotation: 0,
      call: 0,
      extension: 0,
      amount: 0,
      commission: 0,
      pending: 0,
      byBoard: {},
    };
    rows.set(id, row);
    return row;
  };
  // 在职的都列（没钟的也列，人数、类型与名册一致）；离职的有业绩才列
  for (const t of techs.values()) if (t.active) rowOf(t.id);
  const seen = new Set<string>();
  for (const l of lines) {
    const r = rowOf(l.technicianId);
    const q = l.sign * l.quantity;
    r.clocks += q;
    r.amount += l.sign * l.amount;
    if (l.extension) r.extension += q;
    else if (l.callType === 'designated') r.designated += q;
    else if (l.callType === 'call') r.call += q;
    else r.rotation += q;
    const money = l.base + l.bonus;
    const board = l.board ?? PERFORMANCE_OTHER_BOARD;
    seen.add(board);
    r.byBoard[board] = (r.byBoard[board] ?? 0) + money;
    r.commission += money;
    if (l.call?.status === 'pending') r.pending += l.base + l.bonus;
  }
  const older = [...seen].filter((b) => b !== PERFORMANCE_OTHER_BOARD && !current.includes(b));
  const boards = [...current, ...older, ...(seen.has(PERFORMANCE_OTHER_BOARD) ? [PERFORMANCE_OTHER_BOARD] : [])];
  const order = [...techs.keys()];
  return {
    from,
    to,
    boards,
    kinds: await loadTechnicianKinds(db),
    rows: [...rows.values()].sort((a, b) => order.indexOf(a.technicianId) - order.indexOf(b.technicianId)),
  };
}

const yuan = (c: number) => `${c < 0 ? '-' : ''}${formatAmount(c).replaceAll(',', '')}`;
const kindOf = (r: TechPerformanceRow) => r.kind || PERFORMANCE_NO_KIND;

/** 导出：按岗位分段、每段小计、最后合计；ids 给了只导出勾上的那几位 */
export function performanceCsv(p: TechPerformance, ids: readonly number[] | null): { csv: string; count: number } {
  const picked = ids ? p.rows.filter((r) => ids.includes(r.technicianId)) : p.rows;
  const total = (label: string, t: PerformanceTotals) => [
    label,
    '',
    '',
    '',
    '',
    '',
    t.clocks,
    t.designated,
    t.rotation,
    t.call,
    t.extension,
    yuan(t.amount),
    yuan(t.commission),
    yuan(t.pending),
    ...p.boards.map((b) => yuan(t.byBoard[b] ?? 0)),
  ];
  const out: (string | number)[][] = [
    ['岗位', '工号', '名字', '花名', '组别', '状态', '上钟数', '点钟', '轮钟', '扩钟', '加钟', '营业额（元）', '提成合计（元）', '其中扩钟待确认（元）', ...p.boards.map((b) => `${b}提成（元）`)],
  ];
  for (const g of groupByKind(picked, p.kinds)) {
    for (const r of g.rows) {
      out.push([
        kindOf(r),
        r.techNo,
        r.name,
        r.nickname,
        r.groupName ?? '',
        r.active ? '在职' : '离职',
        r.clocks,
        r.designated,
        r.rotation,
        r.call,
        r.extension,
        yuan(r.amount),
        yuan(r.commission),
        yuan(r.pending),
        ...p.boards.map((b) => yuan(r.byBoard[b] ?? 0)),
      ]);
    }
    out.push(total(`${g.kind}小计`, sumPerformance(g.rows)));
  }
  out.push(total(`合计（${p.from} 至 ${p.to}）`, sumPerformance(picked)));
  return { csv: toCsv(out), count: picked.length };
}

const IdsQuery = z.object({
  ids: z
    .string()
    .regex(/^\d{1,12}(,\d{1,12}){0,499}$/, '勾选的技师不正确')
    .optional(),
});

export function registerTechnicianPerformanceRoutes(app: FastifyInstance, deps: Deps) {
  const { sql } = deps;
  const perf = guard('technician.performance');
  const load = async (q: unknown) => {
    const { today } = await reportClock(deps);
    const { from, to } = reportPeriod(q, today);
    return readSnapshot(sql, (tx) => technicianPerformance(tx, from, to));
  };
  app.get('/api/technician-admin/performance', { preHandler: perf }, async (req) => load(req.query));
  app.get('/api/technician-admin/performance.csv', { preHandler: perf }, async (req, reply) => {
    const { ids } = parse(IdsQuery, req.query ?? {});
    const p = await load(req.query);
    const list = ids ? [...new Set(ids.split(',').map(Number))] : null;
    if (list && !list.every((id) => p.rows.some((r) => r.technicianId === id))) throw badRequest('勾选的技师有的不在这一段时间的名单里，请刷新后再导出');
    const { csv, count } = performanceCsv(p, list);
    await writeAudit(sql, {
      staffId: req.actor.id,
      action: 'export',
      targetType: 'technician_performance',
      targetId: `${p.from}~${p.to}`,
      detail: { from: p.from, to: p.to, technicians: count, picked: !!list },
      ip: req.ip,
    });
    return csvReply(reply, `技师提成绩效_${p.from}_${p.to}.csv`, csv);
  });
}
