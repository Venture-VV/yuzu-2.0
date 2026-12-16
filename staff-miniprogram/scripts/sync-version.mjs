#!/usr/bin/env node
// 员工小程序版本号同步系统版本（店主 2026-12-16，docs/STAFF_MP.md 第 7 节）：
// 读取仓库根目录 package.json 的当前系统版本号（如 8.5.3），同步写入 staff-miniprogram/package.json 与 package-lock.json。
// 用法：
//   node staff-miniprogram/scripts/sync-version.mjs          # 同步写入
//   node staff-miniprogram/scripts/sync-version.mjs --check  # 仅核对是否与系统版本一致（不一致退出 1）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SEMVER_RE = /^\d+\.\d+\.\d+$/;

export function resolveSystemVersion(rootPkgRaw) {
  const pkg = JSON.parse(rootPkgRaw);
  const version = typeof pkg.version === 'string' ? pkg.version.trim() : '';
  if (!SEMVER_RE.test(version)) {
    throw new Error(`根 package.json 版本号格式无效：${JSON.stringify(pkg.version)}`);
  }
  return version;
}

export function applyVersionToJson(raw, nextVersion, { lockfile = false } = {}) {
  const data = JSON.parse(raw);
  data.version = nextVersion;
  if (lockfile && data.packages && typeof data.packages === 'object' && data.packages[''] && typeof data.packages[''] === 'object') {
    data.packages[''].version = nextVersion;
  }
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function syncStaffMpVersion({ rootDir, checkOnly = false }) {
  const rootPkgPath = resolve(rootDir, 'package.json');
  const mpPkgPath = resolve(rootDir, 'staff-miniprogram/package.json');
  const mpLockPath = resolve(rootDir, 'staff-miniprogram/package-lock.json');

  const systemVersion = resolveSystemVersion(readFileSync(rootPkgPath, 'utf8'));
  const curPkgRaw = readFileSync(mpPkgPath, 'utf8');
  const curLockRaw = readFileSync(mpLockPath, 'utf8');
  const nextPkgRaw = applyVersionToJson(curPkgRaw, systemVersion, { lockfile: false });
  const nextLockRaw = applyVersionToJson(curLockRaw, systemVersion, { lockfile: true });

  const pkgChanged = curPkgRaw !== nextPkgRaw;
  const lockChanged = curLockRaw !== nextLockRaw;
  if (!checkOnly) {
    if (pkgChanged) writeFileSync(mpPkgPath, nextPkgRaw, 'utf8');
    if (lockChanged) writeFileSync(mpLockPath, nextLockRaw, 'utf8');
  }
  return { systemVersion, changed: pkgChanged || lockChanged, pkgChanged, lockChanged };
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  const checkOnly = process.argv.includes('--check');
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const res = syncStaffMpVersion({ rootDir, checkOnly });
  if (checkOnly && res.changed) {
    console.error(`✗ 员工小程序版本号未同步至当前系统版本 ${res.systemVersion}，请执行：npm run version:sync`);
    process.exit(1);
  }
  console.log(
    res.changed
      ? `✓ 员工小程序版本号已同步至系统版本 v${res.systemVersion}`
      : `✓ 员工小程序版本号已与系统版本一致：v${res.systemVersion}`,
  );
}
