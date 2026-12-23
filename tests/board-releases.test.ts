import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { buildXlsx } from '../src/server/lib/xlsx';
import { api, login, setup, type TestContext } from './helpers';
import { createStaff } from '../src/server/modules/staff';
import { PASSWORD } from './helpers';
import { shiftDate } from '../src/shared/labels';

let ctx: TestContext, day: string, storeId: number, review: string, reader: string;
const url = '/api/erp/revenue/board';
const totals = (n: number) => ({ orders: 1, visits: 1, revenue: n * 100 });
const feed = () => api(ctx.app, reader, 'GET', url + '?storeId=' + storeId);
const post = (who: string, body: object) => api(ctx.app, who, 'POST', url + '/actions', { clientKey: randomUUID(), checked: true, businessDate: day, storeId, note: '合成凭证已核对', ...body });
async function preview(n: number) {
  const xlsxBase64 = buildXlsx({
    name: '单日',
    columns: ['营业日期', '订单号', '手牌号', '项目名称', '销售收入', '销售金额', '优惠'].map((header) => ({ header })),
    rows: [[day, 'X0001', '0003', '示例', n, n, 0]],
  }).toString('base64');
  const result = await api(ctx.app, ctx.owner, 'POST', url + '-preview', { storeId, businessDate: day, xlsxBase64 });
  expect(result.status).toBe(200);
  return { clientKey: randomUUID(), action: 'submit', evidence: '外部日结凭据示例', ticket: result.body.ticket, expectedId: result.body.expectedId };
}
beforeAll(async () => {
  ctx = await setup();
  const me = (await api(ctx.app, ctx.owner, 'GET', '/api/auth/me')).body;
  day = shiftDate(me.today, -2);
  storeId = me.store.id;
  for (const [user, permission] of [
    ['reviewer', 'board.review'],
    ['reader', 'board.read'],
  ] as const) {
    await createStaff(ctx.sql, { username: user, displayName: user, role: 'backoffice', password: PASSWORD, mustChangePassword: false });
    await ctx.sql`UPDATE staff SET permission_adjust=${ctx.sql.json({ add: [permission], remove: [] })} WHERE username=${user}`;
  }
  review = await login(ctx.app, 'reviewer');
  reader = await login(ctx.app, 'reader');
});
afterAll(async () => ctx.close());

