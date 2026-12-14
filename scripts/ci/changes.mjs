// 测试计划、可靠性清单和审查档位共用。路径只从 NUL 分隔的清单读，不拆带引号的补丁标题。
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const DIFF = ['diff', '-U0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--submodule=short'];

function tracked(git, range) {
  // 关闭重命名折叠，移出高风险目录也要检查删除前的路径与内容。
  let output;
  try {
    output = git([...DIFF, '--numstat', '-z', '--patch', ...range, '--']);
  } catch (e) {
    if (e.code !== 'ENOBUFS') throw e;
    // 整批超过缓冲上限时，保留文件清单并按原有单文件上限读取。
    output = git(['diff', '--numstat', '--no-ext-diff', '--no-textconv', '--no-renames', '-z', ...range, '--']) + '\0';
  }
  if (!output) return [];
  const end = output.indexOf('\0\0');
  if (end < 1) throw new Error('Git 文件清单不完整');
  const entries = output.slice(0, end).split('\0');
  const patches = output.slice(end + 2).split(/^(?=diff --git )/m);
  const paired = entries.length === patches.length && patches.every((p) => p.startsWith('diff --git '));
  return entries.map((row, i) => {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(row);
    if (!match || match[3].includes('\uFFFD')) throw new Error('无法完整读取 Git 路径');
    const [, a, d, path] = match;
    // 普通文件变成链接时，Git 给一行统计、两段补丁。无法一一配对时按字面路径重取，不能漏查。
    const patch = paired ? patches[i] : git(['--literal-pathspecs', ...DIFF, ...range, '--', path]);
    if (!patch) throw new Error('文件内容与清单不一致，请重新运行');
    return { path, additions: a === '-' ? 0 : Number(a), deletions: d === '-' ? 0 : Number(d), patch };
  });
}

/** 传 head 就只看两个提交，否则连同暂存、未暂存和未跟踪的文件一起看。拿不到差异时停止。 */
export function changesSince(base, head, root = ROOT) {
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const commit = (ref) => git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
  const target = commit(head || 'HEAD');
  const fork = git(['merge-base', commit(base), target]).trim();
  const files = tracked(git, head ? [fork, target] : [fork]);
  if (!head) {
    const byPath = new Map(files.map((f) => [f.path, f]));
    const other = git(['ls-files', '--others', '--exclude-standard', '-z']);
    for (const path of other.split('\0').filter(Boolean)) {
      const abs = resolve(root, path);
      const st = lstatSync(abs);
      if (!st.isFile() && !st.isSymbolicLink()) throw new Error('请先处理未跟踪的特殊文件或嵌套仓库');
      const text = st.isSymbolicLink() ? readlinkSync(abs) : readFileSync(abs, 'utf8');
      const previous = byPath.get(path);
      const patch = text.replace(/^/gm, '+');
      // 已从索引删除又在原路径重建时，删除与新增两部分都要检查。
      if (previous) {
        previous.patch += '\n@@ -0,0 +1,' + text.split('\n').length + ' @@\n' + patch;
        previous.additions += text.split('\n').length;
      } else files.push({ path, additions: text.split('\n').length, deletions: 0, patch, untracked: true });
    }
  }
  return { fork, target, files };
}

export function collectFiles(base, head, root) {
  return changesSince(base, head, root).files;
}
