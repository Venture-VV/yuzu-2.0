// 把要跑的用例按上次的用时分到几个并行的 job（docs/TESTING.md 第 6 节）：
// 最长的先放、每次放进当前最空的一组（LPT 贪心），各组用时尽量接近，最慢的那组决定整次 CI 等多久。
// 用时从 scripts/ci/timings.json 读（集成测试按文件，浏览器验收按「尺寸|文件」）；没记过的按中位数估。
// 用时只影响分得匀不匀，不影响跑不跑：哪个文件进哪一组都会跑，汇总 job 再核对一项不少。

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TIMINGS_FILE = fileURLToPath(new URL('./timings.json', import.meta.url));

export function loadTimings(path = TIMINGS_FILE) {
  try {
    const t = JSON.parse(readFileSync(path, 'utf8'));
    return { vitest: t.vitest ?? {}, e2e: t.e2e ?? {} };
  } catch {
    return { vitest: {}, e2e: {} };
  }
}

function median(values) {
  if (!values.length) return 1;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** 每一项的估计用时（秒）：记过的用记录，没记过的用中位数 */
export function estimate(keys, table) {
  const fallback = median(Object.values(table));
  return keys.map((key) => ({ key, seconds: table[key] ?? fallback }));
}

/**
 * LPT 分组：items = [{ key, seconds }]，分成至多 n 组（项少于 n 时组数 = 项数）。
 * 结果按组内第一项排序、组内按 key 排序，同样的输入一定得到同样的分法。
 */
export function pack(items, n) {
  const groups = Array.from({ length: Math.max(1, Math.min(n, items.length)) }, () => ({ keys: [], seconds: 0 }));
  const sorted = [...items].sort((a, b) => b.seconds - a.seconds || a.key.localeCompare(b.key));
  for (const item of sorted) {
    let target = groups[0];
    for (const g of groups) if (g.seconds < target.seconds) target = g;
    target.keys.push(item.key);
    target.seconds += item.seconds;
  }
  for (const g of groups) g.keys.sort();
  return groups.filter((g) => g.keys.length).sort((a, b) => a.keys[0].localeCompare(b.keys[0]));
}

/** 按目标用时算要几组：总用时 / 每组目标，向上取整，夹在 [1, max] 之间 */
export function shardCount(items, targetSeconds, max) {
  const total = items.reduce((s, i) => s + i.seconds, 0);
  return Math.max(1, Math.min(max, Math.ceil(total / targetSeconds)));
}

/** 集成测试每个文件另有的固定开销（秒）：从模板库复制一份新库、加载应用；json 报告里的用时不含这一段 */
const VITEST_FILE_OVERHEAD = 9;

function requireMatch(ok, message) {
  if (!ok) throw new Error(message);
}

/** 用时只从正式仓库已合入的全量 CI 收集，不使用 PR 的按需结果或尚未合入的候选。 */
export function validateRun(run, jobs, id, parents) {
  const sha = run.head_sha;
  const expected = (run.event === 'push' && run.head_branch === 'main') || (run.event === 'workflow_dispatch' && /^(?:train\/[0-9]+-[0-9]+|v\d+\.\d+\.\d+)$/.test(run.head_branch));
  requireMatch(expected && run.id === id && run.path === '.github/workflows/ci.yml' && run.status === 'completed' && run.conclusion === 'success', '请提供已成功的主线 CI 运行编号');
  requireMatch(/^[a-f0-9]{40}$/.test(sha) && parents.has(sha), '候选提交不在 main 的第一父历史内');
  const full = jobs.filter((j) => j.name === 'CI 结论（全量）');
  requireMatch(full.length === 1 && full[0].run_id === id && full[0].status === 'completed' && full[0].head_sha === sha && full[0].conclusion === 'success', '提交与全量结论不匹配');
  return sha;
}

/** 更新整张表时，缺一项也不覆盖原文件。跳过的设备组合保留计数，不算成执行通过。 */
export function checkedTimings(plan, vitestReports, playwrightReports) {
  requireMatch(plan.full === true && plan.mode === 'full' && plan.draft === false && plan.integration.all === true && plan.e2e.all === true, '需要全量测试计划');
  requireMatch(vitestReports.length === plan.shards.integration.length && playwrightReports.length === plan.shards.e2e.length, '分组数不符');
  const files = new Set(plan.integration.files);
  requireMatch(files.size > 0 && files.size === plan.integration.files.length, '集成清单为空或重复');
  const vitest = {},
    e2e = {};
  for (const report of vitestReports) {
    requireMatch(report.success === true && report.numFailedTests === 0 && report.numPendingTests === 0 && report.testResults.length > 0, '集成测试未全部通过');
    let assertions = 0;
    for (const t of report.testResults) {
      const name = t.name.replaceAll('\\', '/').replace(/^.*\/(?=tests\/)/, '');
      requireMatch(
        files.delete(name) && name.startsWith('tests/') && t.status === 'passed' && Number.isFinite(t.startTime) && Number.isFinite(t.endTime) && t.endTime >= t.startTime,
        '集成测试文件或用时不符',
      );
      requireMatch(t.assertionResults.length > 0 && t.assertionResults.every((a) => a.status === 'passed'), '集成测试明细缺失或未通过');
      assertions += t.assertionResults.length;
      vitest[name] = Math.round((t.endTime - t.startTime + VITEST_FILE_OVERHEAD * 1000) / 100) / 10;
    }
    requireMatch(assertions === report.numPassedTests && assertions === report.numTotalTests && report.numTodoTests === 0, '集成测试通过数与明细不符');
  }
  requireMatch(files.size === 0, '缺少集成测试文件');

  const counts = plan.e2e.expectedCounts;
  const left = new Map(Object.entries(counts.byUnit));
  const units = new Set(plan.e2e.units.map((u) => u.project + '|' + u.file));
  requireMatch(units.size > 0 && units.size === plan.e2e.units.length && left.size === units.size && [...units].every((u) => Number.isSafeInteger(left.get(u)) && left.get(u) > 0), '浏览器清单不完整');
  const cases = new Set();
  for (const report of playwrightReports) {
    let passed = 0,
      skipped = 0;
    function visit(suite, file) {
      const current = suite.file ?? file;
      for (const spec of suite.specs ?? [])
        for (const test of spec.tests) {
          const key = test.projectName + '|e2e/' + (spec.file ?? current);
          const id = test.projectName + '|' + spec.id;
          requireMatch(typeof spec.id === 'string' && spec.id && !cases.has(id), '浏览器用例标识缺失或重复');
          cases.add(id);
          const first = test.results[0];
          requireMatch(left.get(key) > 0 && test.results.length === 1 && Number.isFinite(first.duration) && first.duration >= 0, '浏览器用例重复、重试或用时不符');
          if (test.status === 'expected' && first.status === 'passed') passed++;
          else if (test.status === 'skipped' && first.status === 'skipped') skipped++;
          else throw new Error('浏览器用例未通过');
          left.set(key, left.get(key) - 1);
          e2e[key] = (e2e[key] ?? 0) + first.duration;
        }
      for (const sub of suite.suites ?? []) visit(sub, current);
    }
    visit(report);
    const stats = report.stats;
    requireMatch(passed + skipped > 0 && stats.expected === passed && stats.skipped === skipped && stats.flaky === 0 && stats.unexpected === 0, '浏览器统计不符');
  }
  requireMatch(cases.size === counts.total && [...left.values()].every((n) => n === 0), '浏览器用例数不符');
  for (const key of units) e2e[key] = Math.round(e2e[key] / 100) / 10;
  return { vitest, e2e };
}

async function refresh(id, write) {
  const { status } = await import('../workspace/source.mjs');
  const state = status();
  requireMatch(state.officialOrigin, '请在官方仓库的工作树运行');
  const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
  const run = (name, args) => execFileSync(name, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000, maxBuffer: 16 * 1024 * 1024 }).trim();
  const git = (...args) => run('git', args);
  const api = (path) => JSON.parse(run('gh', ['api', `repos/${state.repository}/${path}`]));
  const remote = api('git/ref/heads/main').object.sha;
  requireMatch(/^[a-f0-9]{40}$/.test(remote) && git('rev-parse', '--is-shallow-repository') === 'false' && git('rev-parse', 'origin/main') === remote, '先同步主线及完整历史');
  const parents = new Set(git('rev-list', '--first-parent', remote).split('\n'));
  const url = 'actions/runs/' + id;
  const info = api(url);
  const jobs = api(url + '/jobs?per_page=100');
  requireMatch(jobs.total_count === jobs.jobs.length, 'CI 工作列表不完整');
  const sha = validateRun(info, jobs.jobs, id, parents);
  if (write) {
    requireMatch(sha === remote, '旧提交仅能预览。请用当前 main 对应的全量 CI 更新');
    requireMatch(!git('status', '--porcelain', '--', 'scripts/ci/timings.json'), '用时表有本地修改');
    git('merge-base', '--is-ancestor', sha, 'HEAD');
  }
  const previous = readFileSync(TIMINGS_FILE, 'utf8');
  const dir = mkdtempSync(join(tmpdir(), 'yuzu-timings-'));
  try {
    run('gh', ['run', 'download', String(id), '--repo', state.repository, '-p', 'test-plan', '-p', 'vitest-results-*', '-p', 'e2e-results-*', '-D', dir]);
    const read = (file) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
    const plan = read('test-plan/test-plan.json');
    const reports = (prefix) =>
      readdirSync(dir, { recursive: true })
        .map(String)
        .filter((file) => file.startsWith(prefix) && file.endsWith('.json'))
        .map(read);
    const fresh = checkedTimings(plan, reports('vitest-results-'), reports('e2e-results-'));
    const latest = api(url);
    requireMatch(latest.run_attempt === info.run_attempt && latest.updated_at === info.updated_at && latest.conclusion === 'success' && latest.head_sha === sha, '下载期间 CI 状态有变');
    const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    // 保留说明，只写全量清单中仍存在的项目。
    const next = { 说明: JSON.parse(previous).说明, vitest: sorted(fresh.vitest), e2e: sorted(fresh.e2e) };
    if (write) {
      const dest = TIMINGS_FILE + '.' + randomUUID() + '.tmp';
      writeFileSync(dest, JSON.stringify(next, null, 2) + '\n', { flag: 'wx' });
      try {
        requireMatch(api('git/ref/heads/main').object.sha === sha && git('rev-parse', 'origin/main') === sha && git('rev-parse', 'HEAD') === state.commit, '下载期间主线或工作树提交有变');
        requireMatch(readFileSync(TIMINGS_FILE, 'utf8') === previous && !git('status', '--porcelain', '--', 'scripts/ci/timings.json'), '下载期间用时表有变');
        renameSync(dest, TIMINGS_FILE);
      } finally {
        rmSync(dest, { force: true });
      }
    }
    console.log(JSON.stringify({ run: id, commit: sha, write, integration: Object.keys(next.vitest).length, browser: Object.keys(next.e2e).length, cases: plan.e2e.expectedCounts.total }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// 以前 update <目录> 可用增量或不完整报告直接覆盖用时。现在先预览，核对整份主线计划后才写入。
async function main() {
  const [cmd, id, ...args] = process.argv.slice(2);
  requireMatch(
    cmd === 'refresh' && /^[1-9][0-9]*$/.test(id) && Number.isSafeInteger(Number(id)) && (!args.length || (args.length === 1 && args[0] === '--write')),
    'node scripts/ci/shards.mjs refresh <CI 运行编号> [--write]',
  );
  return refresh(Number(id), args.length === 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().catch((err) => {
    console.error(err.cmd ? '核对 Git 历史、gh 登录状态与 CI 产物是否可读' : err.message);
    process.exitCode = 1;
  });
