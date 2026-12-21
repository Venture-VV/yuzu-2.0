// 03、25–27、33。商城建单、按原单再提、退回改量共用。审批跨日沿用原申请自然日。
import { formatAmount } from '@shared/money';
import type { Db } from '../../db';
import type { Actor } from '../../lib/context';
import { unprocessable } from '../../lib/errors';
import { currentStoreId } from '../../lib/store-context';
import { storeTimeZone } from '../../lib/dates';
import { seesRequestPricesNow } from '../requester-prices';
import type { LineWrite } from '../requests';
import { deptDailyQuota } from './petty';
import { loadGfRules } from './rules';
import { buyerDepartment, buyerTaken, lockDepts, lockNames, lockVendors, priceMallLines, purchaseDeptId, storeEntity, supplierTaken, vendor, type Vendor } from './petty-sources';

async function checkAmounts(tx: Db, actor: Actor, day: string, entity: number, deptId: number, buyer: number | null, additions: Map<number, number>) {
  const pd = await purchaseDeptId(tx);
  await lockDepts(tx, [deptId, ...(pd ? [pd] : [])]);
  await lockNames(tx, entity);
  const vs: Vendor[] = [];
  for (const id of additions.keys()) vs.push(await vendor(tx, entity, '', id));
  await lockVendors(tx, entity, day, vs);
  const quota = await deptDailyQuota(tx, deptId, day);
  const cents = [...additions.values()].reduce((a, b) => a + b, 0);
  const rules = await loadGfRules(tx);
  // 锁内先查强制转正式的条件。双超仍保留旧客户端识别的日限错误码和隐价规则。
  let formal = false;
  for (const v of vs) {
    const prior = await supplierTaken(tx, entity, v, day);
    if (prior.amount + (additions.get(v.id!) ?? 0) > rules.pettySupplierDailyCents) formal = true;
  }
  if (pd !== null && buyer === pd && (await buyerTaken(tx, entity, pd, day)) + cents > rules.purchaseDeptDailyCents) formal = true;
  if (quota.taken + cents > quota.limit) {
    const why = (await seesRequestPricesNow(tx, actor)) ? `今日已用 ¥${formatAmount(quota.taken)}，本单 ¥${formatAmount(cents)}` : '今日已用的加上本单就超了';
    throw unprocessable(
      'DEPT_DAILY_QUOTA',
      `超过部门零星采购日额度 ¥${formatAmount(quota.limit)}（${why}）。${formal ? '同日累计也已超限，请保留清单转正式采购。' : '请改公司直付，或按业财法走紧急特批。'}`,
      { limitCents: quota.limit, takenCents: quota.taken, requestCents: cents },
    );
  }
  if (formal) throw unprocessable('GF_PETTY_FORMAL', '同一经营主体的供应商或采购部门同日累计已超限。请保留清单转正式采购。');
  if (quota.monthTaken + cents > quota.monthLimit) throw unprocessable('DEPT_MONTHLY_QUOTA', '本月部门备用金额度不足，请转正式采购或发起专项审批。');
}

export async function checkMallPetty(tx: Db, actor: Actor, dept: number | null, store: number | null, entity: number | null, day: string, lines: LineWrite[]) {
  if (!dept) throw unprocessable('DEPARTMENT_REQUIRED', '拟用部门备用金支付要先有所属部门');
  const actual = await storeEntity(tx, true, store ?? undefined);
  if (entity != null && actual !== entity) throw unprocessable('GF_PETTY_ENTITY', '请核对门店所属经营主体，不能跨主体占用零采额度。');
  const buyer = await buyerDepartment(tx, actor.id);
  const groups = await priceMallLines(tx, lines, store ?? currentStoreId(), day);
  await checkAmounts(tx, actor, day, actual, dept, buyer, groups);
  return { entityId: actual, buyer, day };
}

// 调用方已锁原单，在同一事务内改量后复算，校验失败整次修改回滚。原单未释放，所以增量传零。
export async function checkPettyResubmit(tx: Db, actor: Actor, requestId: number) {
  const [r] = await tx<
    { departmentId: number; entityId: number; buyer: number | null; day: string }[]
  >`SELECT r.department_id,coalesce(r.entity_id,s.entity_id) AS entity_id,coalesce(r.petty_buyer_dept,u.department_id) AS buyer,
 coalesce(r.petty_day,(r.created_at AT TIME ZONE ${storeTimeZone()})::date)::text AS day
 FROM purchase_requests r LEFT JOIN stores s ON s.id=r.store_id LEFT JOIN staff u ON u.id=r.requester_id WHERE r.id=${requestId} AND r.source='mall' AND r.payment_intent='dept_petty'`;
  if (!r) return;
  if (!r.departmentId || !r.entityId) throw unprocessable('GF_PETTY_ENTITY', '旧单主体或部门未核实，请转正式采购。');
  const lines = await tx<
    { supplierId: number; priced: boolean }[]
  >`SELECT supplier_id,coalesce(petty_unit_cents,ref_price_cents,0)>0 AS priced FROM purchase_request_lines WHERE request_id=${requestId}`;
  if (lines.some((l) => !l.supplierId || !l.priced)) throw unprocessable('MALL_PETTY_UNPRICED', '请先核实原单供应商和价格。');
  await checkAmounts(tx, actor, r.day, Number(r.entityId), Number(r.departmentId), r.buyer === null ? null : Number(r.buyer), new Map(lines.map((l) => [Number(l.supplierId), 0])));
}
