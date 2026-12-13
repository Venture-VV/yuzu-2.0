// 收银改版第一批（店主 2026-12-13 采纳的方案，docs/CASHIER_REVAMP.md 第 14 节）：大按钮写收多少、谁走；办不了是灰的；
// 「全部功能」八组把每个命令都收进去、每个都有一句说明、按说明里的字也搜得到。秒级，不连数据库。
import { describe, expect, it } from 'vitest';
import type { TeamLeavePlan, TeamSplit } from '../src/shared/group-reception';
import { CMDS, type Mate } from '../src/client/features/frontline/cashierDeskModel';
import { codesText, goLabelOf } from '../src/client/features/frontline/cashierDeskGoLabel';
import { allCmdHit, CMD_GROUPS, CMD_HINTS } from '../src/client/features/frontline/CashierDeskAllCmds';

const mate = (visitId: number, tagCode: string, extra: Partial<Mate> = {}): Mate => ({ visitId, tagCode, label: '散客', amountCents: 0, lineCount: 0, ...extra });
const team = [mate(1, 'B01', { master: true }), mate(2, 'B02'), mate(3, 'B03'), mate(4, 'B04', { teamLeft: true })];
const base = { open: true, block: null, leave: null, mates: [mate(9, 'A09')], payIds: [9], stayCodes: [], due: 12800, offset: 0 };
const plan = (needPrepay: number, codes: string[]): TeamLeavePlan =>
  ({
    splits: codes.map((tagCode, i) => ({ visitId: i + 2, tagCode, masterTagCode: 'B01', prepaid: 0 }) as unknown as TeamSplit),
    pays: codes.map(() => needPrepay / codes.length),
    needPrepay,
    masterAmount: 100000,
    selfAmount: needPrepay,
    blockers: [],
  }) as TeamLeavePlan;

describe('goLabelOf：大按钮写收多少、谁走', () => {
  it('一张：收多少 · 牌号 走', () => {
    expect(goLabelOf(base)).toEqual({ text: '收 ¥128.00 · A09 走', off: false, amount: true });
  });
  it('押着的预付抵掉：写还要收的；抵多了写退；正好抵完写不用再收', () => {
    expect(goLabelOf({ ...base, offset: 2800 }).text).toBe('收 ¥100.00 · A09 走');
    expect(goLabelOf({ ...base, offset: 20000 }).text).toBe('退 ¥72.00 · A09 走');
    expect(goLabelOf({ ...base, offset: 12800 }).text).toBe('A09 走 · 不用再收');
  });
  it('几张一起：两张写牌号，再多写张数；团里的都在写全团结账', () => {
    const three = [mate(5, 'C05'), mate(6, 'C06'), mate(7, 'C07')];
    expect(goLabelOf({ ...base, mates: three, payIds: [5, 6] }).text).toBe('收 ¥128.00 · C05、C06 一起走');
    expect(goLabelOf({ ...base, mates: three, payIds: [5, 6, 7] }).text).toBe('收 ¥128.00 · 3 张 一起走');
    expect(goLabelOf({ ...base, mates: team, payIds: [1, 2, 3, 4] }).text).toBe('收 ¥128.00 · 全团结账');
  });
  it('买单不离场：只有它的写买单不离场（押金不抵）；和走的一起写在一行', () => {
    expect(goLabelOf({ ...base, payIds: [], stayCodes: ['A09'], offset: 5000 }).text).toBe('收 ¥128.00 · A09 买单不离场');
    expect(goLabelOf({ ...base, mates: [mate(9, 'A09'), mate(8, 'A08')], stayCodes: ['A08'] }).text).toBe('收 ¥128.00 · A09 走、A08 买单不离场');
  });
  it('团员先走：写这次收的（不是单独结清的数）；不用收钱的也写清', () => {
    expect(goLabelOf({ ...base, mates: team, payIds: [2], leave: plan(6800, ['B02']) }).text).toBe('收 ¥68.00 · B02 先走');
    expect(goLabelOf({ ...base, mates: team, payIds: [2, 3], leave: plan(13600, ['B02', 'B03']) }).text).toBe('收 ¥136.00 · B02、B03 先走');
    expect(goLabelOf({ ...base, mates: team, payIds: [2], leave: plan(0, ['B02']) }).text).toBe('B02 先走 · 不用收钱');
    expect(goLabelOf({ ...base, leave: 'loading' })).toEqual({ text: '先走 · 算着…', off: false, amount: true });
  });
  it('一张都没勾：灰掉、不显示金额，告诉收银员先勾', () => {
    expect(goLabelOf({ ...base, payIds: [], block: '左边一张手牌都没勾，这次不买单' })).toEqual({ text: '先在左边勾上要走的人', off: true, amount: false });
  });
  it('办不了：灰掉，原因写在上面；没打开手牌也是灰的', () => {
    expect(goLabelOf({ ...base, block: '还住着客房' })).toEqual({ text: '还不能结账 · 原因在上面', off: true, amount: true });
    expect(goLabelOf({ ...base, open: false }).off).toBe(true);
    // 勾了主手牌、还有团员没勾：原因直接写在按钮上（上面是「把 X 也勾上」「先让 X 走」两个按钮）
    expect(goLabelOf({ ...base, mates: team, payIds: [1, 2], block: '团里还在店的 B03 没勾', unticked: ['B03'] })).toEqual({ text: '还不能结 · B03 还在店没勾', off: true, amount: true });
  });
  it('codesText：两张以内写牌号，再多写张数', () => {
    expect(codesText(['A'])).toBe('A');
    expect(codesText(['A', 'B'])).toBe('A、B');
    expect(codesText(['A', 'B', 'C'])).toBe('3 张');
  });
});

describe('全部功能：八组', () => {
  it('每个命令正好在一组里，每个都有一句说明', () => {
    const ids = CMD_GROUPS.flatMap((g) => g.ids);
    expect(CMD_GROUPS).toHaveLength(8);
    expect([...ids].sort()).toEqual(CMDS.map((c) => c.id).sort());
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of CMDS) expect(CMD_HINTS[c.id], c.id).toBeTruthy();
  });
  it('「团员先走」在第一组，旧名字、说明里的字都搜得到', () => {
    expect(CMD_GROUPS[0]!.ids).toContain('leave');
    const leave = CMDS.find((c) => c.id === 'leave')!;
    expect(leave.name).toBe('团员先走');
    expect(allCmdHit(leave, '本人买单')).toBe(true);
    expect(allCmdHit(leave, '先走')).toBe(true);
    expect(allCmdHit(leave, '再发')).toBe(true);
  });
});
