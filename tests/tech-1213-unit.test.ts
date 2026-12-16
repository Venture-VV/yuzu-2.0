// 技师功能优化 1（店主 2026-12-13，docs/TECH_1213.md）不要数据库的部分：
//   呼叫弹窗的文字（第 2 条）；提成绩效的时段、按岗位分段与合计（第 3 条）；权限默认给谁（TO5）；
//   预约技师的订单状态与下一步（第 5 条，TO7–TO10）；班次的起止时刻（第 6 条）。

import { describe, expect, it } from 'vitest';
import { test } from './steps';
import { DEFAULT_STORE_TIMEZONE } from '@shared/business-date';
import { callAlertText } from '@shared/room-terminal';
import { ALL_PERMISSIONS, can } from '@shared/permissions';
import { positionDefaults } from '@shared/positions';
import { shiftWindow } from '@shared/technician-admin';
import { firstStage, nextStage, orderStatusOf, stepOf } from '@shared/tech-bookings';
import { displayPerformance, emptyUnsettled, groupByKind, includeUnsettledLine, presetRange, sumPerformance, type TechPerformanceRow } from '@shared/technician-performance';

const row = (p: Partial<TechPerformanceRow>): TechPerformanceRow => ({
  technicianId: 1,
  techNo: '1',
  name: '甲',
  nickname: '',
  kind: '',
  grade: 'professional',
  groupName: null,
  active: true,
  clocks: 0,
  designated: 0,
  rotation: 0,
  call: 0,
  extension: 0,
  amount: 0,
  commission: 0,
  pending: 0,
  byBoard: {},
  unsettled: emptyUnsettled(),
  ...p,
});

describe('第 2 条 呼叫服务顾问', () => {
  it('弹窗写「××房呼叫服务顾问」，房号自带「房」的不重复', () => {
    expect(callAlertText('F312')).toBe('F312房呼叫服务顾问');
    expect(callAlertText('贵宾房')).toBe('贵宾房呼叫服务顾问');
  });
});

