// 41、42。合成旧库只保留历史标记，升级不自动制单。回退只能在没有业务记录时执行。
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { createSql } from '../src/server/db';
import { migrate } from '../src/server/migrate';
import { createStaff } from '../src/server/modules/staff';
import { migrationsFrom, PASSWORD, schemaBefore, TEST_DB } from './helpers';

it('1052、1053 旧单升级和回退保护', async () => {
  const sql = createSql(TEST_DB, { max: 3 });
  const first = '1052_gf_petty_stock.sql';
  const down = await readFile(new URL('../docs/rollback/1052_gf_petty_stock.down.sql', import.meta.url), 'utf8');
  const validateDown = await readFile(new URL('../docs/rollback/1053_gf_petty_stock_validate.down.sql', import.meta.url), 'utf8');
  try {
    await schemaBefore(sql, first);
    const [dept] = await sql<{ id: number }[]>`INSERT INTO departments (name,sort_order) VALUES ('合成旧库部门',95) RETURNING id`;
    const buyer = await createStaff(sql, { username: 'gf_old_head', displayName: '合成经办', role: 'clerk', departmentId: dept!.id, password: PASSWORD, mustChangePassword: false });
    const payload = { selfPurchase: true, acceptance: { invoiceNo: 'ST-OLD', stockIn: true, actualCents: 2300 } };
    await sql`INSERT INTO gf_docs (biz_no,doc_type,title,department_id,payload,client_key,request_hash,created_by)
        VALUES ('GF-OLD-41','petty_purchase','合成旧自购单',${dept!.id},${sql.json(payload)},${randomUUID()},'synthetic',${buyer})`;
    expect(await migrate(sql)).toEqual(migrationsFrom(first));
    const old = async () => (await sql`SELECT payload FROM gf_docs WHERE biz_no='GF-OLD-41'`)[0]!.payload;
    expect(await old()).toEqual(payload);
    expect(await sql`SELECT * FROM gf_petty_receipts`).toHaveLength(0);
    expect(await sql`SELECT * FROM gf_petty_offsets`).toHaveLength(0);
    expect(
      await sql`SELECT conname FROM pg_constraint WHERE NOT convalidated AND
      (conrelid IN ('gf_petty_deliveries'::regclass,'gf_petty_receipts'::regclass,'gf_petty_offsets'::regclass,'gf_quota_weeks'::regclass)
        OR conname IN ('inv_docs_check','inv_docs_gf_delivery_fk'))`,
    ).toHaveLength(0);
    await sql.unsafe(validateDown);
    // 用事务包装脚本主体，使异常时由驱动回滚，连接池里不遗留失败的事务。
    const body = down.replace(/^BEGIN;$/m, '').replace(/^COMMIT;$/m, '');
    await sql
      .begin(async (tx) => {
        await tx`INSERT INTO gf_quota_weeks(department_id,week_start,captured_on,snapshot) VALUES (${dept!.id},'2027-01-04','2027-01-04','{}')`;
        await expect(
          tx.savepoint(async (t) => {
            await t.unsafe(body);
          }),
        ).rejects.toThrow('已有零采或周公示记录');
        expect(await tx`SELECT id FROM gf_quota_weeks`).toHaveLength(1);
        expect((await tx`SELECT to_regclass('inv_docs_gf_delivery_idx') IS NOT NULL AS present`)[0]!.present).toBe(true);
        throw new Error('撤销合成公示');
      })
      .catch((err: Error) => {
        if (err.message !== '撤销合成公示') throw err;
      });
    const conn = await sql.reserve();
    try {
      await conn.unsafe(down);
    } finally {
      conn.release();
    }
    expect((await sql`SELECT to_regclass('gf_petty_receipts') IS NULL AS removed`)[0]!.removed).toBe(true);
    expect(await sql`SELECT column_name FROM information_schema.columns WHERE table_name='inv_docs' AND column_name='gf_delivery_id'`).toHaveLength(0);
    expect(await old()).toEqual(payload);
  } finally {
    await sql.end({ timeout: 5 });
  }
});
