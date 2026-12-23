// 防并发 BK18（docs/PENDING_DECISIONS.md「防并发」）：收款中账单在别处变了，收银台跟着走（src/client/features/frontline/cashierDeskDue.ts）。
//   ① 应收每变一次都看得出来，又变回开始时的数就不再写「应收变了」；② 自动带的整单调整、团购券、押金抵扣怎么换。秒级，不连数据库。

import { describe, expect, it } from 'vitest';
import type { PayRow } from '../src/client/features/frontdesk/payments';
import { presetSync, watchDue } from '../src/client/features/frontline/cashierDeskDue';

describe('应收变没变（watchDue）', () => {
  const run = (list: number[]) => {
    let seen: ReturnType<typeof watchDue>['seen'] | null = null;
    return list.map((n) => {
      const r = watchDue(seen, n);
      seen = r.seen;
      return { moved: r.moved, changed: r.changed };
    });
  };

  it('打了折又撤销：两次都提示，回到开始时的数就不写了（店主 2026-12-23 测试服）', () => {
    expect(run([698600, 648700, 698600])).toEqual([
      { moved: null, changed: null },
      { moved: { was: 698600, now: 648700 }, changed: { was: 698600, now: 648700 } },
      { moved: { was: 648700, now: 698600 }, changed: null },
    ]);
  });

  it('接连变两次：第二次照样提示，常驻的那一句写开始时 → 现在', () => {
    expect(run([10000, 9000, 9000, 12000])).toEqual([
      { moved: null, changed: null },
      { moved: { was: 10000, now: 9000 }, changed: { was: 10000, now: 9000 } },
      { moved: null, changed: { was: 10000, now: 9000 } },
      { moved: { was: 9000, now: 12000 }, changed: { was: 10000, now: 12000 } },
    ]);
  });
});

describe('自动带的几笔跟着账单换（presetSync）', () => {
  type Preset = Parameters<typeof presetSync>[1][number];
  const adjust = (id: number, amount: number): Preset => ['discount', amount, { adjustmentId: id, reason: '减免' }];
  const hold = (id: number, amount: number): Preset => ['coupon', amount, { holdId: id }];
  const deposit = (no: string, amount: number): Preset => ['cash', amount, { deposit: no }];
  const row = (id: number, cents: number, patch: Partial<PayRow> = {}) => ({ id, amount: (cents / 100).toFixed(2), ...patch });
  const none = new Set<string>();

  it('没变就不动', () => {
    const list = [adjust(1, 5000), hold(2, 3000), deposit('D1', 2000)];
    const rows = [row(11, 5000, { adjustmentId: 1 }), row(12, 3000, { holdId: 2 }), row(13, 2000, { deposit: 'D1' }), row(14, 100)];
    expect(presetSync(rows, list, list, new Set(['D1']))).toBeNull();
  });

  it('别处记了整单减免、登记了团购券：补上；撤掉了的去掉；亲手登记的不动', () => {
    const cash = row(1, 100);
    expect(presetSync([cash], [], [adjust(7, 5000), hold(8, 2000)], none)).toEqual({ drop: [], set: new Map(), add: [adjust(7, 5000), hold(8, 2000)], depositGone: false });
    expect(presetSync([cash, row(2, 5000, { adjustmentId: 7 }), row(3, 2000, { holdId: 8 })], [adjust(7, 5000), hold(8, 2000)], [], none)).toEqual({
      drop: [2, 3],
      set: new Map(),
      add: [],
      depositGone: false,
    });
  });

  it('团购券能抵的变了：改成账单上的数；员工亲手删掉的不再加回来', () => {
    expect(presetSync([row(3, 2000, { holdId: 8 })], [hold(8, 2000)], [hold(8, 1500)], none)?.set).toEqual(new Map([[3, 1500]]));
    expect(presetSync([], [hold(8, 2000)], [hold(8, 1500)], none)).toBeNull();
  });

  it('押金：别处退掉的去掉并说明；抵不了那么多的改小；不改大、不加，员工改过数的不动', () => {
    const rows = [row(4, 2000, { deposit: 'D1' })];
    expect(presetSync(rows, [deposit('D1', 2000)], [], none)).toEqual({ drop: [4], set: new Map(), add: [], depositGone: true });
    expect(presetSync(rows, [deposit('D1', 2000)], [deposit('D1', 1200)], new Set(['D1']))?.set).toEqual(new Map([[4, 1200]]));
    expect(presetSync(rows, [deposit('D1', 2000)], [], new Set(['D1']))).toMatchObject({ drop: [4], depositGone: false });
    expect(presetSync(rows, [deposit('D1', 2000)], [deposit('D1', 5000), deposit('D2', 1000)], new Set(['D1', 'D2']))).toBeNull();
    expect(presetSync([row(4, 1800, { deposit: 'D1' })], [deposit('D1', 2000)], [deposit('D1', 1200)], new Set(['D1']))).toBeNull();
  });
});
