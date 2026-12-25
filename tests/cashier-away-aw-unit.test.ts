// 外出改版第一版（店主 2026-12-13 AW2–AW7，docs/CASHIER_REVAMP.md 第 16 节）的页面小工具：F2 锁哪几张、F2 那一问、
// 收款区的「应收」、应收变了按新的数接着收、几种方式合着收的说法、收款区灰着的几种。秒级，不连数据库。
import { describe, expect, it } from 'vitest';
import { test } from './steps';
import { awayDepositMethodsText } from '../src/shared/away-lock';
import { TAG_DEPOSIT_METHOD_LABELS } from '../src/shared/tag-deposit';
import type { Ask, Mate } from '../src/client/features/frontline/cashierDeskModel';
import { CMDS as DESK_COMMANDS, payMethodsOf } from '../src/client/features/frontline/cashierDeskModel';
import { AWAY_PAY_OFF, askAwayPlan, awayPayRows, awayPendingOf, awayPlanWithDues, awayTargetsOf, awayWalletOk, type AwayPlan } from '../src/client/features/frontline/cashierDeskAway';
import type { FrontdeskPendingOp } from '../src/client/features/frontdesk/pending';

const mate = (visitId: number, tagCode: string, extra: Partial<Mate> = {}): Mate => ({ visitId, tagCode, label: '散客', amountCents: 0, lineCount: 0, ...extra });
const v = { id: 1, tag: { code: 'A01' } };

/** 照着一串回答答 F2 那一问（每一问记下来，回答用完回 null = Esc） */
function answers(...rs: (string | null)[]) {
  const asked: Omit<Ask, 'resolve'>[] = [];
  const askFor = async (a: Omit<Ask, 'resolve'>) => {
    asked.push(a);
    return rs.length ? rs.shift()! : null;
  };
  return { askFor, asked };
}

describe('awayTargetsOf：F2 锁哪几张（AW6，照 CX78 按勾选）', () => {
  const mates = [mate(1, 'A01'), mate(2, 'A02'), mate(3, 'A03', { teamLeft: true })];
  test('按勾选范围确定锁牌对象', async ({ step }) => {
    await step('一张都没勾：就是开着的这张', () => {
      expect(awayTargetsOf(v, mates, [])).toEqual([{ visitId: 1, tagCode: 'A01' }]);
      expect(awayTargetsOf(v, [], [])).toEqual([{ visitId: 1, tagCode: 'A01' }]);
    });
    await step('勾了几张：锁勾上的几张（不管焦点在哪），已经办了团员先离场的不带', () => {
      expect(awayTargetsOf(v, mates, [2])).toEqual([{ visitId: 2, tagCode: 'A02' }]);
      expect(awayTargetsOf(v, mates, [1, 2, 3])).toEqual([
        { visitId: 1, tagCode: 'A01' },
        { visitId: 2, tagCode: 'A02' },
      ]);
      // 只勾了离场的：等于一张都没勾
      expect(awayTargetsOf(v, mates, [3])).toEqual([{ visitId: 1, tagCode: 'A01' }]);
    });
  });
});

