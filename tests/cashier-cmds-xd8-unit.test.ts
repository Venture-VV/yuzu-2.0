// XD8（店主 2026-12-20「把用不到的指令去掉」，docs/PENDING_DECISIONS.md XD8）：收银台命令表里重复的并成一条——
// 打单并锁单、仅打单、锁单并成「打单」（F9 先问打单并锁账 / 只打不锁 / 只锁不打，回车同原来的 F9）、「解锁」照旧；
// 撤下备注并进「备注」；外出记录并进「外出清单」；全组离场、全部不管不占命令（左栏按钮、Ctrl+A 照旧）。
// 拦什么：并掉的命令又冒出来、旧叫法敲不到并进去的那条、F9 那一问回车不再是打单并锁账、这台电脑存的快捷栏丢了并掉的那几个位置。秒级，不连数据库。
import { expect } from 'vitest';
import { test } from './steps';
import { normalizeQuery } from '../src/shared/pinyin-initials';
import { CMDS, PRINT_CHOICES, cmdHit } from '../src/client/features/frontline/cashierDeskModel';
import { CMD_GROUPS, CMD_HINTS } from '../src/client/features/frontline/CashierDeskAllCmds';
import { savedPins } from '../src/client/features/frontline/cashierDeskQuickbar';

const hits = (q: string) => CMDS.filter((c) => cmdHit(c, q, normalizeQuery(q))).map((c) => c.id);
const GONE = ['printonly', 'lock', 'unnote', 'awayRecords', 'together', 'none'];

test('收银台命令表并掉重复的（XD8）', async ({ step }) => {
  await step('并掉的 6 条不在命令表、也不在「全部功能」的分组里', () => {
    for (const id of GONE)
      expect(
        CMDS.some((c) => c.id === id),
        id,
      ).toBe(false);
    const grouped = CMD_GROUPS.flatMap((g) => g.ids);
    for (const id of GONE) expect(grouped, id).not.toContain(id);
    expect(CMD_GROUPS.find((g) => g.title === '打单和锁账')?.ids).toEqual(['print', 'unlock']);
  });

  await step('F9 叫「打单」；敲原来的名字和拼音首字母都到打单', () => {
    expect(CMDS.find((c) => c.key === 'F9')).toMatchObject({ id: 'print', name: '打单' });
    for (const q of ['打单并锁单', '仅打单', '锁单', 'jdd', 'ddbsd']) expect(hits(q), q).toContain('print');
    expect(hits('解锁')).toEqual(['unlock']);
    expect(CMD_HINTS.print).toMatch(/只打不锁/);
  });

  await step('F9 那一问：回车（第一项）是打单并锁账，另外两项是只打不锁、只锁不打', () => {
    expect(PRINT_CHOICES.map((c) => c.value)).toEqual(['both', 'print', 'lock']);
    expect(PRINT_CHOICES.map((c) => c.label)).toEqual(['打单并锁账', '只打不锁', '只锁不打']);
  });

  await step('撤下备注敲到「备注」，外出记录敲到「外出清单」', () => {
    expect(hits('撤下备注')).toEqual(['note']);
    expect(hits('cxbz')).toEqual(['note']);
    expect(hits('外出记录')).toEqual(['awayList']);
    expect(hits('wcjl')).toEqual(['awayList']);
    expect(CMD_HINTS.note).toMatch(/撤/);
    expect(CMD_HINTS.awayList).toMatch(/外出记录/);
  });

  await step('这台电脑存的快捷栏：并掉的换成并进去的那条、留在原位，重复的去掉；全组离场、全部不管去掉', () => {
    expect(savedPins(['member', 'printonly', 'checkout'])).toEqual(['member', 'print', 'checkout']);
    expect(savedPins(['print', 'lock', 'unlock'])).toEqual(['print', 'unlock']);
    expect(savedPins(['unnote', 'awayRecords'])).toEqual(['note', 'awayList']);
    expect(savedPins(['together', 'checkout', 'none'])).toEqual(['checkout']);
  });
});
