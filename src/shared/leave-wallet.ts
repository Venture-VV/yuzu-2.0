// 团员结账刷会员卡（CX100、CX103，docs/CASHIER_REVAMP.md 第 15.10 节）：一笔会员卡付几张手牌时，每张手牌各写一张消费单（一张消费单只能对应一笔预付），
// 所以要先算好每张从卡里扣多少本金、多少赠金。页面核对与服务端入账用同一份。

import type { DeductionResult, DeductionRule } from './deduction';
import type { Cents } from './money';
import { splitWallet, type LotSplitResult, type WalletFunds } from './wallet-lots';

/** 按先后逐张扣出来的：每张的本金、赠金，和合计（页面给收银员看的、发给服务端核对的就是合计） */
export type InOrderSplit = { ok: true; parts: { principal: Cents; bonus: Cents }[]; principal: Cents; bonus: Cents } | Extract<DeductionResult | LotSplitResult, { ok: false }>;

/**
 * 同一张卡按先后付几张：第一张扣完，剩下的余额（各批也一样）再算第二张，和服务端一张一张写消费单时算的一模一样。
 * 不能拿整笔算一次再摊到各张：按比例扣的店，每张的赠金各自向下取整，合计会比整笔算少几分。
 * 余额不够的照整笔报差多少
 */
export function splitInOrder(amounts: readonly Cents[], funds: WalletFunds, rule: DeductionRule): InOrderSplit {
  const whole = splitWallet(
    amounts.reduce((n, a) => n + a, 0),
    funds,
    rule,
  );
  if (!whole.ok) return whole;
  let left = funds;
  const parts = amounts.map((amount) => {
    const r = splitWallet(amount, left, rule);
    if (!r.ok) throw new Error('整笔够付、逐张却不够：会员余额与各批对不上');
    const taken = new Map('parts' in r ? r.parts.map((p) => [p.lotId, p]) : []);
    left = {
      principal: left.principal - r.principal,
      bonus: left.bonus - r.bonus,
      lots: left.lots?.map((l) => ({ ...l, principal: l.principal - (taken.get(l.id)?.principal ?? 0), bonus: l.bonus - (taken.get(l.id)?.bonus ?? 0) })),
    };
    return { principal: r.principal, bonus: r.bonus };
  });
  return { ok: true, parts, principal: parts.reduce((n, p) => n + p.principal, 0), bonus: parts.reduce((n, p) => n + p.bonus, 0) };
}
