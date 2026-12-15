import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import { buildDigest, verifyCopy } from '../scripts/workspace/verify-build.mjs';

it('浏览器验收与下一轮构建重叠时，登录页、脚本、服务端和自检各自使用同一次构建', () => {
  const root = mkdtempSync(join(tmpdir(), 'verify-overlap-'));
  const dist = join(root, 'dist');
  const cache = join(root, 'cache');
  try {
    mkdirSync(cache);
    const inputs = ['client/index.html', 'client/assets/a.js', 'server/index.js', 'server/cli.js', 'server/migrations/1.sql'];
    for (const part of ['client/assets', 'server/migrations']) mkdirSync(join(dist, part), { recursive: true });
    for (const name of inputs) writeFileSync(join(dist, name), 'A');
    const digest = buildDigest(dist);
    const first = verifyCopy(dist, cache, digest);
    const second = verifyCopy(dist, cache, digest);
    first.close();
    expect(existsSync(first.app)).toBe(false);
    writeFileSync(join(dist, 'client/assets/a.js'), 'B');
    expect(() => verifyCopy(dist, cache, digest)).toThrow('内容有变化');
    rmSync(join(dist, 'client'), { recursive: true });
    expect(() => verifyCopy(dist, cache, digest)).toThrow();
    for (const name of ['server/index.js', 'server/cli.js']) writeFileSync(join(dist, name), 'B');
    for (const file of [join(second.client, 'index.html'), join(second.client, 'assets/a.js'), second.app, second.cli]) expect(readFileSync(file, 'utf8')).toBe('A');
    second.close();
    expect(readdirSync(cache)).toEqual([]);
    expect(readFileSync(join(dist, 'server/cli.js'), 'utf8')).toBe('B');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