it('董事只见有效汇总，分人发布、冲突保护、退回、再发布与回退均保留历史', async () => {
  expect((await api(ctx.app, reader, 'GET', url + '/history?storeId=' + storeId)).status).toBe(403);
  expect((await api(ctx.app, ctx.clerk, 'GET', url + '?storeId=' + storeId)).status).toBe(403);
  expect((await api(ctx.app, reader, 'GET', url + '?storeId=' + (storeId + 1))).status).toBe(403);
  const draft = await preview(40);
  expect((await post(reader, draft)).status).toBe(403);
  expect((await post(review, draft)).status).toBe(403);
  const result = await post(ctx.owner, draft);
  expect(result.status, JSON.stringify(result.body)).toBe(200);
  const id = result.body.refId;
  expect((await post(ctx.owner, draft)).body).toEqual({ refId: id, replayed: true });
  expect((await post(ctx.owner, { ...draft, note: '不同内容' })).status).toBe(409);
  expect((await feed()).body.days).toEqual([]);
  expect((await api(ctx.app, review, 'GET', '/api/erp/ops/' + draft.clientKey + '?type=board_release')).status).toBe(403);
  const pub = (targetId: number, n: number) => ({ action: 'publish', targetId, expectedId: targetId, totals: totals(n) });
  expect((await post(ctx.owner, pub(id, 40))).status).toBe(403);
  expect((await post(review, pub(id, 38))).status).toBe(400);
  const race = await Promise.all([post(review, pub(id, 40)), post(review, pub(id, 40))]);
  expect(race.map((r) => r.status).sort()).toEqual([200, 409]);
  const initial = race.find((r) => r.status === 200)!.body.refId;
  const board = (await feed()).body;
  expect(board.days[0]).toMatchObject({ revenue: 4000, version: initial, categories: null });
  expect(JSON.stringify(board)).not.toMatch(/X0001|外部日结|author|actor|ticket|tiers|note|digest|team/);
  expect((await post(ctx.owner, await preview(40))).status).toBe(409);
  const revision = (await post(ctx.owner, await preview(45))).body.refId;
  expect((await feed()).body.days[0].revenue).toBe(4000);
  expect((await post(review, { action: 'reject', expectedId: revision, targetId: revision })).status).toBe(200);
  expect((await post(review, pub(revision, 45))).status).toBe(409);
  const next = (await post(ctx.owner, await preview(48))).body.refId;
  const live = (await post(review, pub(next, 48))).body.refId;
  expect((await feed()).body.days[0].revenue).toBe(4800);
  const restore = { action: 'restore', expectedId: live, targetId: initial, totals: totals(40) };
  expect((await post(review, { ...restore, targetId: revision })).status).toBe(409);
  const back = (await post(review, restore)).body.refId;
  expect((await feed()).body.days[0]).toMatchObject({ revenue: 4000, version: back });
  expect((await post(review, restore)).status).toBe(409);
  expect((await post(review, { action: 'withdraw', expectedId: back, targetId: back })).status).toBe(200);
  expect((await feed()).body.days).toEqual([]);
  const history = await api(ctx.app, review, 'GET', url + '/history?storeId=' + storeId + '&day=' + day);
  expect(history.body.events.map((e: { action: string }) => e.action)).toEqual(['withdraw', 'restore', 'publish', 'submit', 'reject', 'submit', 'publish', 'submit']);
  expect(history.body.days[0]).toMatchObject({ current: null, pending: false });
  expect((await ctx.sql`SELECT id FROM audit_logs WHERE action='board_release'`).length).toBe(8);
  await expect(ctx.sql`DELETE FROM board_releases WHERE id=${initial}`).rejects.toThrow();
  const undo = await readFile(new URL('../docs/rollback/1082_board_releases_validate.down.sql', import.meta.url), 'utf8');
  const drop = await readFile(new URL('../docs/rollback/1081_board_releases.down.sql', import.meta.url), 'utf8');
  await expect(
    ctx.sql.begin(async (tx) => {
      await tx.unsafe(undo);
      await tx.unsafe(drop);
      throw new Error('演练结束');
    }),
  ).rejects.toThrow('已有看板记录');
  expect(await ctx.sql`SELECT id FROM board_releases WHERE id=${initial}`).toHaveLength(1);
});

it('作废后迟到的提交、篡改的金额、跨日票据及重日结均不得生效', async () => {
  const cmd = await preview(70);
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/erp/ops/' + cmd.clientKey + '/abandon', { type: 'board_release' })).body.abandoned).toBe(true);
  expect((await post(ctx.owner, cmd)).status).toBe(409);
  expect((await post(ctx.owner, { ...cmd, clientKey: randomUUID(), summary: { revenue: 7 } })).status).toBe(400);
  expect((await post(ctx.owner, { ...cmd, clientKey: randomUUID(), businessDate: shiftDate(day, -1) })).status).toBe(409);
  const close = () => api(ctx.app, ctx.owner, 'POST', '/api/settlements/' + day + '/close', {});
  expect((await close()).status).toBe(200);
  const submit = await post(ctx.owner, await preview(105));
  expect(submit.status, JSON.stringify(submit.body)).toBe(200);
  expect((await close()).status).toBe(200);
  const id = submit.body.refId;
  expect((await post(review, { action: 'publish', expectedId: id, targetId: id, totals: totals(105) })).status).toBe(409);
  expect((await feed()).body.days).toEqual([]);
});
