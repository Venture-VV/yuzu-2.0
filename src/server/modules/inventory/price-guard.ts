// 单价保密（8.3.14 FR-08，docs/ERP_V11.md 第 4 节）：看不到单价的人（seesPrices 不成立），接口回的单价、金额一律为空。
// 挂在路由的 preSerialization 上，按字段名把整份回复里的单价与金额换成空（嵌套的单据行、补货建议的分组一样处理），
// 比在每个查询里各藏一遍不容易漏：单据的保存、提交、审批等十几个接口回的都是整张单据。
// 原来有个例外——自己开的、还能改的无采购单收货单照给单价（那时单价是库管自己填的）。店主 2026-12-13：登记收货不出现价格，
// 没有采购单的行由系统取物料参考价（docs/ERP_SUPPLY_1209.md 第 22 节），库管不再填单价，例外随之去掉：看不到单价的人任何单据上都看不到。

import type { FastifyReply, FastifyRequest } from 'fastify';
import { seesPrices } from '@shared/inventory';
import { can } from '@shared/permissions';
import type { Actor } from '../../lib/context';

export const canSeePrices = (actor: Actor) => seesPrices((p) => can(actor, p));

/**
 * 换成空的字段：所有金额字段（按约定以 Cents 结尾：单价、金额、合计、已收货 / 已付 / 未付货款、报价……，Codex 安全审查 a598f96：
 * 只列几个名字会漏掉采购单上的已收货金额之类，从数量就能倒推单价）；退货扣款的去向换成空；与上次成交价的比较整个去掉
 */
const isMoneyKey = (k: string) => k.endsWith('Cents') || k === 'returnCredit';
const DROP_KEYS = new Set(['compare']);

export function hidePrices(v: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => hidePrices(x));
  if (v === null || typeof v !== 'object' || v instanceof Date || Buffer.isBuffer(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (DROP_KEYS.has(k)) continue;
    out[k] = isMoneyKey(k) ? null : hidePrices(x);
  }
  return out;
}

export async function priceGuard(req: FastifyRequest, _reply: FastifyReply, payload: unknown) {
  return req.actor && !canSeePrices(req.actor) ? hidePrices(payload) : payload;
}
