// 出单机配置表（店主 2026-12-19，#874、#977；docs/HARDWARE.md 第 4.2 节，@shared/printer-config、printer-config-import.ts）：
//   · 迁移 1094–1096 的回滚脚本能把两条操作类型约束与两处注释退回去；
// 全部是合成数据：IP、MAC、编号都是编的。

import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import { setup, type TestContext } from './helpers';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx?.close();
});

// 放在最前面：导过一次就有 device_config 的操作编号，回滚脚本会照规矩中止
test('迁移 1094–1096 的回滚脚本能退回去', async () => {
  const down = (f: string) => readFileSync(new URL(`../docs/rollback/${f}.down.sql`, import.meta.url), 'utf8');
  const undo = new Error('演练完退回');
  await expect(
    ctx.sql.begin(async (tx) => {
      const checkOf = async (t: string) => (await tx<{ def: string }[]>`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = ${`${t}_op_type_check`}`)[0]!.def;
      const guests = async () => (await tx<{ x: string }[]>`SELECT obj_description('space_usage_guests'::regclass) AS x`)[0]!.x;
      const options = async () =>
        (
          await tx<{ x: string }[]>`
            SELECT col_description('devices'::regclass, attnum) AS x FROM pg_attribute WHERE attrelid = 'devices'::regclass AND attname = 'options'`
        )[0]!.x;
      for (const t of ['idempotency_keys', 'op_fences']) expect(await checkOf(t)).toContain("'device_config'");
      expect(await guests()).toContain('棋牌房、轰趴房登记的客人，不挂房费');
      expect(await options()).toContain('网卡 MAC');
      await tx.unsafe(down('1096_usage_guests_comment'));
      await tx.unsafe(down('1095_device_config_op_validate'));
      await tx.unsafe(down('1094_device_config_op'));
      for (const t of ['idempotency_keys', 'op_fences']) {
        const def = await checkOf(t);
        expect(def).not.toContain("'device_config'");
        for (const kept of ['request_stop', 'space_import']) expect(def).toContain(`'${kept}'`);
      }
      expect(await guests()).not.toContain('棋牌房、轰趴房登记的客人，不挂房费');
      expect(await options()).toBe('纸宽、标签语言与尺寸（打印机、标签机）');
      expect((await tx`SELECT 1 FROM schema_migrations WHERE version LIKE '1094%' OR version LIKE '1095%' OR version LIKE '1096%'`).length).toBe(0);
      throw undo;
    }),
  ).rejects.toBe(undo);
});
