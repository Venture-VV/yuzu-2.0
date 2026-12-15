// 全量 CI 用时只影响测试分组。用缩小的可核对清单覆盖漏文件、重复、跳过、重跑和截断。
import { describe, expect, it } from 'vitest';
import { test } from './steps';
// @ts-expect-error 只用 Node 的 mjs 脚本没有类型声明
import { checkedTimings, validateRun } from '../scripts/ci/shards.mjs';

const ci = { id: 42, path: '.github/workflows/ci.yml', head_sha: 'a'.repeat(40), status: 'completed', conclusion: 'success', event: 'workflow_dispatch', head_branch: 'train/123-1' };
const full = { name: 'CI 结论（全量）', status: 'completed', run_id: ci.id, conclusion: 'success', head_sha: ci.head_sha };
it('只从本仓库已合入 main 且确有全量结论的同一提交更新用时', () => {
  expect(validateRun(ci, [full], 42, new Set([ci.head_sha]))).toBe(ci.head_sha);
  for (const run of [
    { ...ci, path: 'other.yml' },
    { ...ci, id: 2 },
    { ...ci, conclusion: 'cancelled' },
    { ...ci, event: 'pull_request' },
    { ...ci, status: 'in_progress' },
  ]) {
    expect(() => validateRun(run, [full], 42, new Set([ci.head_sha]))).toThrow();
  }
  expect(() => validateRun(ci, [full], 42, new Set())).toThrow();
  expect(() => validateRun(ci, [{ ...full, head_sha: 'f'.repeat(40) }], 42, new Set([ci.head_sha]))).toThrow();
  expect(() => validateRun(ci, [full, full], 42, new Set([ci.head_sha]))).toThrow();
  expect(() => validateRun(ci, [{ ...full, run_id: ci.id + 1 }], 42, new Set([ci.head_sha]))).toThrow();
  expect(() => validateRun(ci, [{ ...full, status: 'queued' }], 42, new Set([ci.head_sha]))).toThrow();
  expect(() => validateRun(ci, [{ ...full, conclusion: 'failure' }], 42, new Set([ci.head_sha]))).toThrow();
});
function input() {
  const file = 'tests/cart.test.ts';
  const unit = { file: 'e2e/cart.spec.ts', project: '门店电脑' };
  const key = unit.project + '|' + unit.file;
  const plan = {
    draft: false,
    mode: 'full',
    full: true,
    integration: { all: true, files: [file] },
    e2e: { all: true, units: [unit], expectedCounts: { total: 2, byUnit: { [key]: 2 }, byLane: { s1: 2 }, laneUnits: { s1: [key] } } },
    shards: { integration: [{ id: 'i1', files: file }], e2e: [{ id: 's1' }] },
  };
  const item = { name: '/home/runner/work/app/app/' + file, status: 'passed', startTime: 100, endTime: 1450, assertionResults: [{ status: 'passed' }] };
  const vitest = { success: true, numFailedTests: 0, numPassedTests: 1, numTotalTests: 1, numTodoTests: 0, numPendingTests: 0, testResults: [item] };
  const test = { projectName: unit.project, status: 'expected', results: [{ duration: 240, status: 'passed' }] };
  const spec = { id: 'c1', file: 'cart.spec.ts', tests: [test] };
  const other = { ...spec, id: 'c2', tests: [{ ...test, status: 'skipped', results: [{ duration: 0, status: 'skipped' }] }] };
  const browser = { stats: { unexpected: 0, flaky: 0, expected: 1, skipped: 1 }, suites: [{ specs: [spec, other] }] };
  const measure = () => checkedTimings(plan, [vitest], [browser]);
  return { plan, other, item, vitest, test, browser, spec, key, file, measure };
}
describe('分组用时', () => {
  it('不同机器路径归一化，既有条件跳过仍计入清单，按使用时长计秒', () => {
    const { measure, key, file } = input();
    expect(measure()).toEqual({ vitest: { [file]: 10.4 }, e2e: { [key]: 0.2 } });
  });
  it('拒绝非全量，漏测、重复和额外的文件，空报告及负数时长', () => {
    for (const alter of [
      (v: ReturnType<typeof input>) => {
        v.plan.full = false;
      },
      (v: ReturnType<typeof input>) => {
        v.plan.integration.all = false;
      },
      (v: ReturnType<typeof input>) => {
        v.vitest.testResults = [];
      },
      (v: ReturnType<typeof input>) => {
        v.vitest.testResults.push(v.item);
      },
      (v: ReturnType<typeof input>) => {
        v.item.name = 'tests/other.test.ts';
      },
      (v: ReturnType<typeof input>) => {
        v.item.status = 'failed';
      },
      (v: ReturnType<typeof input>) => {
        v.item.endTime = -1;
      },
    ]) {
      const v = input();
      alter(v);
      expect(v.measure).toThrow();
    }
  });
  test('拒绝计数相同但内容缺失的报告', async ({ step }) => {
    await step('浏览器总数相同也不能以重复用例顶替缺项', () => {
      const v = input();
      v.other.id = v.spec.id;
      expect(v.measure).toThrow();
    });
    await step('集成用例须与实际报告的通过数一致', () => {
      const v = input();
      v.vitest.numTotalTests++;
      expect(v.measure).toThrow();
      const t = input();
      t.item.assertionResults[0]!.status = 'skipped';
      expect(t.measure).toThrow();
    });
  });
  it('拒绝浏览器缺项、重试、错尺寸、坏时长或统计不符', () => {
    const v = input();
    v.spec.tests.pop();
    expect(v.measure).toThrow();
    const r = input();
    r.test.results.push({ ...r.test.results[0]! });
    expect(r.measure).toThrow();
    const bad = input();
    bad.test.projectName = '别的尺寸';
    expect(bad.measure).toThrow();
    const clock = input();
    clock.test.results[0]!.duration = -2;
    expect(clock.measure).toThrow();
    const counts = input();
    counts.browser.stats.skipped = 0;
    expect(counts.measure).toThrow();
  });
});
