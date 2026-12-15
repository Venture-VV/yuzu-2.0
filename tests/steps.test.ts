// 测试分组本身的回归用例。第一步失败不得藏掉后面的失败或吞掉原位置。
import { expect, it } from 'vitest';
import { checkSteps, test } from './steps';

it('同步失败和异步失败都有名字和原位置，之后的步骤仍执行', async ({ signal }) => {
  const names: string[] = [];
  const first = new Error('差额');
  const second = new Error('次数');
  let reached = false;
  const run = checkSteps(signal, names, async (step) => {
    await step('余额', () => {
      throw first;
    });
    await step('幂等', () => Promise.reject(second));
    await step('流水', () => {
      reached = true;
    });
  });
  await expect(run).rejects.toMatchObject({ message: '[余额] 差额\n[幂等] 次数', errors: [{ cause: first, stack: expect.stringContaining('steps.test.ts') }, { cause: second }] });
  expect(names).toEqual(['余额', '幂等', '流水']);
  expect(reached).toBe(true);
});

it('空组、重名、空名、并发和中断都不得报通过', async ({ signal }) => {
  await expect(checkSteps(signal, [], async () => {})).rejects.toThrow('未执行');
  await expect(checkSteps(signal, [], async (step) => step(' ', () => {}))).rejects.toThrow('有效');
  await expect(
    checkSteps(signal, [], async (step) => {
      await step('发货', () => {});
      await step('发货', () => {});
    }),
  ).rejects.toThrow('唯一');
  await expect(
    checkSteps(signal, [], async (step) => {
      await Promise.all([step('前', async () => {}), step('后', () => {})]);
    }),
  ).rejects.toThrow('逐项等待');
  const ctrl = new AbortController();
  const seen: string[] = [];
  await expect(
    checkSteps(ctrl.signal, seen, async (step) => {
      await step('开始', () => ctrl.abort(new Error('停下')));
      await step('不应执行', () => {});
    }),
  ).rejects.toThrow('停下');
  expect(seen).toEqual(['开始']);
});

test('Vitest 报告只登记实际执行的步骤', async ({ step, task }) => {
  await step('第一项', () => expect(task.meta).toMatchObject({ steps: ['第一项'] }));
  await step('第二项', () => expect(task.meta).toMatchObject({ steps: ['第一项', '第二项'] }));
});
