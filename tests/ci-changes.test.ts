// 同一份真实 Git 记录给测试计划、清单和审查档位。检验路径、补丁与行数逐项对应。
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
// @ts-expect-error 纯 Node 脚本
import { collectFiles } from '../scripts/review-tier.mjs';
// @ts-expect-error 纯 Node 脚本
import { collectChanges } from '../scripts/reliability.mjs';

type File = { path: string; patch: string; additions: number; deletions: number; untracked?: boolean };

it('大改动一次读取。保留中文、空格、制表符、换行与 Git 通配符，移动文件检查两端', () => {
  const root = mkdtempSync(join(tmpdir(), 'yuzu-diff-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=tests@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const write = (path: string, data: string) => writeFileSync(join(root, path), data);
  try {
    git('init', '-q', '-b', 'main');
    mkdirSync(join(root, 'src'));
    write('src/a.ts', 'before\n');
    write('src/vanish.ts', 'old\n');
    write('src/moved.ts', 'single\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    const base = git('rev-parse', 'HEAD');
    const weird = process.platform === 'win32' ? 'src/有 空格.ts' : 'src/有 空格\t换\n行.ts';
    write('src/a.ts', 'after\ndiff --git a/fake b/fake\n');
    write('src/[a].ts', 'literal\n');
    write(weird, '中文\n');
    write('bin.dat', '\0\0' + 'abc');
    write('empty', '');
    renameSync(join(root, 'src/moved.ts'), join(root, 'moved.ts'));
    git('rm', 'src/vanish.ts');
    git('add', '.');
    git('commit', '-qm', 'candidate');
    const head = git('rev-parse', 'HEAD');
    const files = collectFiles(base, head, root) as File[];
    const rows = collectChanges(base, head, root) as File[];
    expect(files.map((f) => [f.path, f.patch])).toEqual(rows.map((f) => [f.path, f.patch]));
    expect(files.map((f) => f.path).sort()).toEqual(['src/a.ts', 'src/moved.ts', 'src/vanish.ts', 'moved.ts', 'bin.dat', 'empty', weird, 'src/[a].ts'].sort());
    for (const f of files) {
      const expected = git('--literal-pathspecs', 'diff', '-U0', '--no-renames', base, head, '--', f.path);
      expect(f.patch.trim(), f.path).toBe(expected);
    }
    expect(files.find((f) => f.path === 'src/a.ts')).toMatchObject({ additions: 2, deletions: 1 });
    expect(files.find((f) => f.path === 'bin.dat')).toMatchObject({ additions: 0, deletions: 0 });
    expect(collectFiles(head, head, root)).toEqual([]);
    expect(() => collectChanges('missing-ref', head, root)).toThrow();
    expect(() => collectFiles(base, 'missing-ref', root)).toThrow();
    write('new file.ts', 'untracked\n');
    write('src/a.ts', 'unstaged\n');
    write('staged.ts', 'staged\n');
    git('add', 'staged.ts');
    const local = collectChanges(head, null, root) as File[];
    expect(local.map((f) => f.path).sort()).toEqual(['new file.ts', 'src/a.ts', 'staged.ts']);
    expect(local.find((f) => f.untracked)?.patch).toContain('+untracked');
    expect(collectFiles(base, head, root)).toEqual(files);
    git('rm', '--cached', 'moved.ts');
    write('moved.ts', 'new content');
    const replaced = (collectFiles(head, null, root) as File[]).filter((f) => f.path === 'moved.ts');
    expect(replaced).toHaveLength(1);
    expect(replaced[0]?.patch).toContain('-single');
    expect(replaced[0]?.patch).toContain('+new content');
    if (process.platform !== 'win32') {
      symlinkSync('src/a.ts', join(root, 'link'));
      const link = (collectChanges(head, null, root) as File[]).find((f) => f.path === 'link');
      expect(link?.patch).toBe('+src/a.ts');
      rmSync(join(root, 'src/a.ts'));
      symlinkSync('vanish.ts', join(root, 'src/a.ts'));
      const changed = (collectFiles(head, null, root) as File[]).find((f) => f.path === 'src/a.ts');
      expect(changed?.patch).toContain('-after');
      expect(changed?.patch).toContain('+vanish.ts');
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
