// 重点观察：备份分组读表后，逐表内容、表序、总指纹和两代算法的差异均须与旧格式兼容。
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import type { Tx } from '../src/server/db';
import { FINGERPRINT_ALGORITHM, FINGERPRINT_ALGORITHM_V1, fingerprintIn } from '../src/server/ops/fingerprint';
import { setup } from './helpers';

it('分组指纹等于独立逐表计算。引用符、中文、空值、重复行、空表和两代附件算法都覆盖', async () => {
  const ctx = await setup();
  try {
    await ctx.sql`CREATE TABLE public."小票""对照" (n int, t text, stamp timestamptz)`;
    await ctx.sql`INSERT INTO public."小票""对照" VALUES (2, null, now()), (1, 'A', null), (1, 'A', null)`;
    await ctx.sql`CREATE TABLE public."Empty table" (id int)`;
    await ctx.sql.begin('isolation level repeatable read read only', async (tx) => {
      const all = await tx<{ name: string }[]>`SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename COLLATE "C"`;
      expect(all.length).toBeGreaterThan(32);
      for (const algorithm of [FINGERPRINT_ALGORITHM_V1, FINGERPRINT_ALGORITHM] as const) {
        let queries = 0;
        const counted = new Proxy(tx, {
          get(target, key) {
            if (key === 'unsafe')
              return (...args: Parameters<Tx['unsafe']>) => {
                queries++;
                return target.unsafe(...args);
              };
            return Reflect.get(target, key);
          },
        });
        const actual = await fingerprintIn(counted, algorithm);
        const expected = [];
        for (const { name } of all) {
          const v2 = algorithm === FINGERPRINT_ALGORITHM;
          if (v2 && name === 'blob_manifests') continue;
          const columns = v2 && name === 'blob_objects' ? 'ROW(t.id,t.domain,t.key,t.sha256,t.size_bytes,t.created_at)' : 't';
          const rows = await tx.unsafe<{ h: string }[]>(`SELECT md5(${columns}::text) AS h FROM public."${name.replaceAll('"', '""')}" t`);
          const digest = createHash('md5')
            .update(
              rows
                .map((r) => r.h)
                .sort()
                .join(''),
            )
            .digest('hex');
          expected.push({ name, rows: rows.length, digest });
        }
        const digest = createHash('sha256')
          .update(expected.map((t) => [t.name, t.rows, t.digest].join('\t') + '\n').join(''))
          .digest('hex');
        expect(actual).toEqual({ algorithm, digest, tables: expected });
        expect(actual.tables.find((t) => t.name === '小票"对照')?.rows).toBe(3);
        expect(actual.tables.find((t) => t.name === 'Empty table')?.rows).toBe(0);
        expect(queries).toBeLessThanOrEqual(Math.ceil(expected.length / 16));
      }
    });
  } finally {
    await ctx.close();
  }
});
