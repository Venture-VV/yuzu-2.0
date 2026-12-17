// 迁移执行器（8.1.54，数据库评估第 7 节）：标了 `-- yuzu:no-transaction` 的迁移不放在事务里、逐句执行（给大表 CREATE INDEX CONCURRENTLY 用），
// 前后的普通迁移照旧在事务里；顺序不乱、登记齐全，重跑什么都不做；普通迁移失败整批回滚。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSql, readSnapshot, type Sql } from '../src/server/db';
import { migrate, splitSimpleStatements } from '../src/server/migrate';
import { TEST_DB } from './helpers';
import { resetPublicSchema } from './test-db';

let sql: Sql;
const tempDirs: string[] = [];
beforeAll(() => {
  sql = createSql(TEST_DB, { max: 2 });
});
afterAll(async () => {
  try {
    await sql.end({ timeout: 5 });
  } finally {
    await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
  }
});

async function dirWith(files: Record<string, string>): Promise<URL> {
  const d = await mkdtemp(join(tmpdir(), 'yuzu-mig-'));
  tempDirs.push(d);
  for (const [name, content] of Object.entries(files)) await writeFile(join(d, name), content);
  return pathToFileURL(`${d}/`);
}

describe('不在事务里的迁移', () => {
  it('拆句：去掉注释行，按行尾分号拆', () => {
    expect(splitSimpleStatements('-- yuzu:no-transaction\n-- 说明；\nDROP INDEX CONCURRENTLY IF EXISTS a;\nCREATE INDEX CONCURRENTLY a ON t (x);\n')).toEqual([
      'DROP INDEX CONCURRENTLY IF EXISTS a',
      'CREATE INDEX CONCURRENTLY a ON t (x)',
    ]);
  });

  it('普通、不在事务里、普通，按顺序都执行；建出来的索引有效；重跑什么都不做', async () => {
    await resetPublicSchema(sql);
    const dir = await dirWith({
      '001_t.sql': 'CREATE TABLE t (id bigserial PRIMARY KEY, x int);\nINSERT INTO t (x) SELECT g FROM generate_series(1, 100) g;',
      '002_idx.sql': '-- yuzu:no-transaction\n-- 大表建索引不挡写入\nDROP INDEX CONCURRENTLY IF EXISTS t_x_idx;\nCREATE INDEX CONCURRENTLY t_x_idx ON t (x);\n',
      '003_u.sql': 'CREATE TABLE u (id bigserial PRIMARY KEY);',
    });
    expect(await migrate(sql, () => {}, { dir })).toEqual(['001_t.sql', '002_idx.sql', '003_u.sql']);
    const [idx] = await sql<{ valid: boolean }[]>`SELECT i.indisvalid AS valid FROM pg_index i WHERE i.indexrelid = 't_x_idx'::regclass`;
    expect(idx!.valid).toBe(true);
    expect(await sql`SELECT to_regclass('u') AS u`).toEqual([{ u: 'u' }]);
    expect(await migrate(sql, () => {}, { dir })).toEqual([]);
  });

  it('849 核对桌台历史的索引能从中断恢复、回滚再升，两桌原有开台都保留', async () => {
    await resetPublicSchema(sql);
    const name = '849_table_session_history';
    const file = `${name}.sql`;
    const dir = await dirWith({
      [file]: await readFile(new URL(`../src/server/migrations/${file}`, import.meta.url), 'utf8'),
    });
    const down = await readFile(new URL(`../docs/rollback/${name}.down.sql`, import.meta.url), 'utf8');
    await sql`CREATE TABLE table_sessions (id bigint PRIMARY KEY, table_id bigint NOT NULL, closed_at timestamptz)`;
    await sql`INSERT INTO table_sessions VALUES (1, 10, now()), (2, 10, NULL), (3, 20, now())`;
    // 模拟上次建索引中断后留下同名索引，不能因名字存在就跳过。
    await sql`CREATE INDEX table_sessions_table_closed_idx ON table_sessions (id)`;
    const history = () => sql`SELECT id, table_id, closed_at FROM table_sessions ORDER BY id`;
    const rows = await history();
    const up = async () => {
      expect(await migrate(sql, () => {}, { dir })).toEqual([file]);
      const [index] = await sql`SELECT indisvalid AS valid, pg_get_indexdef(indexrelid) AS definition FROM pg_index WHERE indexrelid = 'table_sessions_table_closed_idx'::regclass`;
      expect(index?.valid).toBe(true);
      expect(index?.definition).toContain('(table_id, closed_at) INCLUDE (id)');
      expect(await migrate(sql, () => {}, { dir })).toEqual([]);
      expect(await history()).toEqual(rows);
    };
    await up();
    await sql.unsafe(down);
    expect(await sql`SELECT to_regclass('table_sessions_table_closed_idx') AS idx`).toEqual([{ idx: null }]);
    expect(await history()).toEqual(rows);
    await up();
  });

  it('普通迁移失败整批回滚（不在事务里的那份之前已提交的保留）', async () => {
    await resetPublicSchema(sql);
    const dir = await dirWith({
      '001_t.sql': 'CREATE TABLE t (id bigserial PRIMARY KEY, x int);',
      '002_idx.sql': '-- yuzu:no-transaction\nCREATE INDEX CONCURRENTLY IF NOT EXISTS t_x_idx ON t (x);\n',
      '003_a.sql': 'CREATE TABLE a (id int);',
      '004_bad.sql': 'CREATE TABLE b (id int); SELECT 1/0;',
    });
    await expect(migrate(sql, () => {}, { dir })).rejects.toThrow(/division by zero/);
    const versions = (await sql<{ version: string }[]>`SELECT version FROM schema_migrations ORDER BY version`).map((r) => r.version);
    expect(versions).toEqual(['001_t.sql', '002_idx.sql']);
    expect(await sql`SELECT to_regclass('a') AS a`).toEqual([{ a: null }]);
  });
});

