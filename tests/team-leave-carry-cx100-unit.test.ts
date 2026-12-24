// 团员结账挂账、团购券（店主 2026-12-18 CX100，docs/CASHIER_REVAMP.md 第 15.8 节）页面与服务端共用的几个算法。秒级，不连数据库：
//   · 最后一起结账自动带的几笔：团员挂的账先带、整笔带，抵不下的不带；收款前的大字、小票同一个数；应收又够抵了补上；
//   · 协议单位还能挂多少扣掉团员结账占着的；
//   · 团购券：离场时抵过的照那时的数、先抵；账单上只写抵自己付的多少，抵不到的写先撤掉。
import { expect } from 'vitest';
import type { TeamLeavePlan, TeamSplit } from '../src/shared/group-reception';
import { arCreditLeft } from '../src/shared/ar';
import { applyGroupBuys, withBenefit, type GroupBuyHold } from '../src/shared/group-buy';
import type { TagDeposit } from '../src/shared/tag-deposit';
import type { PayRow } from '../src/client/features/frontdesk/payments';
import { presetSync } from '../src/client/features/frontline/cashierDeskDue';
import { couponNote, couponsShown } from '../src/client/features/frontline/cashierDeskGroupBuy';
import { rowLabel, type StagedCoupon } from '../src/client/features/frontline/cashierDeskModel';
import { accountAsk } from '../src/client/features/frontline/cashierDeskOnAccount';
import { heldOffsetOf, seedPresetsFor } from '../src/client/features/frontline/cashierDeskPay';
import { depositOffsetsOf } from '../src/client/features/frontline/cashierDeskPreSettle';
import { heldNote } from '../src/client/features/frontline/cashierDeskPrepay';
import { cashReturnsOf, originReturnsOf } from '../src/client/features/frontline/cashierDeskStay';
import { leaveDueNote, leavePaidText } from '../src/client/features/frontline/cashierDeskTeamLeave';
import { test } from './steps';

const dep = (depositNo: string, method: TagDeposit['method'], amount: number, extra: Partial<TagDeposit> = {}) =>
  ({ depositNo, method, amount, status: 'held', kind: 'current_bill_prepay', payerNote: '团员离场自付', ref: '', ...extra }) as TagDeposit;
const owed = (no: string, amount: number, accountId = 7) => dep(no, 'on_account', amount, { carried: true, accountId, accountName: '东方旅行社', ref: '张会计' });
const none = { reduce: null, perkCoupon: null, coupons: [], autoDiscount: null, countCard: null };
const seed = (deposits: TagDeposit[], due: number, extra: object = {}) => seedPresetsFor({ deposits }, due, { ...none, ...extra });

