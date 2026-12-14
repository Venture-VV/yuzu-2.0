import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixture } from './merge-train-fixture';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import * as t from '../scripts/ci/merge-train.mjs';

describe('合并列车：编组、全量、到站', () => {
  it('两个 PR 改同一处：先上车的到站，后一个请下车并列出冲突的文件', async () => {
    const f = fixture();
    f.openPr(1, { 'src/app.js': 'export const lines = [\n  1,\n  22,\n  3,\n];\n' });
    f.openPr(2, { 'src/app.js': 'export const lines = [\n  1,\n  222,\n  3,\n];\n' });
    await t.runTrain(f.ctx);
    expect(f.ctx.history.map((h) => [h.outcome, h.prs])).toEqual([['landed', [1]]]);
    expect(f.show('src/app.js')).toContain('22,');
    expect(f.api.pr(2).state).toBe('open');
    expect(f.prs.get(2)!.labels).toEqual([]);
    const said = f.state.comments.find((c) => c.number === 2)!.body;
    expect(said).toContain('有冲突');
    expect(said).toContain('`src/app.js`');
    // 冲突没有留在列车的工作目录里
    expect(f.git(['status', '--porcelain'])).toBe('');
  });

  it('改到 .github/workflows/ 的 PR 列车不带（工作流令牌推不了），留言改用直接合并；别的照常到站', async () => {
    const f = fixture();
    f.openPr(1, { '.github/workflows/ci.yml': 'name: CI\n# 改了\n' });
    f.openPr(2, { 'src/b.js': 'export const b = 1;\n' });
    await t.runTrain(f.ctx);
    expect(f.ctx.history.map((h) => [h.outcome, h.prs])).toEqual([['landed', [2]]]);
    expect(f.show('.github/workflows/ci.yml')).toBe('name: CI');
    const said = f.state.comments.find((c) => c.number === 1)!.body;
    expect(said).toContain('.github/workflows/');
    expect(said).toContain('--direct');
    expect(f.prs.get(1)!.labels).toEqual([]);
  });

  it('PR 把列车要读写的文件换成符号链接：不带（不照着链接去读写工作目录以外的文件），别的照常到站', async () => {
    const f = fixture();
    f.write(f.folder, 'secret.txt', '运行机上的机密\n');
    /** 在 PR 的分支上再提交一个符号链接 */
    const link = (number: number, file: string) => {
      const pr = f.prs.get(number)!;
      f.raw(f.dev, 'checkout', '--quiet', '-B', pr.head.ref, pr.head.sha);
      rmSync(join(f.dev, file), { force: true });
      mkdirSync(dirname(join(f.dev, file)), { recursive: true });
      symlinkSync(join(f.folder, 'secret.txt'), join(f.dev, file));
      f.raw(f.dev, 'add', '-A');
      f.raw(f.dev, 'commit', '--quiet', '-m', `把 ${file} 换成符号链接`);
      const sha = f.raw(f.dev, 'rev-parse', 'HEAD');
      f.raw(f.dev, 'push', '--quiet', '--force', 'origin', `HEAD:refs/heads/${pr.head.ref}`, `HEAD:refs/pull/${number}/head`);
      pr.head = { ...pr.head, sha };
    };
    f.openPr(1, { 'src/a.js': 'export const a = 1;\n' });
    link(1, 'changelog.d/1.md');
    f.openPr(2, { 'src/b.js': 'export const b = 1;\n' });
    link(2, 'CHANGELOG.md');
    f.openPr(3, { 'src/c.js': 'export const c = 1;\n', 'changelog.d/3.md': '## 第三件\n\n- 丙\n' });
    await t.runTrain(f.ctx);
    expect(f.ctx.history.map((h) => [h.outcome, h.prs])).toEqual([['landed', [3]]]);
    expect(f.show('CHANGELOG.md')).toContain('## v1.2.4 · 第三件');
    expect(f.show('CHANGELOG.md')).not.toContain('机密');
    expect(readFileSync(join(f.folder, 'secret.txt'), 'utf8')).toBe('运行机上的机密\n');
    expect(f.has('src/a.js')).toBe(false);
    expect(f.has('src/b.js')).toBe(false);
    expect(f.state.comments.find((c) => c.number === 1)!.body).toContain('`changelog.d/1.md`');
    expect(f.state.comments.find((c) => c.number === 2)!.body).toContain('不是普通文件');
    expect(f.prs.get(1)!.labels).toEqual([]);
    expect(f.prs.get(2)!.labels).toEqual([]);
  });

  it('合进来以后版本号不合规矩：当成这一班没过，拆半找出那个 PR 请下车，不停整趟列车；别的照常到站', async () => {
    const f = fixture();
    f.openPr(1, { 'package.json': f.pkg('v9.0.0'), 'package-lock.json': f.lock('v9.0.0') });
    f.openPr(2, { 'src/b.js': 'export const b = 1;\n' });
    await t.runTrain(f.ctx);
    expect(f.ctx.history.map((h) => [h.outcome, h.prs])).toEqual([
      ['failed', [1, 2]],
      ['failed', [1]],
      ['landed', [2]],
    ]);
    expect(f.ciRuns()).toHaveLength(1);
    expect(f.state.comments.find((c) => c.number === 1)!.body).toContain('版本号不合规矩');
    expect(f.prs.get(1)!.labels).toEqual([]);
    expect(f.tags()).toEqual(['v1.2.3', 'v1.2.4']);
    expect(JSON.parse(f.show('package.json')).version).toBe('1.2.4');
  });

  it('分支拉出来以后 main 的工作流改过：GitHub 放行就照常带；以工作流文件为由拒绝，就请它把 main 合进来，其余的重新编组', async () => {
    const setup = () => {
      const f = fixture();
      f.openPr(1, { 'src/a.js': 'export const a = 1;\n' });
      f.directCommit('.github/workflows/ci.yml', 'name: CI\n# main 上改了\n');
      f.openPr(2, { 'src/b.js': 'export const b = 1;\n' });
      return f;
    };
    // GitHub 放行：两个都到站，工作流文件是 main 上的那一份
    const a = setup();
    await t.runTrain(a.ctx);
    expect(a.ctx.history.map((h) => [h.outcome, h.prs])).toEqual([['landed', [1, 2]]]);
    expect(a.show('.github/workflows/ci.yml')).toBe('name: CI\n# main 上改了');

    // GitHub 拒绝（远端用钩子模仿：train/ 分支上新来的合并提交，相对哪个父提交带着工作流文件的差异就不收）
    const b = setup();
    const hook = join(b.remote, 'hooks', 'pre-receive');
    mkdirSync(dirname(hook), { recursive: true });
    writeFileSync(
      hook,
      [
        '#!/bin/sh',
        'while read old new ref; do',
        '  case "$ref" in refs/heads/train/*) ;; *) continue ;; esac',
        '  for c in $(git rev-list "$new" --not --all); do',
        '    for p in $(git rev-list --parents -n 1 "$c" | cut -d\' \' -f2-); do',
        '      if ! git diff --quiet "$p" "$c" -- .github/workflows; then',
        '        echo "refusing to allow a GitHub App to create or update workflow .github/workflows/ci.yml without workflows permission" >&2',
        '        exit 1',
        '      fi',
        '    done',
        '  done',
        'done',
        '',
      ].join('\n'),
    );
    chmodSync(hook, 0o755);
    await t.runTrain(b.ctx);
    expect(b.ctx.history.map((h) => [h.outcome, h.prs])).toEqual([
      ['stale', [1, 2]],
      ['landed', [2]],
    ]);
    expect(b.has('src/a.js')).toBe(false);
    expect(b.has('src/b.js')).toBe(true);
    const said = b.state.comments.find((c) => c.number === 1)!.body;
    expect(said).toContain('工作流文件');
    expect(said).toContain('合进分支');
    expect(b.prs.get(1)!.labels).toEqual([]);
    expect(b.tags()).toEqual(['v1.2.3', 'v1.2.4']);
  });
});
