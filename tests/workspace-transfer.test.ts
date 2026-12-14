import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';

it('两份独立检出重算交接，离线包只有主线和正式标签，不带本地旁支与工作文件', async () => {
  const root = mkdtempSync(join(tmpdir(), 'yuzu-transfer-'));
  try {
    const local = join(root, 'local'),
      copy = join(root, 'copy'),
      out = join(root, 'new kit');
    mkdirSync(local);
    const exec = (cwd: string, exe: string, ...args: string[]) => execFileSync(exe, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const git = (...args: string[]) => exec(local, 'git', ...args);
    const cli = (cwd: string, ...args: string[]) => exec(cwd, process.execPath, 'scripts/yuzu.mjs', ...args);
    git('init', '--quiet', '-b', 'main');
    git('config', 'user.email', 'fixture@example.test');
    git('config', 'user.name', 'Fixture');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'tag.gpgsign', 'false');
    git('remote', 'add', 'origin', 'https://github.com/tiebanyinshi/yuzu-2.0.git');
    for (const rel of ['yuzu.mjs', 'evolve-preflight.mjs', 'merge-pr.mjs', 'workspace/probe.mjs', 'workspace/source.mjs']) {
      const dest = join(local, 'scripts', rel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(new URL('../scripts/' + rel, import.meta.url), dest);
    }
    writeFileSync(join(local, 'package.json'), '{"version":"1.0.0","engines":{"node":">=22"}}\n');
    writeFileSync(join(local, 'package-lock.json'), '{"packages":{}}\n');
    writeFileSync(join(local, '.gitignore'), 'local-only\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    git('tag', '-a', 'v1.0.0', '-m', 'fixture');
    git('branch', 'unpublished');
    git('tag', 'v0.1.0');
    const base = git('rev-parse', 'HEAD');
    writeFileSync(join(local, '更改 文件.txt'), 'test');
    expect(() => cli(local, 'handoff', base)).toThrow();
    git('add', '.');
    git('commit', '-qm', 'update');
    const head = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', head);
    writeFileSync(join(local, 'local-only'), 'untracked');
    expect(cli(local, 'status')).toContain('独立工作树');
    const transfer = join(root, 'handoff.json');
    writeFileSync(transfer, cli(local, 'handoff', base));
    const receipt = JSON.parse(readFileSync(transfer, 'utf8'));
    expect(receipt.files).toEqual(['更改 文件.txt']);
    expect(receipt.head).toBe(head);
    const kit = JSON.parse(cli(local, 'pack', out));
    expect(kit).toMatchObject({ tag: 'v1.0.0', taggedCommit: base, commit: head });
    expect(() => cli(local, 'pack', out)).toThrow();
    const bundle = join(out, 'yuzu.bundle');
    expect(
      git('bundle', 'list-heads', bundle)
        .split('\n')
        .map((s) => s.split(' ')[1])
        .sort(),
    ).toEqual(['refs/heads/main', 'refs/tags/v1.0.0']);
    exec(root, 'git', 'clone', '-q', '-b', 'main', bundle, copy);
    expect(exec(copy, 'git', 'rev-parse', 'HEAD')).toBe(head);
    expect(() => readFileSync(join(copy, 'local-only'))).toThrow();
    expect(JSON.parse(cli(copy, 'check', base, transfer))).toEqual({ head, base, match: true, files: 1 });
    expect(() => cli(copy, 'check', head, transfer)).toThrow();
    writeFileSync(transfer, JSON.stringify({ ...receipt, files: [] }));
    expect(() => cli(copy, 'check', base, transfer)).toThrow();
    expect(() => cli(copy, 'pack', join(root, 'untrusted'))).toThrow();

    // 云端分支合入新版 main 时，正式标签在第二父线上。未发布版本不能借用旧标签打包。
    writeFileSync(join(local, 'package.json'), '{"version":"1.0.1","engines":{"node":">=22"}}\n');
    git('commit', '-qam', 'release');
    const release = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', release);
    expect(() => cli(local, 'pack', join(root, 'missing-tag'))).toThrow();
    git('tag', '-a', 'v1.0.1', '-m', 'release');
    git('checkout', '-q', 'unpublished');
    git('commit', '--allow-empty', '-qm', 'work');
    git('merge', '-q', '--no-edit', 'main');
    expect(JSON.parse(cli(local, 'status', '--json'))).toMatchObject({ version: '1.0.1', tag: 'v1.0.1', taggedCommit: release });
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});
