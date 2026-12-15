// 重点观察：重复构建不得把旧版或损坏的资源带进客户端。独立小目录，真实压缩和解压，不接应用或数据库。
import { execFileSync } from 'node:child_process';
import { brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const script = resolve('scripts/compress-assets.mjs');
const dirs: string[] = [];
function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), 'yuzu-compression-'));
  dirs.push(cwd);
  const out = join(cwd, 'dist/client');
  const cache = join(cwd, '.cache/compression-v1');
  mkdirSync(out, { recursive: true });
  const asset = join(out, 'main.js');
  const run = (...args: string[]) => execFileSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', stdio: 'pipe' });
  return { cwd, cache, out, asset, run };
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

it('再次构建逐字节一致。内容有变则失效，同名旧缓存、压错内容与坏包都不能污染产物', () => {
  const { out, cache, asset, run } = fixture();
  const old = Buffer.from('const version = 1;\n'.repeat(5000));
  const current = Buffer.from('const version = 2;\n'.repeat(5000));
  const ocr = join(out, 'keep.traineddata.gz');
  writeFileSync(ocr, 'shipped');
  writeFileSync(asset, old);
  expect(run()).toContain('复用 0');
  const gz = readFileSync(asset + '.gz');
  const br = readFileSync(asset + '.br');
  rmSync(asset + '.gz');
  rmSync(asset + '.br');
  expect(run()).toContain('复用 1');
  expect(gz.equals(readFileSync(asset + '.gz'))).toBe(true);
  expect(br.equals(readFileSync(asset + '.br'))).toBe(true);
  const cachedBr = readdirSync(cache).find((p) => p.endsWith('.br'))!;
  writeFileSync(join(cache, cachedBr), Buffer.concat([br, Buffer.from('extra')]));
  expect(run()).toContain('复用 0');
  expect(readFileSync(asset + '.br').equals(br)).toBe(true);
  const previous = readdirSync(cache);
  expect(previous.length).toBe(2);
  writeFileSync(asset, current);
  expect(run()).toContain('复用 0');
  expect(readdirSync(cache)).toHaveLength(2);
  expect(readdirSync(cache).some((name) => previous.includes(name))).toBe(false);
  for (const name of readdirSync(cache)) writeFileSync(join(cache, name), name.endsWith('.gz') ? gzipSync(old) : Buffer.from('corrupt'));
  expect(run()).toContain('复用 0');
  expect(gunzipSync(readFileSync(asset + '.gz')).equals(current)).toBe(true);
  expect(brotliDecompressSync(readFileSync(asset + '.br')).equals(current)).toBe(true);
  expect(readFileSync(ocr, 'utf8')).toBe('shipped');
  expect(run()).toContain('复用 1');
});

it('自选目录不写缓存，缓存目录不可用也能正常构建。过小或删除的原文件不参与复用', () => {
  const { cwd, out, asset, run } = fixture();
  const source = 'a'.repeat(65536);
  writeFileSync(asset, source);
  run(out);
  expect(readdirSync(cwd)).toEqual(['dist']);
  writeFileSync(join(cwd, '.cache'), 'keep');
  run();
  expect(gunzipSync(readFileSync(asset + '.gz')).toString()).toBe(source);
  writeFileSync(asset, 'small');
  run();
  expect(readdirSync(out)).toEqual(['main.js']);
  expect(readFileSync(join(cwd, '.cache'), 'utf8')).toBe('keep');
});
