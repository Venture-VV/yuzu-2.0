import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { databaseCommands } from '../src/server/cli/database';
import { usage } from '../src/server/cli/arguments';

it('运维命令各有一条用法，问重建命令的用法不读取配置或操作数据库', async () => {
  const entry = await readFile(new URL('../src/server/cli.ts', import.meta.url), 'utf8');
  const offline = [...entry.matchAll(/^\s*case '([a-z][a-z-]+)':/gm)].map((match) => match[1]!);
  const commands = [...offline, ...databaseCommands.keys()];
  const listed = usage()
    .split('\n')
    .filter((line) => /^[a-z][a-z-]+$/.test(line));
  expect(listed).toContain('demo-reset');
  expect([...listed].sort()).toEqual(commands.sort());
  expect(new Set(listed).size).toBe(listed.length);
  for (const name of listed) expect(usage(name).split(/\s/, 1)[0]).toBe(name);
  expect(() => usage('no-such-command')).toThrow('未找到这条命令');

  // 不继承调用机器的连接参数，时区故意写错。加载门店配置就无法通过。
  const result = await promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/server/cli.ts', 'demo-reset', '--confirm', 'yuzu_test_help', '--help'], {
    env: { PATH: process.env.PATH, APP_ENV: 'test', APP_TIMEZONE: 'INVALID_timezone', DATABASE_URL: 'invalid' },
  });
  expect(result.stderr).toBe('');
  expect(result.stdout.trim()).toBe(usage('demo-reset'));
  expect(result.stdout).toContain('--confirm');
});
