// 防并发每周冲突统计（BK31）：哪些报错算「被别处抢先了」、提前拦下的占多少
import { expect, it } from 'vitest';
import { caughtEarly, conflictOfCode, CONFLICT_OUTCOMES, CONFLICT_PLACE_LABELS, CONFLICT_PLACES, noConflicts } from '../src/shared/desk-conflict';
import { HOLD_KINDS } from '../src/shared/desk-hold';

it('先占住的每一类都有地方记；词和迁移 1089 的 CHECK 一致', async () => {
  for (const k of HOLD_KINDS) expect(CONFLICT_PLACES).toContain(k);
  expect(Object.keys(CONFLICT_PLACE_LABELS).sort()).toEqual([...CONFLICT_PLACES].sort());
  const { readFile } = await import('node:fs/promises');
  const ddl = await readFile(new URL('../src/server/migrations/1089_desk_conflict_daily.sql', import.meta.url), 'utf8');
  const words = (name: string) => [...new RegExp(`${name} CHECK \\(\\w+ IN \\(([^)]*)\\)`).exec(ddl)![1]!.matchAll(/'(\w+)'/g)].map((m) => m[1]);
  expect(words('desk_conflict_daily_place_check')).toEqual([...CONFLICT_PLACES]);
  expect(words('desk_conflict_daily_outcome_check')).toEqual([...CONFLICT_OUTCOMES]);
});

it('刚被占走、刚结了账、金额变了算退回；动手前问一句的算提前；填错、没权限的不算', () => {
  expect(conflictOfCode('ROOM_STATE_MOVED')).toEqual({ place: 'room', outcome: 'late' });
  expect(conflictOfCode('VISIT_CLOSED')).toEqual({ place: 'bill', outcome: 'late' });
  expect(conflictOfCode('PAY_TX_PENDING')).toEqual({ place: 'pay', outcome: 'late' });
  expect(conflictOfCode('BILL_SETTLING')).toEqual({ place: 'bill', outcome: 'asked' });
  expect(conflictOfCode('REPEAT_ORDER')).toEqual({ place: 'repeat', outcome: 'asked' });
  for (const code of ['BAD_REQUEST', 'FORBIDDEN', 'NOT_FOUND', 'ROOM_DIRTY', 'constructor']) expect(conflictOfCode(code), code).toBeNull();
});

it('提前拦下的占比：接手是提前问的一部分，不重复算；一次都没有不写 0%', () => {
  expect(caughtEarly({ asked: 6, taken: 4, dodged: 2, late: 2 })).toBe(80);
  expect(caughtEarly({ ...noConflicts(), late: 3 })).toBe(0);
  expect(caughtEarly(noConflicts())).toBeNull();
});
