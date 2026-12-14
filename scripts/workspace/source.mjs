// 交接只携带可重算的源码事实。对方发来的内容不传给 Git，也不作为 CI、授权或验收结论。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { lockMismatches, nodeSatisfies, REPO } from '../evolve-preflight.mjs';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export function officialOrigin(origin) {
  return ['https://github.com/', 'git@github.com:', 'ssh://git@github.com/'].some((prefix) => origin === prefix + REPO || origin === prefix + REPO + '.git');
}
function installed() {
  try {
    const read = (path) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
    return existsSync(join(ROOT, 'node_modules/vitest/vitest.mjs')) && !lockMismatches(read('package-lock.json'), read('node_modules/.package-lock.json')).length;
  } catch {
    return false;
  }
}
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trimEnd();
}
function maybe(...args) {
  try {
    return git(...args);
  } catch {
    return null;
  }
}
export function revision(ref) {
  if (!ref || ref.startsWith('-')) throw new Error('缺少有效的 Git 引用');
  return git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}');
}

export function status() {
  const commit = revision('HEAD');
  const upstream = maybe('rev-parse', '--verify', 'refs/remotes/origin/main^{commit}');
  const pkg = JSON.parse(git('show', commit + ':package.json'));
  // 开发分支合入 main 后，新标签常在第二父线上。未发布时仍展示最近祖先供定位，但不允许冒用它打包。
  const expected = 'v' + pkg.version;
  const tagged = maybe('rev-parse', '--verify', 'refs/tags/' + expected + '^{commit}');
  const tag = tagged && maybe('merge-base', '--is-ancestor', tagged, commit) !== null ? expected : maybe('describe', '--tags', '--first-parent', '--abbrev=0', '--match', 'v[0-9]*', commit);
  const dirty = Boolean(git('status', '--porcelain', '--untracked-files=normal'));
  return {
    repository: REPO,
    officialOrigin: officialOrigin(maybe('remote', 'get-url', 'origin')),
    node: process.versions.node,
    nodeOk: nodeSatisfies(pkg.engines?.node, process.versions.node).ok,
    branch: maybe('symbolic-ref', '--short', '-q', 'HEAD'),
    commit,
    upstream,
    dirty,
    version: pkg.version,
    tag,
    taggedCommit: tag && revision('refs/tags/' + tag),
    dependencies: installed(),
  };
}

export function handoff(ref) {
  const head = revision('HEAD');
  const base = revision(ref);
  if (git('status', '--porcelain', '--untracked-files=normal')) throw new Error('工作树有未提交内容。请先提交，交接文件写到仓库外。');
  const fork = git('merge-base', base, head);
  const files = git('diff', '--name-only', '--no-renames', '-z', fork, head).split('\0').filter(Boolean);
  const snapshot = {
    schema: 1,
    repository: REPO,
    base,
    fork,
    head,
    tree: git('rev-parse', head + '^{tree}'),
    version: JSON.parse(git('show', head + ':package.json')).version,
    lockSha256: digest(execFileSync('git', ['show', head + ':package-lock.json'], { cwd: ROOT, maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })),
    files,
  };
  if (revision('HEAD') !== head || revision(ref) !== base || git('status', '--porcelain', '--untracked-files=normal')) throw new Error('读取途中提交改变，请重试');
  return snapshot;
}

export function compareHandoff(expected, received) {
  if (!isDeepStrictEqual(expected, received)) throw new Error('交接不一致。请核对基线、目标提交、变更清单和依赖锁。');
  return { match: true, head: expected.head, base: expected.base, files: expected.files.length };
}

export async function portable(destination) {
  const s = status();
  if (!s.officialOrigin || s.dirty || s.branch !== 'main' || s.commit !== s.upstream || s.tag !== 'v' + s.version || !/^v\d+\.\d+\.\d+$/.test(s.tag))
    throw new Error('只从官方仓库中干净、与 origin/main 一致且包版本有正式标签的 main 导出。先核对远端。');
  if (git('rev-parse', '--is-shallow-repository') !== 'false') throw new Error('浅克隆不含完整历史，请先补全。');
  const tagRef = 'refs/tags/' + s.tag;
  const tagObject = git('rev-parse', '--verify', tagRef);
  const out = resolve(destination);
  if (existsSync(out)) throw new Error('输出目录已存在，请选一个新目录。');
  const tmp = mkdtempSync(join(dirname(out), '.yuzu-'));
  try {
    const bundle = join(tmp, 'yuzu.bundle');
    // 只选主线及最近的正式标签。旁支、工作区文件、凭据和本机配置不参与打包。
    git('bundle', 'create', bundle, 'refs/heads/main', tagRef);
    git('bundle', 'verify', bundle);
    if (
      git('bundle', 'list-heads', bundle, 'refs/heads/main') !== s.commit + ' refs/heads/main' ||
      git('bundle', 'list-heads', bundle, tagRef) !== tagObject + ' ' + tagRef ||
      revision('refs/heads/main') !== s.commit ||
      revision('refs/remotes/origin/main') !== s.commit ||
      revision(tagRef) !== s.taggedCommit ||
      git('rev-parse', '--verify', tagRef) !== tagObject
    )
      throw new Error('打包期间引用改变，请重试。');
    const hash = createHash('sha256');
    for await (const block of createReadStream(bundle)) hash.update(block);
    const sha256 = hash.digest('hex');
    const manifest = { repository: REPO, commit: s.commit, tag: s.tag, taggedCommit: s.taggedCommit, tagObject, sha256 };
    writeFileSync(join(tmp, 'SHA256SUMS'), sha256 + '  yuzu.bundle\n');
    writeFileSync(join(tmp, 'source.json'), JSON.stringify(manifest, null, 2) + '\n');
    writeFileSync(
      join(tmp, 'README.md'),
      [
        '# 柚子系统 · 离线源码',
        '',
        '先用独立渠道核对 SHA-256 和提交。此包只含 Git 主线历史和最近正式标签。',
        '',
        '    shasum -a 256 -c SHA256SUMS',
        '    git clone -b main yuzu.bundle yuzu',
        '    cd yuzu',
        '    git rev-parse HEAD',
        '    node scripts/yuzu.mjs status',
        '',
        '期望提交 ' + s.commit,
        '',
        '部署另需依赖、数据库和已批准的正式版本。第一次联网协作时执行 git remote set-url origin https://github.com/' + REPO + '.git，再 git fetch --tags origin。',
        '',
      ].join('\n'),
    );
    if (existsSync(out)) throw new Error('目标目录已出现，请重试。');
    renameSync(tmp, out);
    return manifest;
  } finally {
    rmSync(tmp, { force: true, recursive: true });
  }
}
