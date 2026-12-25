// 防并发每周冲突统计（BK31，迁移 1089）：提前问了、接手了、自动避开了、到提交才被退回，按店按天累加
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { shiftDate } from '../src/shared/labels';
import type { ConflictStats } from '../src/shared/desk-conflict';
import { clearPresence } from '../src/server/modules/frontdesk/desk-presence';
import { flushConflicts, noteConflict } from '../src/server/modules/frontdesk/conflict-stats';
import { todayIn, storeTimeZone } from '../src/server/lib/dates';
import { DEFAULT_STORE_ID } from '../src/server/lib/store-context';
import { api, login, setup, type TestContext } from './helpers';

let ctx: TestContext;
let elsewhere: string;
beforeAll(async () => {
  ctx = await setup();
  elsewhere = await login(ctx.app, 'clerk');
  await flushConflicts(ctx.sql);
  await ctx.sql`DELETE FROM desk_conflict_daily`;
  clearPresence(DEFAULT_STORE_ID);
});
afterAll(async () => ctx?.close());

const stats = async (weeks = 4) => {
  const r = await api(ctx.app, ctx.clerk, 'GET', `/api/frontdesk/conflict-stats?weeks=${weeks}`);
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as ConflictStats;
};
const counts = (s: ConflictStats, place: string, week = 0) => s.weeks[week]!.places.find((p) => p.place === place)?.counts;

it('点到别处占着的记一次提前问，同一次报到多少遍都只算一次；接手、自动避开分开记；到提交才被退回的按报错记', async () => {
  const page = { a: randomUUID(), b: randomUUID() };
  let seq = 0;
  const hold = (cookie: string, p: string, holds: object[], items: object[] = []) => {
    seq += 1;
    return api(ctx.app, cookie, 'POST', '/api/frontdesk/presence', { page: p, seq, device: '', items, holds });
  };
  const claim = (over: object = {}) => ({ id: randomUUID(), kind: 'room', act: 'open', keys: ['s1'], party: null, seats: null, auto: false, take: false, ...over });
  expect((await hold(ctx.clerk, page.a, [claim()])).status).toBe(200);
  const second = claim();
  for (let i = 0; i < 3; i++) expect((await hold(elsewhere, page.b, [second])).body.clashes).toHaveLength(1);
  expect((await hold(elsewhere, page.b, [{ ...second, take: true }])).body.clashes).toEqual([]);
  // 回包丢了、带着接手重发：不再多记
  await hold(elsewhere, page.b, [{ ...second, take: true }]);
  // 自动分的牌撞上了自己换开
  await hold(ctx.clerk, page.a, [claim({ kind: 'tag', act: 'issue', keys: ['8001'] })]);
  await hold(elsewhere, page.b, [claim({ kind: 'tag', act: 'issue', keys: ['8001'], auto: true })]);

  // 同一位客人：别处正在安排，刚选上的那一下记一次
  const opened = await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'C', from: 1, to: 3, width: 3, zone: 'male' });
  expect(opened.status).toBe(200);
  const inStore = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode: 'C001', zone: 'male' }] });
  expect(inStore.status, JSON.stringify(inStore.body)).toBe(201);
  const plan = [{ action: 'plan', visitIds: [inStore.body.visits[0].id], sessionIds: [] }];
  await hold(ctx.clerk, page.a, [], plan);
  await hold(elsewhere, page.b, [], plan);
  await hold(elsewhere, page.b, [], plan);

  // 同一张牌发第二次：到提交才被退回
  const again = await api(ctx.app, elsewhere, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode: 'C001', zone: 'male' }] });
  expect(again.body.error.code).toBe('TAG_OCCUPIED');

  // 还在内存里：没并进库以前看不到
  expect((await stats()).weeks[0]!.places).toEqual([]);
  expect(await flushConflicts(ctx.sql)).toBe(5);
  expect(await flushConflicts(ctx.sql)).toBe(0);
  const s = await stats();
  expect(counts(s, 'room')).toEqual({ asked: 1, taken: 1, dodged: 0, late: 0 });
  expect(counts(s, 'tag')).toEqual({ asked: 0, taken: 0, dodged: 1, late: 1 });
  expect(counts(s, 'guest')).toEqual({ asked: 1, taken: 0, dodged: 0, late: 0 });
  expect(s.weeks[0]!.total).toEqual({ asked: 2, taken: 1, dodged: 1, late: 1 });
});

it('一天一行累加；七天一段，更早的在后面的段里；别的店看不到；一次最多看十二周', async () => {
  await ctx.sql`DELETE FROM desk_conflict_daily`;
  const today = todayIn(storeTimeZone());
  const [other] = await ctx.sql<{ id: number }[]>`INSERT INTO stores (code, name, entity_id) VALUES ('DC31', '乙店', 1) RETURNING id`;
  noteConflict(DEFAULT_STORE_ID, 'table', 'late');
  await flushConflicts(ctx.sql);
  noteConflict(DEFAULT_STORE_ID, 'table', 'late');
  noteConflict(DEFAULT_STORE_ID, 'table', 'late');
  // 同一次并库里有别的店的：各记各的店
  noteConflict(other!.id, 'table', 'late');
  noteConflict(other!.id, 'room', 'asked');
  await flushConflicts(ctx.sql);
  const elsewhereRows = await ctx.sql<{ place: string; n: number }[]>`SELECT place, n FROM desk_conflict_daily WHERE store_id = ${other!.id} ORDER BY place`;
  expect(elsewhereRows.map((r) => [r.place, Number(r.n)])).toEqual([
    ['room', 1],
    ['table', 1],
  ]);
  await ctx.sql`INSERT INTO desk_conflict_daily ${ctx.sql([
    { store_id: DEFAULT_STORE_ID, day: shiftDate(today, -6), place: 'table', outcome: 'late', n: 10 },
    { store_id: DEFAULT_STORE_ID, day: shiftDate(today, -7), place: 'table', outcome: 'late', n: 100 },
  ])}`;
  const s = await stats(2);
  expect(s.weeks).toHaveLength(2);
  expect(counts(s, 'table')!.late).toBe(13);
  expect(counts(s, 'room')).toBeUndefined();
  expect(counts(s, 'table', 1)!.late).toBe(100);
  expect(s.weeks[0]).toMatchObject({ from: shiftDate(today, -6), to: today });
  expect(s.since).toBe(shiftDate(today, -7));
  expect((await api(ctx.app, ctx.clerk, 'GET', '/api/frontdesk/conflict-stats?weeks=13')).status).toBe(400);
});

it('写不进库：次数留着，下一次一起并，不丢也不多记', async () => {
  await ctx.sql`DELETE FROM desk_conflict_daily`;
  noteConflict(DEFAULT_STORE_ID, 'tech', 'asked');
  await ctx.sql`ALTER TABLE desk_conflict_daily RENAME TO desk_conflict_daily_off`;
  try {
    await expect(flushConflicts(ctx.sql)).rejects.toThrow();
    noteConflict(DEFAULT_STORE_ID, 'tech', 'asked');
  } finally {
    await ctx.sql`ALTER TABLE desk_conflict_daily_off RENAME TO desk_conflict_daily`;
  }
  expect(await flushConflicts(ctx.sql)).toBe(2);
  expect(counts(await stats(), 'tech')).toEqual({ asked: 2, taken: 0, dodged: 0, late: 0 });
});
