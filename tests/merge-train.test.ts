// 规则与工作流。真实 Git 编组、冲突、并发和版本记录用例在同目录 merge-train-*.test.ts，可由不同 worker 同时执行。
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { test } from './steps';
import { fixture, folders, REPO } from './merge-train-fixture';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import * as t from '../scripts/ci/merge-train.mjs';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import { classifyFront } from '../scripts/check-line-scope.mjs';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import { classifyFile } from '../scripts/plan-rules.mjs';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import { isReleaseWorthyFile } from '../scripts/ci/next-release.mjs';

describe('合并列车：规则', () => {
  const pr = (over: Record<string, unknown> = {}) => ({
    number: 7,
    state: 'open',
    merged: false,
    draft: false,
    base: { ref: 'main' },
    head: { sha: 'a'.repeat(40), ref: 'claude/x', repo: { full_name: REPO } },
    ...over,
  });
  const green = [{ name: 'CI 结论（按改动挑选）', status: 'completed', conclusion: 'success', started_at: '1' }];

  test('编组顺序、准入和全量结论', async ({ step }) => {
    await step('排队：插队的在前，其余按加标签的先后，同时的按 PR 号', () => {
      const q = [
        { number: 5, labeledAt: '2026-12-10T02:00:00Z' },
        { number: 9, labeledAt: '2026-12-10T01:00:00Z' },
        { number: 3, labeledAt: '2026-12-10T03:00:00Z', priority: true },
        { number: 4, labeledAt: '2026-12-10T01:00:00Z' },
      ];
      expect(t.orderQueue(q).map((x: { number: number }) => x.number)).toEqual([3, 4, 9, 5]);
    });

    await step('上车条件：开着、不是草稿、往 main、本仓库的分支、最后一个提交上非草稿的「CI 结论」通过', () => {
      expect(t.boardingBlockers({ pr: pr(), checkRuns: green, repo: REPO })).toEqual([]);
      const why = (over: Record<string, unknown>, runs: unknown[] = green) => t.boardingBlockers({ pr: pr(over), checkRuns: runs, repo: REPO }).join('｜');
      expect(why({ draft: true })).toContain('草稿');
      expect(why({ state: 'closed' })).toContain('不是开着的');
      expect(why({ base: { ref: 'release' } })).toContain('列车只开往 main');
      expect(why({ head: { sha: 'b'.repeat(40), ref: 'x', repo: { full_name: 'someone/fork' } } })).toContain('不在本仓库');
      expect(why({}, [])).toContain('没有非草稿');
      expect(why({}, [{ name: 'CI 结论（草稿快检）', status: 'completed', conclusion: 'success', started_at: '1' }])).toContain('没有非草稿');
      expect(why({}, [{ name: 'CI 结论（全量）', status: 'in_progress', conclusion: null, started_at: '1' }])).toContain('还没出结论');
      expect(why({}, [{ name: 'CI 结论（全量）', status: 'completed', conclusion: 'failure', started_at: '1' }])).toContain('failure');
    });

    await step('对半拆、合并提交的标题、认工作流文件', () => {
      expect(t.splitBatch([1, 2, 3, 4, 5])).toEqual([
        [1, 2, 3],
        [4, 5],
      ]);
      expect(t.splitBatch([1, 2])).toEqual([[1], [2]]);
      expect(t.mergeMessage({ number: 12, title: ' 【主线】改一下 ', head: { ref: 'claude/x', repo: { full_name: 'owner/repo' } } })).toBe(
        'Merge pull request #12 from owner/claude/x\n\n【主线】改一下',
      );
      expect(t.touchesWorkflows(['src/a.ts', '.github/workflows/ci.yml'])).toBe(true);
      expect(t.touchesWorkflows(['.github/actions/npm-ci/action.yml', 'manual/a.md'])).toBe(false);
    });

    await step('候选提交的 CI：整次成功而且有通过的「CI 结论（全量）」才算；不是全量的、被取消的、没跑完的都不算', () => {
      const job = (name: string, conclusion: string) => ({ name, status: 'completed', conclusion });
      const done = (conclusion: string) => ({ status: 'completed', conclusion });
      expect(t.ciPassed(done('success'), [job('静态检查', 'success'), job('演示数据', 'skipped'), job('CI 结论（全量）', 'success')]).ok).toBe(true);
      expect(t.ciPassed(done('success'), [job('CI 结论（按改动挑选）', 'success')]).reason).toContain('不是全量');
      const red = t.ciPassed(done('failure'), [job('集成测试（2/3）', 'failure'), job('CI 结论（全量）', 'failure')]);
      expect(red.ok).toBe(false);
      expect(red.failed).toEqual(['集成测试（2/3）', 'CI 结论（全量）']);
      expect(t.ciPassed(done('cancelled'), []).ok).toBe(false);
      expect(t.ciPassed({ status: 'in_progress', conclusion: null }, []).reason).toContain('没有跑完');
    });
  });

  it('变更记录碎片并进 CHANGELOG.md：写上版本号、后合进来的在上面、原有内容不动；不出版本写「下一版」', () => {
    const before = '# 变更记录\n\n## v1.2.3 · 旧的一版\n\n- 以前的事\n';
    const fragments = [
      { name: '11.md', text: '## 第一件\n\n- 甲\n' },
      { name: '12.md', text: '## 下一版 · 第二件\n\n- 乙\n- 丙\n' },
      { name: 'README.md.bak.md', text: '' },
    ];
    const after = t.assembleChangelog(before, fragments, { version: '1.2.4', order: [11, 12] });
    expect(after).toBe('# 变更记录\n\n## v1.2.4 · 第二件\n\n- 乙\n- 丙\n\n## v1.2.4 · 第一件\n\n- 甲\n\n## v1.2.3 · 旧的一版\n\n- 以前的事\n');
    expect(t.assembleChangelog(before, fragments.slice(0, 1), {})).toContain('## 下一版 · 第一件\n\n- 甲\n\n## v1.2.3');
    // 没写小标题的碎片：内容照收，补一个带 PR 号的小标题
    expect(t.assembleChangelog(before, [{ name: '13.md', text: '- 只有一行\n' }], { version: '1.2.4' })).toContain('## v1.2.4 · #13\n\n- 只有一行\n\n## v1.2.3');
    // 没有碎片：一个字不改
    expect(t.assembleChangelog(before, [], { version: '1.2.4' })).toBe(before);
    // 直接合并留下的碎片：已经随某个版本发出去的写那个版本（不写这一班的），排在这一班的下面、新的版本在上；
    // 还没发出去的跟这一班的版本
    const leftovers = [
      { name: '7.md', text: '## 早先直接合并的\n\n- 丁\n' },
      { name: '8.md', text: '## 下一版 · 后来直接合并的\n\n- 戊\n' },
      { name: '9.md', text: '## 还没发出去的\n\n- 己\n' },
      { name: '11.md', text: '## 这一班的\n\n- 甲\n' },
    ];
    const mixed = t.assembleChangelog(before, leftovers, { version: '1.2.6', order: [11], shipped: { '7.md': '1.2.4', '8.md': '1.2.5' } });
    expect(mixed.split('\n').filter((l: string) => l.startsWith('## '))).toEqual([
      '## v1.2.6 · 这一班的',
      '## v1.2.6 · 还没发出去的',
      '## v1.2.5 · 后来直接合并的',
      '## v1.2.4 · 早先直接合并的',
      '## v1.2.3 · 旧的一版',
    ]);
    // 这一班不出版本：自己的碎片写「下一版」，已经发出去的照旧写它的版本
    const quiet = t.assembleChangelog(before, leftovers.slice(0, 1).concat(leftovers.slice(3)), { order: [11], shipped: { '7.md': '1.2.4' } });
    expect(quiet.split('\n').filter((l: string) => l.startsWith('## '))).toEqual(['## 下一版 · 这一班的', '## v1.2.4 · 早先直接合并的', '## v1.2.3 · 旧的一版']);
  });
});

