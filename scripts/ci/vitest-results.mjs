// 汇总与更新分组用时看同一份明细。一般测试算一个场景，分步测试按实际执行的原名计数。
export function checkedVitest(report) {
  if (
    report.success !== true ||
    report.numFailedTests !== 0 ||
    report.numPendingTests !== 0 ||
    report.numTodoTests !== 0 ||
    (report.numFailedTestSuites ?? 0) !== 0 ||
    (report.numPendingTestSuites ?? 0) !== 0 ||
    !Array.isArray(report.testResults) ||
    !report.testResults.length
  )
    throw new Error('集成测试未全部通过');
  let tests = 0;
  let scenarios = 0;
  for (const file of report.testResults) {
    if (typeof file.name !== 'string' || !file.name || file.status !== 'passed' || !Array.isArray(file.assertionResults) || !file.assertionResults.length) throw new Error('集成测试明细缺失或未通过');
    for (const row of file.assertionResults) {
      if (row.status !== 'passed' || row.failureMessages?.length) throw new Error('集成测试明细缺失或未通过');
      const steps = row.meta?.steps;
      if (steps !== undefined && (!Array.isArray(steps) || !steps.length || steps.some((s) => typeof s !== 'string' || !s.trim()) || new Set(steps).size !== steps.length))
        throw new Error('测试步骤为空、重名或无效');
      tests++;
      scenarios += steps?.length ?? 1;
    }
  }
  if (tests !== report.numPassedTests || tests !== report.numTotalTests) throw new Error('集成测试通过数与明细不符');
  return { tests, scenarios };
}
