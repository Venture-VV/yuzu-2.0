// 集成测试并行时的准备（见 tests/test-db.ts）：
//   · 建好每个进程的库（库名加 _w<进程编号>），升级测试直接用它；
//   · 重建模板库（库名加 _tpl）并迁移到最新，准备通用设置和员工，每个测试文件开始时从它整库复制。
// 单库模式（TEST_WORKERS=1 且未启用 TEST_DB_TEMPLATE）时什么都不做，测试照旧在 TEST_DATABASE_URL 那一个库里清库、迁移。

import postgres from 'postgres';
import { seedStore } from './store-fixture';
import { migrate } from '../src/server/migrate';
import { createSql } from '../src/server/db';
import { assertTestDbName, BASE_TEST_DB, dropDatabase, templateDbName, testDb, useTemplateDb, workerDbName } from './test-db';

export default async function setup() {
  const workers = Number(process.env.TEST_WORKERS) || 1;
  if (!useTemplateDb()) return;
  assertTestDbName(BASE_TEST_DB);
  const base = testDb.dbNameOf(BASE_TEST_DB);
  const tpl = templateDbName(base);
  const admin = postgres(BASE_TEST_DB, { max: 1, onnotice: () => {} });
  try {
    for (let i = 1; i <= workers; i++) {
      const name = workerDbName(base, i);
      const [found] = await admin<{ hit: number }[]>`SELECT 1 AS hit FROM pg_database WHERE datname = ${name}`;
      if (!found) await admin.unsafe(`CREATE DATABASE "${name}"`);
      // 上一轮升级用例留下的旧库快照（tests/test-db.ts 的 restoreOldSchema）：这一轮用到时会重建，先删掉不占地方
      await dropDatabase(admin, `${name}_old`);
    }
    await dropDatabase(admin, tpl);
    await admin.unsafe(`CREATE DATABASE "${tpl}"`);
  } finally {
    await admin.end({ timeout: 5 });
  }
  const sql = createSql(testDb.withDbName(BASE_TEST_DB, tpl), { max: 2 });
  try {
    await migrate(sql);
    if ((await migrate(sql)).length) throw new Error('模板的迁移没有一次执行完');
    await seedStore(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}