test('最后一起结账带出团员挂的账', async ({ step }) => {
  const list = [dep('Y1', 'cash', 8800), owed('Y2', 8800), dep('Y3', 'wallet', 5000), owed('Y4', 9000, 9)];
  await step('挂的账排在现金抵扣前面，一笔一行整笔带，写单位、签单人；储值扣的不带', () => {
    const rows = seed(list, 100_000);
    expect(rows.map(([m, a, p]) => [m, a, p.deposit])).toEqual([
      ['on_account', 8800, 'Y2'],
      ['on_account', 9000, 'Y4'],
      ['cash', 8800, 'Y1'],
    ]);
    expect(rows[0]![2]).toMatchObject({ accountId: 7, signer: '张会计', depositKind: 'current_bill_prepay', ref: '东方旅行社 · 签单人 张会计 · 预付 Y2 抵扣' });
    expect(rowLabel({ method: 'on_account', hkd: false, deposit: 'Y2', depositKind: 'current_bill_prepay' })).toBe('预付抵扣（挂账）');
  });
  await step('应收抵不下的整笔不带，不抵一部分；剩下的给别的抵', () => {
    expect(seed(list, 9500).map(([m, a, p]) => [m, a, p.deposit])).toEqual([
      ['on_account', 8800, 'Y2'],
      ['cash', 700, 'Y1'],
    ]);
    expect(seed([owed('Y2', 8800)], 8799)).toEqual([]);
    // 整单免掉：一笔都不带
    expect(seed([owed('Y2', 8800)], 8800, { waive: { reason: '投诉' } }).map(([m, a]) => [m, a])).toEqual([['discount', 8800]]);
  });
  await step('收款前的大字、小票：抵多少、当面退多少、放掉多少', () => {
    expect(heldOffsetOf(list, 100_000)).toMatchObject({ depositOffset: 26600, depositSurplus: 0, dropped: 0 });
    // 应收 ¥95：挂的账抵 ¥88，¥90 那笔抵不下放掉；现金 ¥88 抵 ¥7、退 ¥81
    expect(heldOffsetOf(list, 9500)).toMatchObject({ depositOffset: 17600, depositSurplus: 8100, dropped: 9000 });
    expect(heldOffsetOf([owed('Y2', 8800)], 5000)).toMatchObject({ depositOffset: 0, depositSurplus: 0, dropped: 8800, offsetDeposits: [] });
    expect(heldOffsetOf(undefined, null)).toMatchObject({ depositOffset: 0, depositSurplus: 0, dropped: 0 });
  });
  await step('挂的账没收过钱：抵不下也不问退给谁、不要退款参考号；带上的记进抵掉的那几笔', () => {
    const offsets = new Map<string, number>();
    expect(cashReturnsOf([owed('Y2', 8800)], offsets)).toEqual([]);
    expect(originReturnsOf([owed('Y2', 8800)], offsets)).toEqual([]);
    expect([...depositOffsetsOf([{ method: 'on_account', deposit: 'Y2', payTx: null, hkd: false } as PayRow], [8800])]).toEqual([['Y2', 8800]]);
  });
  await step('收款中应收变了：抵不下就去掉，又够抵了补上（服务端不许漏带）；现金抵扣照旧不自动加', () => {
    const want = seed([owed('Y2', 8800)], 10_000);
    const row = { id: 3, amount: '88.00', deposit: 'Y2' };
    expect(presetSync([row], want, [], new Set(['Y2']))).toMatchObject({ drop: [3], depositGone: false });
    expect(presetSync([], [], want, new Set(['Y2']))).toMatchObject({ drop: [], add: want });
    expect(presetSync([], [], seed([dep('Y1', 'cash', 8800)], 10_000), new Set(['Y1']))).toBeNull();
  });
  await step('账单上押着的那一行写结账时怎么办', () => {
    expect(heldNote(owed('Y2', 8800))).toBe('挂到 东方旅行社，团队一起结账时转成应收');
    expect(heldNote(dep('Y3', 'wallet', 1))).toBe('结账时退回会员储值');
    expect(heldNote(dep('Y1', 'cash', 1))).toBe('结账时自动抵');
  });
});

test('协议单位还能挂多少', async ({ step }) => {
  const unit = { id: 1, code: 'A001', name: '东方旅行社', creditLimitCents: 10_000, outstandingCents: 1000 };
  await step('扣掉团员结账占着的；升级前的服务端没带就不扣；不限额是 null', () => {
    expect(arCreditLeft({ ...unit, heldCents: 8800 })).toBe(200);
    expect(arCreditLeft({ ...unit, heldCents: 9900 })).toBe(0);
    expect(arCreditLeft(unit)).toBe(9000);
    expect(arCreditLeft({ ...unit, creditLimitCents: null, heldCents: 1 })).toBeNull();
    expect(accountAsk([{ ...unit, heldCents: 8800 }], 100, false).options![0]!.sub).toBe('还能挂 ¥2.00');
  });
});

const hold = (id: number, faceCents: number, extra: Partial<GroupBuyHold> = {}): GroupBuyHold => ({
  id,
  visitId: 1,
  tagCode: 'B02',
  platform: 'meituan',
  code: `CODE00${id}`,
  dealName: '',
  faceCents,
  coverTicket: false,
  lineIds: null,
  verificationId: null,
  createdByName: '',
  createdAt: '',
  ...extra,
});

