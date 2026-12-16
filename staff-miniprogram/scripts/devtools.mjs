#!/usr/bin/env node
// 微信开发者工具 CLI 封装（docs/STAFF_MP.md 第 10 节）：
// 上传体验版/正式版时自动读取仓库根目录 package.json 的当前系统版本号（yuzu vX.Y.Z）与当前短 SHA，
// 确保微信侧小程序版本号始终与门店系统版本保持同步。
// 用法：
//   node staff-miniprogram/scripts/devtools.mjs open
//   node staff-miniprogram/scripts/devtools.mjs preview
//   node staff-miniprogram/scripts/devtools.mjs upload [--desc "自定义说明"]
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveSystemVersion } from './sync-version.mjs';

const DEFAULT_CLI = '/Applications/wechatwebdevtools.app/Contents/MacOS/cli';
const MAX_PACKAGE_BYTES = 2 * 1024 * 1024;

function dirBytes(dir) {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    total += entry.isDirectory() ? dirBytes(full) : statSync(full).size;
  }
  return total;
}

function readAppId(mpDir) {
  for (const file of ['project.private.config.json', 'project.config.json']) {
    const full = join(mpDir, file);
    if (!existsSync(full)) continue;
    try {
      const parsed = JSON.parse(readFileSync(full, 'utf8'));
      if (typeof parsed.appid === 'string' && parsed.appid.trim() && parsed.appid.trim() !== 'touristappid') {
        return { appid: parsed.appid.trim(), source: file };
      }
    } catch {
      // 忽略损坏配置，继续兜底
    }
  }
  return null;
}

function assertCleanEnv(mpDir) {
  const envSrc = readFileSync(join(mpDir, 'src/config/env.ts'), 'utf8');
  if (!/export\s+const\s+LAN_DEV_BASE\s*=\s*''\s*;/.test(envSrc)) {
    throw new Error('src/config/env.ts 中 LAN_DEV_BASE 必须为空字符串，禁止带着局域网地址预览或上传');
  }
  const bytes = dirBytes(join(mpDir, 'src'));
  if (bytes >= MAX_PACKAGE_BYTES) {
    throw new Error(`staff-miniprogram/src 体积 ${(bytes / 1024 / 1024).toFixed(2)} MB 已超过微信主包 2 MB 上限`);
  }
  return bytes;
}

function shortSha(rootDir) {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: rootDir, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function main() {
  const [cmd = 'preview', ...rest] = process.argv.slice(2);
  if (!['open', 'preview', 'upload'].includes(cmd)) {
    console.error('用法：node staff-miniprogram/scripts/devtools.mjs <open|preview|upload> [--desc "版本说明"]');
    process.exit(2);
  }
  const mpDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const rootDir = resolve(mpDir, '..');
  const cli = process.env.WECHAT_CLI || DEFAULT_CLI;
  if (!existsSync(cli)) {
    console.error(`✗ 未找到微信开发者工具 CLI：${cli}（可通过 WECHAT_CLI 指定路径）`);
    process.exit(1);
  }

  const version = resolveSystemVersion(readFileSync(join(rootDir, 'package.json'), 'utf8'));
  const sha = shortSha(rootDir);
  const bytes = assertCleanEnv(mpDir);

  if (cmd === 'preview' || cmd === 'upload') {
    const app = readAppId(mpDir);
    if (!app) {
      console.error(
        '✗ 未检测到真实 AppID（project.config.json 仅保留占位 touristappid）。请在微信开发者工具导入 staff-miniprogram/ 目录并填写真实 AppID（自动写入不进仓库的 project.private.config.json）。',
      );
      process.exit(1);
    }
  }

  const descIdx = rest.indexOf('--desc');
  const customDesc = descIdx >= 0 ? rest[descIdx + 1] : '';
  const desc = customDesc || `汤崎 WCP 同步系统 v${version} (${sha})`;

  console.log(`→ 微信开发者工具 ${cmd} · 系统版本 v${version} (${sha}) · 代码包 ${(bytes / 1024 / 1024).toFixed(2)} MB`);
  const args =
    cmd === 'open'
      ? ['open', '--project', mpDir]
      : cmd === 'preview'
        ? ['preview', '--project', mpDir]
        : ['upload', '--project', mpDir, '-v', version, '-d', desc];

  execFileSync(cli, args, { stdio: 'inherit' });
}

main();
