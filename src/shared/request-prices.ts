// 下单人看不看得到价格（店主 2026-12-13「物料价格暂时不让下单人（即部门提需人）和库管能看到」）。
// 库管与登记收货那一半是库存的单价保密（shared/inventory.ts 的 seesPrices，一直生效）；这里管采购商城与采购需求单：
//   · 规则开着（hidden，没设过也算开着）时，只有下面这些人看得到商城报价、需求单上的参考单价与金额；
//     别人（默认是只能提需求的部门同事、只核库的库管）在这两处拿到的单价、金额一律为空，页面上写「价格由采购确认」。
//   · 「暂时」：店主在「ERP 设置 → 采购规则」里关掉这条规则，所有人就照原来的样子看得到价。
// 服务端与页面用同一条规则；页面不自己猜权限，按服务端回的 seesPrices 显示。

import { PRICE_VIEW_PERMISSIONS } from './inventory';
import type { Permission } from './permissions';

/** settings 表里的键；值是 RequesterPriceRule */
export const REQUESTER_PRICES_KEY = 'requester_prices';

export interface RequesterPriceRule {
  /** 开着 = 下单人看不到价 */
  hidden: boolean;
}

/** 没设过的时候：看不到（店主 2026-12-13 要的就是先藏起来） */
export const DEFAULT_REQUESTER_PRICE_RULE: RequesterPriceRule = { hidden: true };

/**
 * 不管规则开没开都看得到价的权限：看单价的三项（查看成本、采购单维护、查看应付），加上审核需求单、维护采购规则、审批。
 * 店主一直看得到。
 */
export const REQUEST_PRICE_VIEW_PERMISSIONS: readonly Permission[] = [...PRICE_VIEW_PERMISSIONS, 'request.review', 'purchase.rules', 'approval.act'];

/** 这个人在采购商城、采购需求单上看不看得到价 */
export function seesRequestPrices(rule: RequesterPriceRule, isOwner: boolean, has: (p: Permission) => boolean): boolean {
  return !rule.hidden || isOwner || REQUEST_PRICE_VIEW_PERMISSIONS.some(has);
}

/** 看不到价的人在该出价格的地方看到的一句话 */
export const PRICE_HIDDEN_TEXT = '价格由采购确认';
