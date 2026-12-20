// 迁移清单（v0.7.25）：tests/helpers.ts 的 ALL_MIGRATIONS 是升级用例共用的唯一一份清单。
// 这里核对它与 src/server/migrations 里的文件一致（不缺、不多、没有改名），编号合规（三位，或从 1000 起的四位号）、按号的数值排好、
// 没有两个迁移用同一个号——
// 两条开发线各加迁移时撞了号（迁移号要先在 ROADMAP 第 7 节登记），在这里就会失败。不连数据库。

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { test } from './steps';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import { compareMigrationFiles, migrationNumberOf } from '../scripts/check-migrations.mjs';
import { sortMigrationFiles } from '../src/server/migrate';
import { ALL_MIGRATIONS, migrationsFrom } from './helpers';

const dir = fileURLToPath(new URL('../src/server/migrations/', import.meta.url));
const files = sortMigrationFiles(readdirSync(dir));
const testsDir = fileURLToPath(new URL('./', import.meta.url));

test('迁移清单', async ({ step }) => {
  await step('与迁移目录里的文件一致（不缺、不多、没有改名）', () => expect([...ALL_MIGRATIONS]).toEqual(files));

  await step('编号合规（三位，或从 1000 起的四位号）、按号的数值排好、没有两个迁移用同一个号', () => {
    const numbers: (number | null)[] = ALL_MIGRATIONS.map((f) => migrationNumberOf(f));
    expect(numbers).not.toContain(null);
    expect(new Set(numbers).size).toBe(numbers.length);
    expect([...(numbers as number[])].sort((a, b) => a - b)).toEqual(numbers);
    expect([...ALL_MIGRATIONS].sort(compareMigrationFiles)).toEqual([...ALL_MIGRATIONS]);
  });
  // 2026-12-17（#741）：第一个四位号 1000 进来，五个升级用例读目录再按文字排、拿文件名跟 193 比大小，1000 被排到 100 前面、跑进旧库。
  // 迁移的先后只按编号数值：用例里一律从 ALL_MIGRATIONS（或 migrationsBefore / migrationsFrom / migrationNo）取，不读目录再按文字排（docs/VERIFICATION.md 第 6 节）
  await step('用例里不按文字排迁移文件名', () => {
    const bad: string[] = [];
    for (const f of readdirSync(testsDir).filter((x) => x.endsWith('.ts'))) {
      const text = readFileSync(new URL(f, new URL('./', import.meta.url)), 'utf8');
      if (/readdir(?:Sync)?\(MIGRATIONS\)[^;\n]*\.sort\(\)/.test(text) || /\b[a-z]\s*[<>]=?\s*'\d{3}(?:_|')/.test(text)) bad.push(f);
    }
    expect(bad).toEqual([]);
  });
  await step('migrationsFrom：从给定的迁移（含）到最后一个；清单里没有的直接报错', () => {
    expect(migrationsFrom(ALL_MIGRATIONS.at(-1)!)).toEqual([ALL_MIGRATIONS.at(-1)]);
    expect(migrationsFrom('001_init.sql')).toEqual([...ALL_MIGRATIONS]);
    expect(() => migrationsFrom('999_nothing.sql')).toThrow('迁移清单里没有');
  });
});
