// 合并列车（scripts/ci/merge-train.mjs，docs/MERGE_FLOW.md 第 3.2 节）：用临时的 git 裸仓当远端、假的 GitHub 接口，
// 把编组、版本号、全量、原子到站、失败拆半、main 被人抢先、上车以后又推提交这些情形真跑一遍。不要数据库、不连 GitHub。
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';
// @ts-expect-error 脚本是 .mjs，没有类型声明
import * as t from '../scripts/ci/merge-train.mjs';

export const REPO = 'fixture/repo';
export const folders: string[] = [];
afterEach(() => folders.splice(0).forEach((folder) => rmSync(folder, { recursive: true, force: true })));

type Git = ((args: string[]) => string) & { try: (args: string[]) => { ok: boolean; out: string; err: string }; cwd: string };
interface Pr {
  number: number;
  title: string;
  state: string;
  draft: boolean;
  merged: boolean;
  base: { ref: string };
  head: { sha: string; ref: string; repo: { full_name: string } };
  labels: { name: string }[];
  labeledAt: string;
}
interface Run {
  id: number;
  status: string;
  conclusion: string;
  html_url: string;
  head_sha: string;
  branch: string;
}

/** 一个有 main、v1.2.3 标签的远端，一个开发用的检出，一个列车用的检出，加一套假的 GitHub 接口 */
export function fixture() {
  const folder = mkdtempSync(join(tmpdir(), 'yuzu-train-'));
  folders.push(folder);
  const remote = join(folder, 'remote.git');
  const dev = join(folder, 'dev');
  const train = join(folder, 'train');
  const raw = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  mkdirSync(dev);
  raw(folder, 'init', '--quiet', '--bare', '-b', 'main', remote);
  raw(dev, 'init', '--quiet', '-b', 'main');
  const identity = (cwd: string) => {
    raw(cwd, 'config', 'user.name', 'test');
    raw(cwd, 'config', 'user.email', 'test@example.test');
    raw(cwd, 'config', 'commit.gpgsign', 'false');
    raw(cwd, 'config', 'tag.gpgsign', 'false');
  };
  identity(dev);
  raw(dev, 'remote', 'add', 'origin', remote);
  const write = (cwd: string, file: string, text: string) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), text);
  };
  const pkg = (version: string) => JSON.stringify({ name: 'train-fixture', version }, null, 2) + '\n';
  const lock = (version: string) => JSON.stringify({ name: 'train-fixture', version, packages: { '': { version } } }, null, 2) + '\n';
  write(dev, 'package.json', pkg('1.2.3'));
  write(dev, 'package-lock.json', lock('1.2.3'));
  write(dev, 'CHANGELOG.md', '# 变更记录\n\n## v1.2.3 · 旧的一版\n\n- 以前的事\n');
  write(dev, 'src/app.js', 'export const lines = [\n  1,\n  2,\n  3,\n];\n');
  write(dev, 'manual/a.md', '# 文档\n');
  write(dev, '.github/workflows/ci.yml', 'name: CI\n');
  raw(dev, 'add', '.');
  raw(dev, 'commit', '--quiet', '-m', 'v1.2.3');
  raw(dev, 'tag', '-a', 'v1.2.3', '-m', '柚子 yuzu v1.2.3');
  raw(dev, 'push', '--quiet', '-u', 'origin', 'main', '--tags');
  raw(folder, 'clone', '--quiet', remote, train);
  identity(train);

  const prs = new Map<number, Pr>();
  const state = {
    comments: [] as { number: number; body: string }[],
    dispatched: [] as { workflow: string; ref: string; inputs: Record<string, string> }[],
    runs: [] as Run[],
    deletedBranches: [] as string[],
    red: new Set<string>(),
    /** 派发全量 CI 的那一刻做点别的（模拟有人直接合并、上车的人又推提交） */
    onDispatch: null as null | ((branch: string, count: number) => void),
    /** 候选提交的全量 CI 过不过：默认看树里有没有 BROKEN 这个文件 */
    verdict: (sha: string) => (raw(remote, 'ls-tree', '--name-only', sha).split('\n').includes('BROKEN') ? 'failure' : 'success'),
    /** 这次 CI 是不是全量（有没有「CI 结论（全量）」） */
    full: true,
    /** 派发出去的全量先「跑着」几轮查询才出结论（默认 0：一派发就出结论） */
    pending: 0,
    /** 每查一次还在跑的全量时做点别的（模拟全量跑到一半有人直接合并） */
    onPoll: null as null | ((run: Run, left: number) => void),
    cancelled: [] as number[],
  };
  const left = new Map<number, number>();
  const remoteSha = (ref: string) => {
    try {
      return raw(remote, 'rev-parse', '--verify', '--quiet', ref);
    } catch {
      return '';
    }
  };
  const isMerged = (sha: string) => {
    try {
      raw(remote, 'merge-base', '--is-ancestor', sha, 'refs/heads/main');
      return true;
    } catch {
      return false;
    }
  };
  let clock = 0;

  /** 开一个 PR：从 base（默认现在的 main）开分支、改文件、推上去，带「上车」标签 */
  function openPr(number: number, files: Record<string, string | null>, { base = 'origin/main', label = true, title = `改动 ${number}`, priority = false } = {}): Pr {
    const branch = `claude/pr-${number}`;
    raw(dev, 'fetch', '--quiet', 'origin');
    raw(dev, 'checkout', '--quiet', '-B', branch, base);
    for (const [file, text] of Object.entries(files)) {
      if (text === null) raw(dev, 'rm', '--quiet', file);
      else write(dev, file, text);
    }
    raw(dev, 'add', '-A');
    raw(dev, 'commit', '--quiet', '-m', title);
    const sha = raw(dev, 'rev-parse', 'HEAD');
    raw(dev, 'push', '--quiet', '--force', 'origin', `HEAD:refs/heads/${branch}`, `HEAD:refs/pull/${number}/head`);
    clock += 1;
    const labels = [...(label ? [{ name: '上车' }] : []), ...(priority ? [{ name: '插队' }] : [])];
    const pr: Pr = {
      number,
      title,
      state: 'open',
      draft: false,
      merged: false,
      base: { ref: 'main' },
      head: { sha, ref: branch, repo: { full_name: REPO } },
      labels,
      labeledAt: `2026-12-10T00:00:${String(clock).padStart(2, '0')}Z`,
    };
    prs.set(number, pr);
    return pr;
  }
  /** 不经过列车直接往 main 上推一个提交（模拟别人点了合并按钮） */
  function directCommit(file: string, text: string) {
    raw(dev, 'fetch', '--quiet', 'origin');
    raw(dev, 'checkout', '--quiet', '--detach', 'origin/main');
    write(dev, file, text);
    raw(dev, 'add', '-A');
    raw(dev, 'commit', '--quiet', '-m', `直接合并 ${file}`);
    raw(dev, 'push', '--quiet', 'origin', 'HEAD:refs/heads/main');
    return raw(dev, 'rev-parse', 'HEAD');
  }
  /** PR 的分支又推了一个提交；updateApi 为 false 时接口里还是旧的头提交（列车读到的是旧的） */
  function pushMore(number: number, file: string, text: string, { updateApi = true } = {}) {
    const pr = prs.get(number)!;
    raw(dev, 'checkout', '--quiet', '-B', pr.head.ref, pr.head.sha);
    write(dev, file, text);
    raw(dev, 'add', '-A');
    raw(dev, 'commit', '--quiet', '-m', `再改 ${file}`);
    const sha = raw(dev, 'rev-parse', 'HEAD');
    raw(dev, 'push', '--quiet', '--force', 'origin', `HEAD:refs/heads/${pr.head.ref}`, `HEAD:refs/pull/${number}/head`);
    if (updateApi) pr.head = { ...pr.head, sha };
    return sha;
  }

  const api = {
    queue: (label: string) =>
      [...prs.values()].filter((p) => p.state === 'open' && !isMerged(p.head.sha) && p.labels.some((l) => l.name === label)).map((p) => ({ number: p.number, labels: p.labels.map((l) => l.name) })),
    pr: (number: number) => {
      const p = prs.get(number)!;
      const merged = isMerged(p.head.sha);
      return { ...p, head: { ...p.head, repo: { ...p.head.repo } }, labels: [...p.labels], merged, state: merged ? 'closed' : p.state };
    },
    labeledAt: (number: number) => prs.get(number)!.labeledAt,
    checkRuns: (sha: string) => [{ name: 'CI 结论（按改动挑选）', status: 'completed', conclusion: state.red.has(sha) ? 'failure' : 'success', started_at: '2026-12-10T00:00:00Z' }],
    removeLabel: (number: number, label: string) => {
      const p = prs.get(number)!;
      p.labels = p.labels.filter((l) => l.name !== label);
    },
    comment: (number: number, body: string) => void state.comments.push({ number, body }),
    dispatch: (workflow: string, ref: string, inputs: Record<string, string> = {}) => {
      state.dispatched.push({ workflow, ref, inputs });
      if (workflow !== 'ci.yml') return;
      const sha = remoteSha(`refs/heads/${ref}`);
      const id = state.runs.length + 1;
      left.set(id, state.pending);
      state.runs.push({ id, status: state.pending > 0 ? 'in_progress' : 'completed', conclusion: state.verdict(sha), html_url: `https://example.test/runs/${id}`, head_sha: sha, branch: ref });
      state.onDispatch?.(ref, state.dispatched.filter((d) => d.workflow === 'ci.yml').length);
    },
    findRun: (_workflow: string, branch: string, sha: string) => state.runs.find((r) => r.branch === branch && r.head_sha === sha) ?? null,
    run: (id: number) => {
      const run = state.runs.find((r) => r.id === id)!;
      const remaining = left.get(id) ?? 0;
      if (run.status !== 'completed') {
        state.onPoll?.(run, remaining);
        if (remaining <= 1) run.status = 'completed';
        left.set(id, remaining - 1);
      }
      return run;
    },
    runJobs: (id: number) => {
      const run = state.runs.find((r) => r.id === id)!;
      const jobs = [{ name: '静态检查 · 秒级用例 · 构建', status: 'completed', conclusion: 'success' }];
      if (run.conclusion !== 'success') jobs.push({ name: '集成测试（1/3）', status: 'completed', conclusion: 'failure' });
      if (state.full) jobs.push({ name: 'CI 结论（全量）', status: 'completed', conclusion: run.conclusion });
      else jobs.push({ name: 'CI 结论（按改动挑选）', status: 'completed', conclusion: run.conclusion });
      return jobs;
    },
    cancelRun: (id: number) => {
      state.cancelled.push(id);
      const run = state.runs.find((r) => r.id === id)!;
      run.status = 'completed';
      run.conclusion = 'cancelled';
      return null;
    },
    deleteBranch: (branch: string) => {
      state.deletedBranches.push(branch);
      if (remoteSha(`refs/heads/${branch}`)) raw(remote, 'update-ref', '-d', `refs/heads/${branch}`);
    },
    branchSha: (branch: string) => remoteSha(`refs/heads/${branch}`),
  };

  const git: Git = t.gitAt(train);
  let tick = 0;
  const logs: string[] = [];
  const ctx = {
    api,
    git,
    repo: REPO,
    cfg: { ...t.TRAIN, pollMs: 1, findPollMs: 1, findRunTimeoutMs: 1000, ciTimeoutMs: 1000, maxStale: 3 },
    runId: 'r1',
    dryRun: false,
    log: (text: string) => void logs.push(text),
    sleep: async () => undefined,
    now: () => (tick += 1),
    deadline: 1_000_000,
    history: [] as { outcome: string; prs: number[]; run: string; tag: string; detail: string }[],
    bounced: [] as number[],
  };
  const mainLog = () => raw(remote, 'log', '--first-parent', '--format=%s', 'refs/heads/main').split('\n');
  const show = (file: string, ref = 'refs/heads/main') => raw(remote, 'show', `${ref}:${file}`);
  const has = (file: string, ref = 'refs/heads/main') => raw(remote, 'ls-tree', '-r', '--name-only', ref).split('\n').includes(file);
  const tags = () => raw(remote, 'tag', '--list').split('\n').filter(Boolean);
  const branches = () => raw(remote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean);
  const ciRuns = () => state.dispatched.filter((d) => d.workflow === 'ci.yml');
  return { folder, remote, dev, train, raw, write, pkg, lock, prs, state, api, ctx, git, logs, openPr, directCommit, pushMore, remoteSha, mainLog, show, has, tags, branches, ciRuns };
}
