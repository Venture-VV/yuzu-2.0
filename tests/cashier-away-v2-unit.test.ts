// 外出改版第二版（店主 2026-12-13 AW8、AW9、AW11，docs/CASHIER_REVAMP.md 第 17 节）与第三版（AW12–AW16，第 18 节）的页面小工具：
// 左栏外出要处理的原因与先后、外出记录一天的几个数、外出多久的写法。秒级，不连数据库。
// 拦什么：到点或满一张浴票的没排到前面、取消过提醒的还标红、外出记录的合计把没收预付的算进去、时长写错。
import { describe, expect, it } from 'vitest';
import { test } from './steps';
import { AWAY_HISTORY_END_LABELS, awayLengthMinutes, awayLengthText, type AwayHistoryEnd, type AwayHistoryItem, type AwayListItem } from '../src/shared/away-lock';
import { awayAlerts, awayRecordsTotals, awaySideRows, awayTicketDue, awayTicketLabel, awayTimesOf, dayTime } from '../src/client/features/frontline/cashierDeskAway';
import { CMDS } from '../src/client/features/frontline/cashierDeskModel';
import { CMD_GROUPS } from '../src/client/features/frontline/CashierDeskAllCmds';

const MIN = 60_000;
const NOW = Date.parse('2026-12-13T12:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * MIN).toISOString();
const item = (lockId: number, extra: Partial<AwayListItem> = {}): AwayListItem => ({
  lockId,
  visitId: lockId,
  tagCode: `A${lockId}`,
  guest: '散客',
  checkedInAt: ago(120),
  lockedAt: ago(60),
  lockUntil: null,
  keepAt: '前台',
  deposit: null,
  lockedByName: '店员',
  dueNotifiedAt: null,
  overtimeDismissedHours: 0,
  ...extra,
});

test('awayAlerts：左栏外出一行要处理的原因（AW8、AW9）', async ({ step }) => {
  await step('不限时、没满一张浴票：没有', () => expect(awayAlerts(item(1), NOW)).toEqual([]));
  await step('限时的没到点没有；到点了写过了几分钟，通知过值班经理的写上', () => {
    expect(awayAlerts(item(1, { lockUntil: ago(-5) }), NOW)).toEqual([]);
    expect(awayAlerts(item(1, { lockUntil: ago(12) }), NOW)).toEqual(['外出到点 12 分钟']);
    expect(awayAlerts(item(1, { lockUntil: ago(12), dueNotifiedAt: ago(11) }), NOW)).toEqual(['外出到点 12 分钟，已通知值班经理']);
  });
  await step('满一张浴票（24 小时）标出来；值班经理取消过这一张的不标，下一张照旧', () => {
    // 第三版 AW12 写「外出满 24 小时 · 待处理」；前台体验 11（店主 2026-12-15）起写「在店满 24 小时 · 外出未归 · 待处理」——
    // 这条从入场算，刚出去一小时的也会满，原来的写法和同一行的外出时长对不上
    expect(awayAlerts(item(1, { checkedInAt: ago(25 * 60) }), NOW)).toEqual(['在店满 24 小时 · 外出未归 · 待处理']);
    expect(awayAlerts(item(1, { checkedInAt: ago(49 * 60), overtimeDismissedHours: 24 }), NOW)).toEqual(['在店满 48 小时 · 外出未归 · 待处理']);
    expect(awayAlerts(item(1, { checkedInAt: ago(25 * 60), overtimeDismissedHours: 24 }), NOW)).toEqual([]);
    expect(awayAlerts(item(1, { checkedInAt: ago(49 * 60), overtimeDismissedHours: 24 }), NOW)).toHaveLength(1);
  });
  await step('两样都有：都写', () => expect(awayAlerts(item(1, { checkedInAt: ago(25 * 60), lockUntil: ago(1) }), NOW)).toHaveLength(2));
});

describe('awayTicketDue：外出满一张浴票、这一张还没处理（AW12–AW16 的三选一出不出）', () => {
  it('不满 24 小时没有；满了有（满几小时、第几张）；这一张处理过（取消提醒、外出时锁单）没有，下一张又有', () => {
    expect(awayTicketDue(item(1, { checkedInAt: ago(24 * 60 - 1) }), NOW)).toBeNull();
    expect(awayTicketDue(item(1, { checkedInAt: ago(24 * 60) }), NOW)).toMatchObject({ hours: 24, ticketNo: 2 });
    expect(awayTicketDue(item(1, { checkedInAt: ago(30 * 60), overtimeDismissedHours: 24 }), NOW)).toBeNull();
    expect(awayTicketDue(item(1, { checkedInAt: ago(48 * 60), overtimeDismissedHours: 24 }), NOW)).toMatchObject({ hours: 48, ticketNo: 3 });
    expect(awayTicketLabel(72)).toBe('在店满 72 小时 · 外出未归 · 待处理');
  });
});

test('awaySideRows：要处理的排前面，其余照锁牌先后（AW8）', async ({ step }) => {
  await step('到点、满浴票的在前（它们之间也照锁牌先后），没事的在后', () => {
    const rows = awaySideRows(
      [item(1, { lockedAt: ago(90) }), item(2, { lockedAt: ago(80), lockUntil: ago(5) }), item(3, { lockedAt: ago(70) }), item(4, { lockedAt: ago(100), checkedInAt: ago(30 * 60) })],
      NOW,
    );
    expect(rows.map((r) => r.item.lockId)).toEqual([4, 2, 1, 3]);
    expect(rows.map((r) => r.alerts.length > 0)).toEqual([true, true, false, false]);
  });
  await step('锁牌时刻一样的照锁的编号', () => expect(awaySideRows([item(9), item(3)], NOW).map((r) => r.item.lockId)).toEqual([3, 9]));
});

test('外出记录（AW11）', async ({ step }) => {
  const rec = (lockId: number, end: AwayHistoryEnd, amount: number | null): AwayHistoryItem => ({
    lockId,
    visitId: lockId,
    tagCode: `A${lockId}`,
    guest: '散客',
    lockedAt: ago(60),
    lockUntil: null,
    keepAt: '前台',
    lockedByName: '店员',
    releasedAt: end === 'open' ? null : ago(10),
    releasedByName: null,
    end,
    deposit: amount === null ? null : { id: lockId, depositNo: `D${lockId}`, method: 'cash', amount, methods: ['cash'] },
  });
  await step('一天的几个数：外出几次、收预付几次合计多少、没收几次、还锁着几次', () => {
    expect(awayRecordsTotals([rec(1, 'return', 8800), rec(2, 'open', null), rec(3, 'checkout', 1200), rec(4, 'open', 500)])).toEqual({
      count: 4,
      paidCount: 3,
      paidCents: 10_500,
      unpaidCount: 1,
      openCount: 2,
    });
    expect(awayRecordsTotals([])).toEqual({ count: 0, paidCount: 0, paidCents: 0, unpaidCount: 0, openCount: 0 });
  });
  await step('外出多久：解锁了算到解锁，还锁着的算到此刻；写成「35分」「2时05分」', () => {
    expect(awayLengthMinutes(ago(125), null, NOW)).toBe(125);
    expect(awayLengthMinutes(ago(125), ago(90), NOW)).toBe(35);
    expect(awayLengthMinutes(ago(-1), null, NOW)).toBe(0);
    expect(awayLengthText(35)).toBe('35分');
    expect(awayLengthText(125)).toBe('2时05分');
    expect(awayLengthText(0)).toBe('0分');
  });
  await step('怎么结束的：每一种都有中文', () => {
    const ends: AwayHistoryEnd[] = ['return', 'checkout', 'expired', 'open', 'closed'];
    for (const e of ends) expect(AWAY_HISTORY_END_LABELS[e]).toBeTruthy();
  });
  await step('「外出记录」XD8 并进「外出清单」（店主 2026-12-20）：敲旧名字找到外出清单，归在「手牌」那一组', () => {
    expect(CMDS.some((c) => c.id === 'awayRecords')).toBe(false);
    expect(CMDS.find((c) => c.id === 'awayList')?.alias).toContain('外出记录');
    expect(CMD_GROUPS.find((g) => g.title === '手牌')!.ids).toContain('awayList');
  });
});

// 前台体验 11（店主 2026-12-15）：外出清单每行与手牌详情抬头同一套说法——外出从哪一刻起、已外出多久，入场与在店多久，下一次提醒是哪一刻。
// 拦什么：把在店时长当成外出时长写、提醒的下一刻算错、不是今天的时刻只写钟点。
test('awayTimesOf：外出时长、在店时长与提醒条件（前台体验 11）', async ({ step }) => {
  // NOW = 门店时间 2026-12-13 20:00
  await step('时刻：今天的只写钟点，不是今天的带月日', () => {
    expect(dayTime(ago(60), NOW)).toBe('19:00');
    expect(dayTime(ago(30 * 60), NOW)).toBe('12/12 14:00');
  });
  await step('入场 30 小时、外出 15 分钟：外出写 15 分，在店写 30 时，下次提醒是入场满 48 小时那一刻', () => {
    const t = awayTimesOf({ checkedInAt: ago(30 * 60), lockedAt: ago(15), lockUntil: null }, NOW);
    expect(t.away).toBe('外出 19:45 起 · 已外出 15分');
    expect(t.stay).toBe('入场 12/12 14:00 · 在店 30时00分（外出也算）');
    expect(t.rule).toBe('提醒：在店每满 24 小时还没回来提醒一次，下次 12/14 14:00（满 48 小时）');
  });
  await step('限时外出：先写过了锁到的时刻没回来；没满 24 小时的下次是满 24 小时', () => {
    const t = awayTimesOf({ checkedInAt: ago(120), lockedAt: ago(60), lockUntil: ago(-30) }, NOW);
    expect(t.away).toBe('外出 19:00 起 · 已外出 1时00分');
    expect(t.stay).toBe('入场 18:00 · 在店 2时00分（外出也算）');
    expect(t.rule).toBe('提醒：过了锁到的 20:30 没回来；在店每满 24 小时还没回来提醒一次，下次 12/14 18:00（满 24 小时）');
  });
  await step('刚好满 24 小时：下次是满 48 小时', () => expect(awayTimesOf({ checkedInAt: ago(24 * 60), lockedAt: ago(10), lockUntil: null }, NOW).rule).toContain('下次 12/14 20:00（满 48 小时）'));
});