describe('按编号数值排（FJ52 / JG23：1000 起四位号）', () => {
  // 每份迁移往 seq 里记一笔自己的名字，按 id 读出来就是真实的执行顺序
  const step = (name: string) => `INSERT INTO seq (name) VALUES ('${name}');`;
  const noTx = (name: string) => `-- yuzu:no-transaction\n${step(name)}\n`;

  it('990、993（不在事务里）、1000、1001（不在事务里）按数值执行；已应用的照旧认、不重跑', async () => {
    await resetPublicSchema(sql);
    await sql`CREATE TABLE seq (id bigserial PRIMARY KEY, name text NOT NULL)`;
    const files = {
      '1001_d.sql': noTx('1001_d'),
      '1000_c.sql': step('1000_c'),
      '993_b.sql': noTx('993_b'),
      '990_a.sql': step('990_a'),
    };
    // 先只有三位号的老库：按原来的方式应用过 990、993
    const old = await dirWith({ '990_a.sql': files['990_a.sql'], '993_b.sql': files['993_b.sql'] });
    expect(await migrate(sql, () => {}, { dir: old })).toEqual(['990_a.sql', '993_b.sql']);
    // 升级到有四位号的版本：只补跑 1000、1001，按数值排在 993 之后
    const dir = await dirWith(files);
    expect(await migrate(sql, () => {}, { dir })).toEqual(['1000_c.sql', '1001_d.sql']);
    expect(await migrate(sql, () => {}, { dir })).toEqual([]);
    expect((await sql<{ name: string }[]>`SELECT name FROM seq ORDER BY id`).map((r) => r.name)).toEqual(['990_a', '993_b', '1000_c', '1001_d']);
    // version 照旧存文件名
    const versions = (await sql<{ version: string }[]>`SELECT version FROM schema_migrations`).map((r) => r.version).sort();
    expect(versions).toEqual(['1000_c.sql', '1001_d.sql', '990_a.sql', '993_b.sql']);
  });

  it('新库一次跑完也是数值顺序', async () => {
    await resetPublicSchema(sql);
    await sql`CREATE TABLE seq (id bigserial PRIMARY KEY, name text NOT NULL)`;
    const dir = await dirWith({ '1001_d.sql': noTx('1001_d'), '1000_c.sql': step('1000_c'), '993_b.sql': noTx('993_b'), '990_a.sql': step('990_a'), '832_z.sql': step('832_z') });
    expect(await migrate(sql, () => {}, { dir })).toEqual(['832_z.sql', '990_a.sql', '993_b.sql', '1000_c.sql', '1001_d.sql']);
    expect((await sql<{ name: string }[]>`SELECT name FROM seq ORDER BY id`).map((r) => r.name)).toEqual(['832_z', '990_a', '993_b', '1000_c', '1001_d']);
  });

  it('目录里有不以编号开头的 .sql：不执行任何迁移，直接报错', async () => {
    await resetPublicSchema(sql);
    const dir = await dirWith({ '001_t.sql': 'CREATE TABLE t (id int);', 'extra.sql': 'CREATE TABLE e (id int);' });
    await expect(migrate(sql, () => {}, { dir })).rejects.toThrow('迁移文件名要以「编号_」开头');
    expect(await sql`SELECT to_regclass('t') AS t`).toEqual([{ t: null }]);
  });
});

describe('报表快照的语句上限', () => {
  it('默认每句 60 秒、只在这个事务里；传 null 不限；写法不对的拒绝', async () => {
    const show = (db: Sql) => db<{ v: string }[]>`SELECT current_setting('statement_timeout') AS v`.then((r) => r[0]!.v);
    expect(await readSnapshot(sql, (tx) => show(tx as unknown as Sql))).toBe('1min');
    expect(await readSnapshot(sql, (tx) => show(tx as unknown as Sql), { statementTimeout: null })).toBe('0');
    expect(await show(sql)).toBe('0');
    await expect(readSnapshot(sql, async () => 1, { statementTimeout: "1s'; DROP TABLE x; --" })).rejects.toThrow(/写法不对/);
  });
});