test('离场时抵过的团购券', async ({ step }) => {
  await step('最多抵离场时那么多（抵项目的、通用的都是），面值再大也不多抵；没抵过的照面值', () => {
    const o = { lineNet: new Map([[11, 20_000]]), ticketNet: new Map<number, number>(), due: 50_000 };
    const r = applyGroupBuys([hold(1, 20_000, { lineIds: [11], leaveCents: 8800 }), hold(2, 20_000, { leaveCents: 3000 }), hold(3, 20_000, { leaveCents: null })], o);
    expect(r.items.map((x) => x.amount)).toEqual([8800, 3000, 20_000]);
    expect(r.total).toBe(31_800);
  });
  await step('先登记的大面值通用券不把离场时抵过的挤成用不上；收银台按选好的优惠重算是同一个结果', () => {
    const holds = [hold(1, 90_000), hold(2, 20_000, { leaveCents: 8800 })];
    const o = { lineNet: new Map<number, number>(), ticketNet: new Map<number, number>(), due: 30_000 };
    const r = applyGroupBuys(holds, o);
    expect(r.items.map((x) => [x.id, x.amount, x.problem])).toEqual([
      [1, 21_200, null],
      [2, 8800, null],
    ]);
    expect(withBenefit(r.items, o.due, 1000)).toEqual(applyGroupBuys(holds, { ...o, benefit: 1000 }));
  });
  await step('账单上：团员结账时写抵自己付的多少，抵不到的写先撤掉；离场以后写什么时候用、不给撤', () => {
    const c = { holdId: 1, amount: 13_800, faceCents: 20_000, coverText: '通用代金券', problem: null } as StagedCoupon;
    const plan = {
      splits: [
        {
          groupBuys: [
            { holdId: 1, code: 'CODE001', amount: 8800 },
            { holdId: 2, code: 'CODE002', amount: 0 },
          ],
        } as TeamSplit,
      ],
    };
    const [a, b, other] = couponsShown([c, { ...c, holdId: 2 }, { ...c, holdId: 3 }], plan);
    expect(a).toMatchObject({ amount: 8800, coverText: '通用代金券，只抵自己付的', problem: null });
    expect(couponNote(a!)).toBe('面值 ¥200.00，多的不找零');
    expect(couponNote({ ...a!, faceCents: 8800 })).toBe('这次收的已经减掉');
    expect(couponNote(b!)).toContain('先撤掉它再结');
    expect(other).toEqual({ ...c, holdId: 3 });
    expect(couponsShown([c], null)).toEqual([c]);
    expect(couponNote({ ...c, amount: 8800, fixed: true })).toContain('团队一起结账时');
    expect(couponNote({ ...c, amount: 20_000 })).toBe('收款时自动带上');
  });
  await step('结账区那一行写团购券抵多少；收好了写挂账多少', () => {
    const s = { prepaid: 0, masterTagCode: 'B01' } as TeamSplit;
    const p = { splits: [s], pays: [3840], needPrepay: 3840, roundOff: 40, collect: 3800, selfAmount: 8840, groupBuyAmount: 5000, masterAmount: 10_000, blockers: [] } as TeamLeavePlan;
    expect(leaveDueNote(p)).toBe('本人应付 ¥88.40，团购券抵 ¥50.00，抹零 ¥0.40 · 转给主手牌 B01 ¥100.00');
    expect(leavePaidText({ paid: 0, change: 0 })).toBe('不用收钱');
    expect(leavePaidText({ paid: 8800, onAccount: 0, change: 1200 })).toBe('已收款 · 找零 ¥12.00');
    expect(leavePaidText({ paid: 8800, onAccount: 8800, change: 0 })).toBe('已挂账 · 团队一起结账时转成应收');
    expect(leavePaidText({ paid: 8800, onAccount: 5000, change: 0 })).toBe('已收款（其中挂账 ¥50.00）');
  });
});
