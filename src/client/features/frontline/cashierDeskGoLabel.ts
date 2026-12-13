/**
 * 收银改版第一批（店主 2026-12-13 采纳的方案「大按钮写清收多少、谁走」，docs/CASHIER_REVAMP.md 第 14 节）：
 * 结账区的大按钮不再只写「结账」，写这次收多少、谁走；办不了是灰的，原因写在按钮上面、旁边给「去办」按钮。
 * 只管算字，状态都在 CashierDeskPage 里。
 */
import { formatYuan } from '@shared/money';
import type { TeamLeavePlan } from '@shared/group-reception';
import type { Mate } from './cashierDeskModel';

export interface GoLabel {
  /** 大按钮上的字（F12 另画） */
  text: string;
  /** 灰掉不能点（F12 照旧会提示原因） */
  off: boolean;
  /** 大字的金额要不要显示：一张都没勾时不显示，免得以为要收这个数 */
  amount: boolean;
}

/** 牌号几张：一张写牌号，两张写「A、B」，再多写「N 张」 */
export function codesText(codes: readonly string[]): string {
  if (codes.length <= 2) return codes.join('、');
  return `${codes.length} 张`;
}

/** 谁走：团里的都在这次里写「全团」，一张写「B8205 走」，几张写「B8205、B8206 一起走」 */
function whoText(mates: readonly Mate[], payIds: readonly number[], stayCodes: readonly string[]): string {
  const leaving = mates.filter((m) => payIds.includes(m.visitId));
  const team = mates.filter((m) => !m.merged);
  const wholeTeam = team.some((m) => m.master) && team.every((m) => payIds.includes(m.visitId));
  const go = leaving.length === 0 ? '' : wholeTeam ? '全团结账' : `${codesText(leaving.map((m) => m.tagCode))} ${leaving.length > 1 ? '一起走' : '走'}`;
  const stay = stayCodes.length > 0 ? `${codesText(stayCodes)} 买单不离场` : '';
  return [go, stay].filter(Boolean).join('、');
}

/** 收多少：正的写「收」，押着的预付比应收多写「退」，正好抵完写「不用再收」 */
function moneyText(amount: number, who: string): string {
  if (amount > 0) return `收 ${formatYuan(amount)} · ${who}`;
  if (amount < 0) return `退 ${formatYuan(-amount)} · ${who}`;
  return `${who} · 不用再收`;
}

export function goLabelOf(o: {
  /** 有打开的手牌、还没结 */
  open: boolean;
  /** 不能结账的原因（deskBlockOf）；没有是 null */
  block: string | null;
  /** CX82：只勾了团员走团员离场时的核对（还在取是 loading）；照常结账为 null */
  leave: TeamLeavePlan | 'loading' | null;
  mates: readonly Mate[];
  payIds: readonly number[];
  /** 买单不离场的几张牌号（CX11） */
  stayCodes: readonly string[];
  /** 这次的应收（连买单不离场的）；还在算是 null */
  due: number | null;
  /** 结账时抵的押金、预付（现金类）合计 */
  offset: number;
  /** CX79：勾了主手牌、团里还没勾的在店团员的牌号（原因写在按钮上，上面是「去办」按钮） */
  unticked?: readonly string[];
}): GoLabel {
  if (!o.open) return { text: '结账', off: true, amount: false };
  const stayOnly = o.payIds.length === 0 && o.stayCodes.length > 0;
  if (o.payIds.length === 0 && !stayOnly) return { text: '先在左边勾上要走的人', off: true, amount: false };
  if (o.leave === 'loading') return { text: '先走 · 算着…', off: false, amount: true };
  if (o.block && !stayOnly) return { text: o.unticked?.length && !o.leave ? `还不能结 · ${codesText(o.unticked)} 还在店没勾` : '还不能结账 · 原因在上面', off: true, amount: true };
  if (o.leave) {
    const who = `${codesText(o.leave.splits.map((s) => s.tagCode))} 先走`;
    return { text: o.leave.needPrepay > 0 ? `收 ${formatYuan(o.leave.needPrepay)} · ${who}` : `${who} · 不用收钱`, off: false, amount: true };
  }
  const who = whoText(o.mates, o.payIds, o.stayCodes);
  if (o.due === null) return { text: `结账 · ${who}`, off: false, amount: true };
  return { text: moneyText(o.due - (stayOnly ? 0 : o.offset), who), off: false, amount: true };
}

/**
 * 一张牌一个数（收银改版第一批）：左栏、中栏区块头、小票每张的抬头都写这个——结账核对的应收减掉单项打折与团队套餐抵掉的
 * （amount 照原价算、套餐 1 份成交价已算进去，抵掉的在 lineDiscount 里）。原来左栏、小票写 amount，套餐内的门票、项目按原价又算了一遍
 */
export function cardDueOf(x: { amount: number; lineDiscount?: number }): number {
  return x.amount - (x.lineDiscount ?? 0);
}