describe('合并列车：变更记录碎片在别的检查里怎么算', () => {
  it('碎片算文档：不触发全量、不递增版本号；前端线可以写自己的碎片；列车读碎片时不把说明当碎片', () => {
    expect(classifyFile('changelog.d/412.md').level).toBe('docs');
    expect(classifyFile('changelog.d/README.md').level).toBe('docs');
    expect(isReleaseWorthyFile('changelog.d/412.md')).toBe(false);
    expect(classifyFront({ status: 'A', path: 'changelog.d/412.md' }).kind).toBe('free');
    expect(classifyFront({ status: 'M', path: 'changelog.d/README.md' }).kind).toBe('blocked');
    const folder = mkdtempSync(join(tmpdir(), 'yuzu-fragments-'));
    folders.push(folder);
    mkdirSync(join(folder, 'changelog.d'));
    writeFileSync(join(folder, 'changelog.d/README.md'), '# 说明\n');
    writeFileSync(join(folder, 'changelog.d/9.md'), '## 九\n');
    writeFileSync(join(folder, 'changelog.d/10.md'), '## 十\n');
    writeFileSync(join(folder, 'changelog.d/notes.txt'), '不是碎片\n');
    expect(t.readFragments(folder).map((x: { name: string }) => x.name)).toEqual(['10.md', '9.md']);
    expect(t.readFragments(join(folder, 'nowhere'))).toEqual([]);
    // 仓库里那份说明在，而且不会被当成碎片并进去
    const here = fileURLToPath(new URL('..', import.meta.url));
    expect(t.readFragments(here).some((x: { name: string }) => x.name.toLowerCase() === 'readme.md')).toBe(false);
    expect(readFileSync(join(here, 'changelog.d/README.md'), 'utf8')).toContain('changelog.d/<PR 号>.md');
  });
});