test('askAwayPlan：F2 那一问（AW2、AW5）', async ({ step }) => {
  const items = [
    { visitId: 1, tagCode: 'A01', amount: 12_800 },
    { visitId: 2, tagCode: 'A02', amount: 0 },
  ];
  await step('直接回车（第一项）= 收预付：不限时、手牌放前台、合计是各张应收加起来', async () => {
    const { askFor, asked } = answers('pay');
    const r = await askAwayPlan(askFor, { items, walletOk: false });
    expect(r).toEqual({ how: 'pay', plan: { items, total: 12_800, minutes: null, keepAt: '前台' } });
    expect(asked[0]!.options![0]).toMatchObject({ value: 'pay', label: '收预付 ¥128.00' });
    expect(asked[0]!.prompt).toContain('2 张手牌（A01、A02）：不限时 · 手牌放前台');
    // 几张一起不能用储值；店主 2026-12-14（AW18）起没有「限时 1–4 小时」「改成不限时」
    expect(asked[0]!.options!.map((o) => o.value)).toEqual(['pay', 'none', 'keep']);
    expect(asked[0]!.options!.map((o) => o.label).join('、')).not.toContain('限时');
  });
  await step('改放哪以后再问一次，带着改好的；锁的照旧是不限时', async () => {
    const { askFor, asked } = answers('keep', '抽屉 3', 'none');
    const r = await askAwayPlan(askFor, { items, walletOk: false });
    expect(r).toMatchObject({ how: 'none', plan: { minutes: null, keepAt: '抽屉 3' } });
    expect(asked.at(-1)!.prompt).toContain('不限时 · 手牌放抽屉 3');
    expect(
      asked
        .at(-1)!
        .options!.map((o) => o.label)
        .join('、'),
    ).not.toContain('限时');
  });
  await step('此刻没有要收的：第一项就是只锁牌，没有「收预付」', async () => {
    const { askFor, asked } = answers('none');
    const r = await askAwayPlan(askFor, { items: [{ visitId: 1, tagCode: 'A01', amount: 0 }], walletOk: true });
    expect(r?.how).toBe('none');
    expect(asked[0]!.options!.map((o) => o.value)).not.toContain('pay');
    expect(asked[0]!.options!.map((o) => o.value)).not.toContain('wallet');
  });
  await step('一张、会员能用储值：最后一项是会员储值收预付（AW4）；Esc 回 null', async () => {
    const one = [{ visitId: 1, tagCode: 'A01', amount: 5_000 }];
    const a = answers('wallet');
    expect((await askAwayPlan(a.askFor, { items: one, walletOk: true }))?.how).toBe('wallet');
    expect(a.asked[0]!.options!.at(-1)!.value).toBe('wallet');
    const b = answers(null);
    expect(await askAwayPlan(b.askFor, { items: one, walletOk: true })).toBeNull();
  });
});

test('收款区：外出收预付的应收、灰着的几种', async ({ step }) => {
  const plan: AwayPlan = {
    items: [
      { visitId: 1, tagCode: 'A01', amount: 6_000 },
      { visitId: 2, tagCode: 'A02', amount: 4_000 },
    ],
    total: 10_000,
    minutes: null,
    keepAt: '前台',
  };
  await step('awayPayRows：应收只是这几张的合计，不带会员价、券、抹零、服务费', () => {
    expect(awayPayRows(plan)).toEqual({ total: 10_000, members: null, coupons: null, memberDiscount: null, countCard: null, roundOff: null, serviceFee: null, extra: 0 });
    expect(awayPayRows(null)).toEqual({});
  });
  await step('会员卡、港元、挂账灰着，写外出的原因；扫码、现金、POS 机能选', () => {
    const ms = payMethodsOf('on', true, { allowed: false, fault: null }, AWAY_PAY_OFF);
    for (const id of ['wallet', 'hkd', 'account'] as const) {
      const m = ms.list.find((x) => x.id === id)!;
      expect(ms.offOf(m), id).toBe(AWAY_PAY_OFF[id]);
      expect(ms.offOf(m), id).toContain('外出收预付收扫码、现金');
    }
    for (const id of ['scan', 'cash', 'pos1']) {
      const m = ms.list.find((x) => x.id === id);
      if (m) expect(ms.offOf(m), id).toBeNull();
    }
  });
  await step('awayPlanWithDues：服务端回的各张新应收换进来；对不上哪几张、数不对的回 null', () => {
    const next = awayPlanWithDues(plan, {
      dues: [
        { visitId: 2, tagCode: 'A02', amount: 4_000 },
        { visitId: 1, tagCode: 'A01', amount: 7_500 },
      ],
    });
    expect(next).toEqual({ ...plan, items: [{ visitId: 1, tagCode: 'A01', amount: 7_500 }, plan.items[1]], total: 11_500 });
    expect(awayPlanWithDues(plan, undefined)).toBeNull();
    expect(awayPlanWithDues(plan, { dues: [{ visitId: 1, amount: 7_500 }] })).toBeNull();
    expect(
      awayPlanWithDues(plan, {
        dues: [
          { visitId: 1, amount: 7_500 },
          { visitId: 3, amount: 0 },
        ],
      }),
    ).toBeNull();
    expect(
      awayPlanWithDues(plan, {
        dues: [
          { visitId: 1, amount: 75.5 },
          { visitId: 2, amount: 0 },
        ],
      }),
    ).toBeNull();
    expect(
      awayPlanWithDues(plan, {
        dues: [
          { visitId: 1, amount: -1 },
          { visitId: 2, amount: 0 },
        ],
      }),
    ).toBeNull();
  });
  await step('awayDepositMethodsText：几种合着收的写「微信 + 现金」，老记录没有 methods 的照第一笔', () => {
    expect(awayDepositMethodsText({ method: 'wechat', methods: ['wechat', 'cash'] }, TAG_DEPOSIT_METHOD_LABELS)).toBe(`${TAG_DEPOSIT_METHOD_LABELS.wechat} + ${TAG_DEPOSIT_METHOD_LABELS.cash}`);
    expect(awayDepositMethodsText({ method: 'cash', methods: [] }, TAG_DEPOSIT_METHOD_LABELS)).toBe(TAG_DEPOSIT_METHOD_LABELS.cash);
  });
});

