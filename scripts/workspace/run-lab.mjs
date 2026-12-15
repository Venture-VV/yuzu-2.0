// 仅由 lab.mjs 在独立进程里启动。一次发现、迁移和转换，分批回收进程，防止反复加载的模块常驻内存。
// 普通 npm test、单元与 CI 的默认文件隔离不变。--workers=1 也用逐文件隔离，方便对照。
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { BaseSequencer, createVitest } from 'vitest/node';
import { checkedVitest } from '../ci/vitest-results.mjs';
import { loadTimings } from '../ci/shards.mjs';
import { labBatches, labArgs } from './lab.mjs';
import { ROOT } from './source.mjs';

if (process.env.APP_ENV !== 'test' || process.env.TEST_DB_TEMPLATE !== '1') throw new Error('请通过 node scripts/yuzu.mjs test 使用一次性库');
const { files, workers } = labArgs([...process.argv.slice(2), '--workers=' + process.env.TEST_WORKERS]);
// Vitest 默认会按本机上轮缓存重新排序。沿用 labBatches 确定的顺序，换机器也一致。
class LabOrder extends BaseSequencer {
  async sort(specs) {
    return specs;
  }
}
const dir = mkdtempSync(join(tmpdir(), 'yuzu-report-'));
const json = join(dir, 'result.json');
let tests = 0;
let scenarios = 0;
let ctx;
try {
  ctx = await createVitest('test', { watch: false, sequence: { sequencer: LabOrder, setupFiles: 'list' }, isolate: workers === 1, reporters: ['default', 'json'], outputFile: { json } });
  await ctx.standalone();
  const found = await ctx.globTestSpecifications();
  const specs = new Map(found.map((spec) => [relative(ROOT, spec.moduleId).replaceAll('\\', '/'), spec]));
  if (found.length !== specs.size || files.some((f) => !specs.has(f))) throw new Error('测试文件未收集或重复');
  for (const batch of labBatches(files, workers, loadTimings().vitest)) {
    const result = await ctx.runTestSpecifications(batch.map((f) => specs.get(f)));
    if (result.unhandledErrors.length || process.exitCode) throw new Error('本批运行失败');
    const report = JSON.parse(readFileSync(json, 'utf8'));
    const count = checkedVitest(report);
    const ran = new Set(report.testResults.map((file) => relative(ROOT, file.name).replaceAll('\\', '/')));
    if (ran.size !== report.testResults.length || ran.size !== batch.length || batch.some((f) => !ran.has(f))) throw new Error('实际执行的文件和清单不符');
    tests += count.tests;
    scenarios += count.scenarios;
  }
  console.log('本机集成通过 · ' + files.length + ' 个文件 · ' + tests + ' 项测试 · ' + scenarios + ' 个场景');
} finally {
  try {
    await ctx?.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