describe('合并列车：ci.yml 的列车模式与工作流', () => {
  it('列车派发的全量：测试计划写明是合并列车的候选提交、按全量跑；正式标签与 main 的推送照旧', () => {
    const ci = readFileSync(fileURLToPath(new URL('../.github/workflows/ci.yml', import.meta.url)), 'utf8');
    const block = ci.split('      - name: ').find((part) => part.startsWith('算测试计划'))!;
    const lines = block.split('        run: |\n')[1]!.split('\n');
    const end = lines.findIndex((line) => line !== '' && !line.startsWith('          '));
    const script = lines
      .slice(0, end === -1 ? undefined : end)
      .map((line) => line.slice(10))
      .join('\n');
    const folder = mkdtempSync(join(tmpdir(), 'yuzu-train-plan-'));
    folders.push(folder);
    const mocked = ['git() { printf "\\n"; }', 'node() { printf \'%s|%s\\n\' "${TEST_PLAN_FULL:-}" "$*"; }', script].join('\n');
    const plan = (env: Record<string, string>) => {
      const r = spawnSync('bash', ['-e', '-c', mocked], {
        cwd: folder,
        encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: folder, LANG: 'C', IS_DRAFT: 'false', FULL_LABEL: 'false', HEAD_SHA: 'x', ...env },
      });
      expect(r.status, r.stderr).toBe(0);
      return r.stdout.trimEnd().split('|');
    };
    const base = 'a'.repeat(40);
    expect(plan({ EVENT: 'workflow_dispatch', TRAIN_BASE: base, DIFF_BASE: base, GITHUB_REF: 'refs/heads/train/9-1', GITHUB_REF_NAME: 'train/9-1' })).toEqual([
      '合并列车 train/9-1：候选提交全量',
      `scripts/test-plan.mjs --ci --base ${base} --head HEAD`,
    ]);
    expect(plan({ EVENT: 'workflow_dispatch', TRAIN_BASE: '', DIFF_BASE: 'HEAD^1', GITHUB_REF: 'refs/tags/v1.2.4' })).toEqual([
      '正式标签 v1.2.4：同提交全量',
      'scripts/test-plan.mjs --ci --base HEAD^1 --head HEAD',
    ]);
    expect(plan({ EVENT: 'push', DIFF_BASE: 'HEAD^1', GITHUB_REF: 'refs/heads/main' })).toEqual(['main 上的推送：每次合并后全量', 'scripts/test-plan.mjs --ci --base HEAD^1 --head HEAD']);
    expect(plan({ EVENT: 'pull_request', DIFF_BASE: 'HEAD^1', GITHUB_REF: 'refs/pull/1/merge' })[0]).toBe('');
    // 工作流里 DIFF_BASE 的来历：列车给了起点用起点，别的都是第一父提交
    expect(ci).toContain("DIFF_BASE: ${{ inputs.train_base || 'HEAD^1' }}");
  });

  it('从相同起点复制的两套仓库互不推送，后开的副本也看不到前一份改动', () => {
    const first = fixture(),
      second = fixture();
    const initial = first.remoteSha('refs/heads/main');
    const changed = first.directCommit('manual/isolated.md', '仅本例');
    expect(changed).not.toBe(initial);
    expect(first.remoteSha('refs/heads/main')).toBe(changed);
    expect(second.remoteSha('refs/heads/main')).toBe(initial);
    expect(fixture().remoteSha('refs/heads/main')).toBe(initial);
  });

  it('候选提交核对：train/ 分支、起点在 main 的第一父历史上、中间全是列车写的提交', async () => {
    const f = fixture();
    const base = f.remoteSha('refs/heads/main');
    f.openPr(1, { 'src/a.js': 'export const a = 1;\n' });
    let candidate = '';
    f.state.onDispatch = (branch) => {
      candidate = f.remoteSha(`refs/heads/${branch}`);
    };
    await t.runTrain(f.ctx);
    const ci = join(f.folder, 'ci');
    f.raw(f.folder, 'clone', '--quiet', f.remote, ci);
    f.raw(ci, 'checkout', '--quiet', '--detach', candidate);
    const check = (ref: string, from: string) => t.checkCandidate({ git: t.gitAt(ci), ref, base: from });
    expect(check('refs/heads/train/r1-1', base)).toBe('');
    expect(check('refs/heads/main', base)).toContain('只在 train/ 分支上跑');
    expect(check('refs/heads/train/r1-1', base.slice(0, 12))).toContain('完整的提交 SHA');
    expect(check('refs/heads/train/r1-1', candidate)).toContain('没有东西可测');
    // 起点不在 main 上（拿 PR 分支上的提交冒充）
    expect(check('refs/heads/train/r1-1', f.prs.get(1)!.head.sha)).toContain('第一父历史');
    // 候选提交里混进了不是列车写的提交
    f.raw(ci, 'config', 'user.name', 'x');
    f.raw(ci, 'config', 'user.email', 'x@example.test');
    f.raw(ci, 'commit', '--quiet', '--allow-empty', '-m', '手动加的');
    expect(check('refs/heads/train/r1-1', base)).toContain('不是列车写的提交');
  });

  it('工作流：只在加「上车」标签或手动时跑、检出 main 不检出 PR、同时只跑一趟、不把 PR 里读到的值拼进命令', () => {
    const read = (rel: string) => readFileSync(fileURLToPath(new URL(`../${rel}`, import.meta.url)), 'utf8');
    const wf = read('.github/workflows/merge-train.yml');
    expect(wf).toContain('pull_request_target:');
    expect(wf).toContain('types: [labeled]');
    expect(wf).toContain("github.event.label.name == '上车'");
    expect(wf).toContain('ref: main');
    expect(wf).toContain('cancel-in-progress: false');
    expect(wf).toContain('node scripts/ci/merge-train.mjs run');
    expect(wf).not.toContain('github.event.pull_request.head');
    // run: 里不直接展开事件里的值（标题、分支名都可能带引号与分号）；要用的走 env
    const runBlocks = wf.split('\n').filter((line) => /^\s+run:/.test(line) || /^\s{10,}\S/.test(line));
    expect(runBlocks.join('\n')).not.toMatch(/\$\{\{\s*github\.event\./);
    // ci.yml 认列车派发的全量：起点由列车给，不再用 HEAD^1（候选提交的 HEAD^1 只是最后一个合并提交）
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toContain('train_base:');
    expect(ci).toContain('node scripts/ci/merge-train.mjs check-candidate');
    expect(ci).not.toMatch(/--base HEAD\^1/);
  });
});
