// 下单人看不看得到价格（店主 2026-12-13，规则见 shared/request-prices.ts）：采购商城与采购需求单这两处的服务端。
//   · 规则存在 settings 的 requester_prices（{ hidden }，没存过按「看不到」）；读 GET /api/inventory/requester-prices（能看库存的人，
//     「ERP 设置 → 采购规则」的卡片用），改 PUT（要「维护采购规则」，与别的规则保存同一把咨询锁，审计记成 settings_updated）。
//   · 藏价：/api/erp/shop、/api/erp/requests、/api/erp/mall 这三个前缀下的回复（含出错时的回复），对看不到价的人把所有金额字段
//     （按约定以 Cents 结尾：单价、含税价、运费、小计、合计、预估金额、成交方案的报价……）换成空。挂在整个应用的 preSerialization 上按路由前缀认，
//     以后这三个前缀下新加的接口不用再各自挂一遍。CSV 导出、提示文字里的金额不是字段，各自按 seesRequestPricesNow 去掉。
//   · 例外：定制申请里部门自己填的预算（customSpec.budgetCents）是下单人自己的数，不是物料价格，照给——改单重提要原样带回来。
// 排序、推荐、起订量、主管确认门槛、部门日额度这些用价格的判断都在服务端算完才到这里，藏价不影响它们。

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { MALL_PREFIX } from '@shared/mall';
import { can } from '@shared/permissions';
import { DEFAULT_REQUESTER_PRICE_RULE, REQUESTER_PRICES_KEY, seesRequestPrices, type RequesterPriceRule } from '@shared/request-prices';
import type { Db } from '../db';
import { guard } from '../auth/guard';
import { ctxOf, type Actor, type Deps } from '../lib/context';
import { saveRuleSetting } from '../lib/rule-settings';
import { settingRow } from '../lib/store-settings';
import { parse } from '../lib/validate';

/** 现在的规则（没设过、存坏了的按默认：看不到） */
export async function loadRequesterPrices(db: Db): Promise<RequesterPriceRule> {
  const row = await settingRow<{ hidden?: unknown }>(db, REQUESTER_PRICES_KEY);
  const hidden: unknown = row?.value?.hidden;
  return { hidden: typeof hidden === 'boolean' ? hidden : DEFAULT_REQUESTER_PRICE_RULE.hidden };
}

const seesWith = (rule: RequesterPriceRule, actor: Actor) => seesRequestPrices(rule, actor.role === 'owner', (p) => can(actor, p));

/** 这个人现在在采购商城、采购需求单上看不看得到价（一直看得到的人不用查规则） */
export async function seesRequestPricesNow(db: Db, actor: Actor): Promise<boolean> {
  return seesWith({ hidden: true }, actor) || seesWith(await loadRequesterPrices(db), actor);
}

/** 下单人自己填的数，不算物料价格，照给 */
const KEEP_KEYS = new Set(['budgetCents']);

/** 把一份回复里的金额字段换成空（嵌套的行、报价、分组一样处理；日期与二进制原样） */
export function hideRequestPrices(v: unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => hideRequestPrices(x));
  if (v === null || typeof v !== 'object' || v instanceof Date || Buffer.isBuffer(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) out[k] = k.endsWith('Cents') && !KEEP_KEYS.has(k) ? null : hideRequestPrices(x);
  return out;
}

/** 藏价管的接口前缀：采购商城、采购需求单、商城对接 */
const GUARDED_PREFIXES = ['/api/erp/shop', '/api/erp/requests', MALL_PREFIX];
const isGuarded = (route: string | undefined) => !!route && GUARDED_PREFIXES.some((p) => route === p || route.startsWith(`${p}/`));

const RuleInput = z.object({ hidden: z.boolean('请选择下单人看不看得到价格') });

export function registerRequesterPriceRoutes(app: FastifyInstance, { sql }: Deps) {
  // 按登记的路由地址认前缀（不是请求里的地址，编码、大小写绕不过去）；没认出人的（登录校验）不动
  app.addHook('preSerialization', async (req: FastifyRequest, _reply: FastifyReply, payload: unknown) => {
    if (!isGuarded(req.routeOptions.url) || !req.actor) return payload;
    return (await seesRequestPricesNow(sql, req.actor)) ? payload : hideRequestPrices(payload);
  });

  // 挂在库存模块的前缀下，与采购规则、准入抄送一样：「采购规则」页签开着就读得到
  app.get('/api/inventory/requester-prices', { preHandler: guard('inventory.read') }, async () => loadRequesterPrices(sql));
  app.put('/api/inventory/requester-prices', { preHandler: guard('purchase.rules') }, async (req) => {
    const input = parse(RuleInput, req.body);
    return saveRuleSetting(sql, REQUESTER_PRICES_KEY, loadRequesterPrices, () => ({ hidden: input.hidden }), ctxOf(req));
  });
}
