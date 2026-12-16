// 迁移按编号数值排、从 1000 起四位号（店主 2026-12-16，FJ52 / JG23）：不连数据库。
// 执行器（src/server/migrate.ts）按文件名开头编号的数值排，编号一样的再按文件名；三位号之间的先后和原来按文件名排完全一样。
// 检查脚本（scripts/check-migrations.mjs）管编号写法：三位号（已有的老号）或 1000–9999 的四位号；0999_、10000_ 这类拒绝。
// 两边各有一份比较函数（服务端代码不引用 scripts/），这里核对两边排出来一样。连库的执行顺序见 tests/migrate-no-tx.test.ts。

import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import { compareMigrationFiles as scriptCompare, MIGRATION_FILE, MIGRATION_NUMBER, migrationNameProblem, migrationNumberOf } from '../scripts/check-migrations.mjs';
// @ts-expect-error 同上
import { claimedMigrationNumbers, MIGRATION_NUMBER as PREFLIGHT_NUMBER, migrationNumbers } from '../scripts/evolve-preflight.mjs';
import { compareMigrationFiles, migrationNumber, sortMigrationFiles } from '../src/server/migrate';

const real = readdirSync(fileURLToPath(new URL('../src/server/migrations/', import.meta.url))).filter((f) => f.endsWith('.sql'));
const legacyNames = real.filter((f) => /^\d{3}_/.test(f));

describe('执行顺序', () => {
  it('四位号排在三位号之后：990、993、1000、1001', () => {
    expect(sortMigrationFiles(['1001_d.sql', '1000_c.sql', '993_b.sql', '990_a.sql', 'notes.txt'])).toEqual(['990_a.sql', '993_b.sql', '1000_c.sql', '1001_d.sql']);
    expect(sortMigrationFiles(['832_x.sql', '1000_c.sql'])).toEqual(['832_x.sql', '1000_c.sql']);
  });

  it('现有三位号之间的先后与原来按文件名排完全一样', () => {
    // 只比三位号：以后加了 1000_ 起的迁移，按字符串排它会跑到 101_ 前面，那正是这次要改掉的（Codex 审查 ae23bd8 P1）
    const legacy = legacyNames;
    expect(legacy.length).toBeGreaterThan(500);
    expect(sortMigrationFiles(legacy)).toEqual([...legacy].sort());
    // 模拟加了四位号以后：三位号的相对先后照旧，四位号都排在最后
    const withNew = sortMigrationFiles([...legacy, '1000_example.sql', '1001_example_validate.sql']);
    expect(withNew.filter((f) => legacy.includes(f))).toEqual([...legacy].sort());
    expect(withNew.slice(-2)).toEqual(['1000_example.sql', '1001_example_validate.sql']);
  });

  it('编号一样的再按文件名；前导零不改变数值', () => {
    expect(['005_b.sql', '005_a.sql'].sort(compareMigrationFiles)).toEqual(['005_a.sql', '005_b.sql']);
    expect(migrationNumber('001_init.sql')).toBe('1');
    expect(migrationNumber('000_zero.sql')).toBe('0');
    expect(migrationNumber('1000_c.sql')).toBe('1000');
  });

  it('开头不是「编号_」的 .sql 直接报错，不悄悄混进去执行', () => {
    expect(() => sortMigrationFiles(['001_init.sql', 'init.sql'])).toThrow('迁移文件名要以「编号_」开头');
  });

  it('执行器与检查脚本排出来的顺序一样', () => {
    const sample = [...real, '1000_c.sql', '1001_d.sql', '1001_a.sql', '9999_last.sql', '1010_x.sql'].reverse();
    expect([...sample].sort(scriptCompare)).toEqual([...sample].sort(compareMigrationFiles));
  });
});

describe('编号写法（check-migrations）', () => {
  it('放行：现有三位号、1000–9999 的四位号', () => {
    for (const f of ['001_init.sql', '993_room_terminal_device_validate.sql', '1000_room_price.sql', '1001_a_validate.sql', '9999_x.sql']) {
      expect(MIGRATION_FILE.test(f), f).toBe(true);
      // 已有清单只取三位号：以后真加了 1000_ 起的迁移，这里的样例名不会因撞号失败
      expect(migrationNameProblem(f, legacyNames), f).toBeNull();
    }
    expect(migrationNumberOf('1000_room_price.sql')).toBe(1000);
    expect(migrationNumberOf('001_init.sql')).toBe(1);
  });

  it('拒绝：四位以 0 开头、五位、两位、没编号、短名不合规', () => {
    for (const f of ['0999_x.sql', '01000_x.sql', '10000_x.sql', '99_x.sql', 'x.sql', '1000-x.sql', '1000_Room.sql', '1000_.sql', '1000_x.SQL']) {
      expect(MIGRATION_FILE.test(f), f).toBe(false);
      expect(migrationNameProblem(f, real), f).toMatch(/从 1000 起的四位号/);
    }
  });

  it('拒绝：和已有迁移同一个编号', () => {
    expect(migrationNameProblem('993_other.sql', real)).toMatch(/编号 993 已被 993_room_terminal_device_validate\.sql 用了/);
    expect(migrationNameProblem('1000_b.sql', ['1000_a.sql', '1000_b.sql'])).toMatch(/编号 1000 已被 1000_a\.sql 用了/);
    expect(migrationNameProblem('1000_a.sql', ['1000_a.sql'])).toBeNull();
  });
});

describe('#384 占号与新增迁移（evolve-preflight）', () => {
  it('编号规则与 check-migrations 是同一条', () => expect(PREFLIGHT_NUMBER).toBe(MIGRATION_NUMBER));

  it('认四位号的占号、跨段的范围与放回', () => {
    const claimed: Set<number> = claimedMigrationNumbers([{ body: '占 `998`–`1002`，另占 `1005`' }, { body: '放回 `1000`' }, { body: '占 `0999` 占 `10000`' }]);
    expect([...claimed].sort((a, b) => a - b)).toEqual([998, 999, 1001, 1002, 1005]);
  });

  it('认四位号的新增迁移，不认 0999_、10000_', () => {
    const dir = 'src/server/migrations/';
    expect(migrationNumbers([`${dir}1000_c.sql`, `${dir}993_b.sql`, `${dir}0999_x.sql`, `${dir}10000_x.sql`])).toEqual([
      { path: `${dir}1000_c.sql`, num: 1000 },
      { path: `${dir}993_b.sql`, num: 993 },
    ]);
  });
});
