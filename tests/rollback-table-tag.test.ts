// #641 旧版没有手牌开台。回滚再升级需要保留历史行的原来访，不能拿桌号或最近的客人推算。
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createSql } from '../src/server/db';
import { migrate } from '../src/server/migrate';
import { api, setup, TEST_DB } from './helpers';

const file = '919_table_tag_sessions.sql';
const rollback = new URL('../docs/rollback/919_table_tag_sessions.down.sql', import.meta.url);

it('919 退回旧版又升级，已撤台和仍开台的手牌都保留原来访，普通桌不受影响', async () => {
  const down = await readFile(rollback, 'utf8');
  const ctx = await setup();
  const { ownerId } = ctx;
  // 回滚脚本自带事务，全程用一条连接。
  const sql = createSql(TEST_DB, { max: 1 });
  try {
    // 未用过手牌的门店仍然完整撤掉新列。
    await sql.unsafe(down);
    expect(await sql`SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'table_sessions' AND column_name LIKE '%visit_id%'`).toHaveLength(0);
    expect(await migrate(sql)).toEqual([file]);

    expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'T', from: 1, to: 2, width: 3, zone: 'male' })).status).toBe(200);
    const checkin = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: ['T001', 'T002'].map((tagCode) => ({ tagCode, zone: 'male' })) });
    expect(checkin.status).toBe(201);
    const [a, b] = checkin.body.visits as [{ id: number }, { id: number }];
    expect(a.id).not.toBe(b.id);
    const [table] = await sql`INSERT INTO dining_tables (name, area) VALUES ('A1', '大厅') RETURNING id`;
    // 同一张桌先后开给不同的客人。第一张已撤，第二张在回滚时撤台。
    await sql`INSERT INTO bills (bill_no, kind, status, business_date, closed_at)
        VALUES ('A', 'table', 'cancelled', CURRENT_DATE, now()), ('B', 'table', 'open', CURRENT_DATE, NULL), ('C', 'table', 'open', CURRENT_DATE, NULL)`;
    await sql`INSERT INTO table_sessions (session_no, bill_id, table_id, guests, status, business_date, opened_at, opened_by, open_key, closed_at, kind, visit_id)
        SELECT bill_no, id, ${table!.id}, 1, status, business_date, opened_at, ${ownerId}, gen_random_uuid(), closed_at, 'tag',
               CASE WHEN bill_no = 'A' THEN ${a.id}::bigint ELSE ${b.id}::bigint END FROM bills WHERE bill_no IN ('A','B')`;

    const history = () => sql`SELECT s.id, s.session_no, s.kind, s.status, s.visit_id, b.status AS bill_status
        FROM table_sessions s JOIN bills b ON b.id = s.bill_id ORDER BY s.session_no`;
    const before = await history();
    expect(before).toMatchObject([
      { kind: 'tag', status: 'cancelled', visitId: a.id },
      { kind: 'tag', status: 'open', visitId: b.id },
    ]);

    for (let round = 0; round < 2; round++) {
      await sql.unsafe(down);
      expect(await sql`SELECT 1 FROM schema_migrations WHERE version = ${file}`).toHaveLength(0);
      expect(await sql`SELECT kind, status FROM table_sessions WHERE kind = 'tag' ORDER BY id`).toEqual([
        { kind: 'tag', status: 'cancelled' },
        { kind: 'tag', status: 'cancelled' },
      ]);
      if (round === 0) {
        const open = (kind: string) => sql`INSERT INTO table_sessions (session_no, bill_id, table_id, guests, business_date, opened_at, opened_by, open_key, kind)
          SELECT bill_no, id, ${table!.id}, 1, business_date, opened_at, ${ownerId}, gen_random_uuid(), ${kind} FROM bills WHERE bill_no = 'C' RETURNING id`;
        await expect(open('tag')).rejects.toMatchObject({ code: '23514', constraint_name: 'table_sessions_kind_check' });
        expect(await open('regular')).toHaveLength(1);
      }

      expect(await migrate(sql)).toEqual([file]);
      expect(await migrate(sql)).toEqual([]);
      expect(await history()).toEqual([
        before[0],
        { ...before[1], status: 'cancelled', billStatus: 'cancelled' },
        { id: expect.any(Number), sessionNo: 'C', kind: 'regular', status: 'open', billStatus: 'open', visitId: null },
      ]);
      expect(
        await sql`SELECT 1 FROM pg_constraint WHERE conrelid='table_sessions'::regclass
        AND conname IN ('table_sessions_kind_check','table_sessions_visit_id_fkey','table_sessions_tag_visit_check') AND convalidated`,
      ).toHaveLength(3);
      await expect(sql`UPDATE table_sessions SET visit_id = ${a.id} WHERE session_no = 'C'`).rejects.toMatchObject({ code: '23514', constraint_name: 'table_sessions_tag_visit_check' });
      await expect(sql`DELETE FROM table_sessions WHERE session_no = 'A'`).rejects.toThrow('开台记录禁止删除');
    }

    await sql.unsafe(down);
    // 有同名同类型列也不能假设是本脚本留下的。拒绝后原列和两条手牌来访都应原样保留。
    await sql`COMMENT ON COLUMN table_sessions.visit_id_919 IS NULL`;
    await expect(migrate(sql)).rejects.toThrow('visit_id_919 列类型或标记不符');
    expect(await sql`SELECT 1 FROM schema_migrations WHERE version = ${file}`).toHaveLength(0);
    expect(await sql`SELECT visit_id_919 AS saved FROM table_sessions WHERE kind = 'tag' ORDER BY session_no`).toEqual([{ saved: a.id }, { saved: b.id }]);

    // 旧脚本已删掉编号的库无法自动重建关联。不能假定来访、丢历史行或留下半套约束。
    await sql`ALTER TABLE table_sessions DROP COLUMN visit_id_919`;
    await expect(migrate(sql)).rejects.toMatchObject({ code: '23514', constraint_name: 'table_sessions_tag_visit_check' });
    expect(await sql`SELECT 1 FROM schema_migrations WHERE version = ${file}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM pg_attribute WHERE attrelid = 'table_sessions'::regclass AND attname = 'visit_id' AND NOT attisdropped`).toHaveLength(0);
    expect(await sql`SELECT session_no FROM table_sessions WHERE kind = 'tag' ORDER BY session_no`).toEqual([{ sessionNo: 'A' }, { sessionNo: 'B' }]);
  } finally {
    await sql.end({ timeout: 5 });
    await ctx.close();
  }
});