describe('命令：F2 = 外出，「几人一起外出」并进 F2（用户 2026-12-13「重复的功能去掉」）', () => {
  it('外出是 F2，别的命令不占 F2；锁牌外出、几人一起外出都还能敲出来', () => {
    const away = DESK_COMMANDS.find((c) => c.id === 'away');
    expect(away).toMatchObject({ key: 'F2', name: '外出' });
    expect(DESK_COMMANDS.filter((c) => c.key === 'F2')).toHaveLength(1);
    expect(away!.alias).toEqual(expect.arrayContaining(['锁牌外出', '几人一起外出']));
    expect(DESK_COMMANDS.some((c) => c.id === 'awayGroup')).toBe(false);
  });
});

// Codex 审查 #534 的两条 P1
test('awayWalletOk：会员储值收预付只给「要锁的就是打开的这张」', async ({ step }) => {
  const a = { id: 1, member: { status: 'active' } };
  await step('焦点在 A、只勾了 B：不给（原来照 A 判断，扣 A 的储值锁 A，B 没锁）', () => expect(awayWalletOk(a, [{ visitId: 2 }], true)).toBe(false));
  await step('就是 A 一张、会员在用、有会员消费权限：给；几张、没权限、不是会员、会员停用：不给', () => {
    expect(awayWalletOk(a, [{ visitId: 1 }], true)).toBe(true);
    expect(awayWalletOk(a, [{ visitId: 1 }, { visitId: 2 }], true)).toBe(false);
    expect(awayWalletOk(a, [{ visitId: 1 }], false)).toBe(false);
    expect(awayWalletOk({ id: 1, member: null }, [{ visitId: 1 }], true)).toBe(false);
    expect(awayWalletOk({ id: 1, member: { status: 'frozen' } }, [{ visitId: 1 }], true)).toBe(false);
  });
});

test('awayPendingOf：要锁的几张上还有没结果的外出，不再进收款区收钱', async ({ step }) => {
  const op = (o: Partial<FrontdeskPendingOp>): FrontdeskPendingOp => ({
    key: 'k',
    type: 'tag_away_lock',
    url: '/api/frontdesk/away-locks/batch',
    body: {},
    visitId: null,
    tagCodes: [],
    summary: '',
    amount: 100,
    staffName: '收银',
    createdAt: '2026-12-13T12:00:00.000Z',
    ...o,
  });
  const targets = [
    { visitId: 1, tagCode: 'A01' },
    { visitId: 2, tagCode: 'A02' },
  ];
  await step('几张一起锁、没结果的那笔记在 visitIds 里：焦点换了别的手牌也认得出来', () => {
    expect(awayPendingOf([op({ visitId: 9, visitIds: [9, 2] })], targets)).toBe('A02');
    expect(awayPendingOf([op({ visitId: 1 })], targets)).toBe('A01');
  });
  await step('别的手牌上的、别的类型（解锁、结账）的不拦', () => {
    expect(awayPendingOf([op({ visitId: 9, visitIds: [9] })], targets)).toBeNull();
    expect(awayPendingOf([op({ visitId: 1, type: 'tag_away_unlock' })], targets)).toBeNull();
    expect(awayPendingOf([], targets)).toBeNull();
  });
});