test('第 3 条 提成绩效', async ({ step }) => {
  await step('时段：今天、昨天、本周（周一起）、本月、上月', () => {
    expect(presetRange('today', '2026-12-13')).toEqual({ from: '2026-12-13', to: '2026-12-13' });
    expect(presetRange('yesterday', '2026-12-01')).toEqual({ from: '2026-11-30', to: '2026-11-30' });
    expect(presetRange('week', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' }); // 12-13 是周日
    expect(presetRange('month', '2026-12-13')).toEqual({ from: '2026-12-01', to: '2026-12-13' });
    expect(presetRange('lastMonth', '2026-03-05')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
  });
  await step('按岗位分段：先按设置里的顺序，再是设置里没有的，没设类型的最后；空的段不列', () => {
    const rows = [row({ technicianId: 1, kind: '按摩' }), row({ technicianId: 2, kind: '' }), row({ technicianId: 3, kind: '足浴' }), row({ technicianId: 4, kind: '修脚' })];
    expect(groupByKind(rows, ['足浴', '按摩', 'SPA']).map((g) => [g.kind, g.rows.map((r) => r.technicianId)])).toEqual([
      ['足浴', [3]],
      ['按摩', [1]],
      ['修脚', [4]],
      ['未设类型', [2]],
    ]);
  });
  await step('合计：钟数、金额、各板块逐项相加，已下钟待结账单列汇总并可按口径切换展示', () => {
    const t = sumPerformance([
      row({
        clocks: 2,
        call: 1,
        commission: 300,
        byBoard: { A: 200, B: 100 },
        unsettled: { ...emptyUnsettled(), clocks: 1, designated: 1, amount: 39800, commission: 13300, byBoard: { A: 13300 } },
      }),
      row({
        clocks: 1,
        extension: 1,
        commission: 50,
        pending: 50,
        byBoard: { B: 50 },
        unsettled: { ...emptyUnsettled(), clocks: 2, rotation: 1, extension: 1, amount: 50000, commission: 20000, byBoard: { B: 20000 } },
      }),
    ]);
    expect(t).toMatchObject({
      clocks: 3,
      call: 1,
      extension: 1,
      commission: 350,
      pending: 50,
      byBoard: { A: 200, B: 150 },
      unsettled: { clocks: 3, designated: 1, rotation: 1, call: 0, extension: 1, amount: 89800, commission: 33300, byBoard: { A: 13300, B: 20000 } },
    });
    expect(displayPerformance(t, false)).toMatchObject({
      clocks: 3,
      commission: 350,
      pending: 50,
      byBoard: { A: 200, B: 150 },
      unsettledClocks: 3,
      unsettledCommission: 33300,
    });
    expect(displayPerformance(t, true)).toMatchObject({
      clocks: 6,
      designated: 1,
      rotation: 1,
      call: 1,
      extension: 2,
      amount: 89800,
      commission: 33650,
      pending: 50,
      byBoard: { A: 13500, B: 20150 },
      unsettledClocks: 3,
      unsettledCommission: 33300,
    });
  });
  await step('已下钟待结账营业日归属（R43：凌晨切换点前后）与跨日反结账防双计', () => {
    const clock = { tz: DEFAULT_STORE_TIMEZONE, startHour: 6 };
    // 北京时间 2026-12-16 02:30（UTC 2026-12-15 18:30），未到 06:00 切换点 → 仍属 2026-12-15 营业日
    const beforeCutoff = '2026-12-15T18:30:00Z';
    expect(includeUnsettledLine(beforeCutoff, 0, { from: '2026-12-15', to: '2026-12-15' }, clock)).toBe(true);
    expect(includeUnsettledLine(beforeCutoff, 0, { from: '2026-12-16', to: '2026-12-16' }, clock)).toBe(false);
    // 北京时间 2026-12-16 06:05（UTC 2026-12-15 22:05），已过 06:00 切换点 → 属 2026-12-16 营业日
    const afterCutoff = '2026-12-15T22:05:00Z';
    expect(includeUnsettledLine(afterCutoff, 0, { from: '2026-12-15', to: '2026-12-15' }, clock)).toBe(false);
    expect(includeUnsettledLine(afterCutoff, 0, { from: '2026-12-16', to: '2026-12-16' }, clock)).toBe(true);
    // 跨日反结账：12-15 结账、12-16 反结账重开——仅查 12-15 时 settledNetSign=+1，跳过防双计；查 12-15~12-16 时净值为 0，恢复计入待结账
    expect(includeUnsettledLine(beforeCutoff, 1, { from: '2026-12-15', to: '2026-12-15' }, clock)).toBe(false);
    expect(includeUnsettledLine(beforeCutoff, 0, { from: '2026-12-15', to: '2026-12-16' }, clock)).toBe(true);
  });
  await step('「技师提成绩效」默认只给店主、店总；新岗位给保健部负责人与总经办，保健部员工没有', () => {
    const actor = (role: 'owner' | 'store_manager' | 'duty_manager' | 'clerk') => ({ role, duties: [] });
    expect(can(actor('owner'), 'technician.performance')).toBe(true);
    expect(can(actor('store_manager'), 'technician.performance')).toBe(true);
    expect(can(actor('duty_manager'), 'technician.performance')).toBe(false);
    expect(can(actor('clerk'), 'technician.performance')).toBe(false);
    expect(positionDefaults('wellness.lead', ALL_PERMISSIONS)).toContain('technician.performance');
    expect(positionDefaults('gmo', ALL_PERMISSIONS)).toContain('technician.performance');
    expect(positionDefaults('wellness.staff', ALL_PERMISSIONS)).not.toContain('technician.performance');
  });
});

describe('第 5 条 预约技师的订单状态', () => {
  const now = Date.parse('2026-12-13T08:00:00Z');
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();

  test('起始步骤、顺序和订单状态', async ({ step }) => {
    await step('从哪一步开始：先付款的待支付；技师邀约跳过接单', () => {
      expect(firstStage('store', true)).toBe('unpaid');
      expect(firstStage('outside', false)).toBe('accepting');
      expect(firstStage('invite', false)).toBe('confirming');
      expect(firstStage('invite', true)).toBe('unpaid');
    });
    await step('下一步只能按顺序做：付款 → 接单 → 确认；技师邀约付款后直接待确认', () => {
      expect(nextStage('store', 'unpaid', 'pay')).toBe('accepting');
      expect(nextStage('invite', 'unpaid', 'pay')).toBe('confirming');
      expect(nextStage('store', 'accepting', 'accept')).toBe('confirming');
      expect(nextStage('store', 'confirming', 'confirm')).toBe('ready');
      expect(nextStage('store', 'unpaid', 'accept')).toBeNull();
      expect(nextStage('store', 'ready', 'confirm')).toBeNull();
      expect(nextStage('store', null, 'pay')).toBeNull();
      expect([stepOf('unpaid'), stepOf('accepting'), stepOf('confirming'), stepOf('ready'), stepOf(null)]).toEqual(['pay', 'accept', 'confirm', null, null]);
    });
    await step('订单状态：几步各自的状态；以前的已预约算待使用；小程序待确认算待确认；过了爽约分钟算已超时', () => {
      const s = (status: 'pending' | 'confirmed' | 'arrived' | 'cancelled' | 'no_show', stage: 'unpaid' | 'accepting' | 'confirming' | 'ready' | null, start = 60) =>
        orderStatusOf({ status, stage, startsAt: at(start) }, now, 30);
      expect(s('confirmed', 'unpaid')).toBe('unpaid');
      expect(s('confirmed', 'accepting')).toBe('accepting');
      expect(s('confirmed', 'confirming')).toBe('confirming');
      expect(s('confirmed', 'ready')).toBe('ready');
      expect(s('confirmed', null)).toBe('ready');
      expect(s('pending', null)).toBe('confirming');
      expect(s('arrived', 'ready')).toBe('done');
      expect(s('cancelled', 'unpaid')).toBe('cancelled');
      expect(s('no_show', null)).toBe('overdue');
      // 开始后 29 分钟还没到的不算超时，30 分钟算
      expect(s('confirmed', 'ready', -29)).toBe('ready');
      expect(s('confirmed', 'ready', -30)).toBe('overdue');
      expect(s('arrived', 'ready', -300)).toBe('done');
    });
  });
});

describe('第 6 条 班次的起止时刻', () => {
  const zero = Date.parse('2026-12-12T16:00:00Z'); // 营业日 12-13 的 0 点（东八区）
  const hm = (ms: number) => (ms - zero) / 60_000;

  it('白班当天结束；跨 0 点的晚班结束在第二天；营业日切换以前开始的班算到第二天', () => {
    expect([shiftWindow(zero, 6, { startMinute: 600, endMinute: 840 })].map((w) => [hm(w.start), hm(w.end)])).toEqual([[600, 840]]);
    expect([shiftWindow(zero, 6, { startMinute: 1080, endMinute: 0 })].map((w) => [hm(w.start), hm(w.end)])).toEqual([[1080, 1440]]);
    expect([shiftWindow(zero, 6, { startMinute: 1200, endMinute: 120 })].map((w) => [hm(w.start), hm(w.end)])).toEqual([[1200, 1560]]);
    expect([shiftWindow(zero, 6, { startMinute: 0, endMinute: 240 })].map((w) => [hm(w.start), hm(w.end)])).toEqual([[1440, 1680]]);
  });
});
