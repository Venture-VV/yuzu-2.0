// 同一条规则共享准备，普通 Vitest test 负责超时、筛选和结果。涉及单例替换、独立钩子、迁移、备份的测试仍分别注册。
// JSON 报告里的 meta.steps 是实际执行的步骤名，按执行顺序保留。多处失败要同时给出原位置。
import { test as base } from 'vitest';

type Step = (name: string, check: () => unknown) => Promise<void>;

export async function checkSteps(signal: AbortSignal, names: string[], run: (step: Step) => Promise<void>) {
  const errors: Error[] = [];
  let pending = false;
  await run(async (name, check) => {
    signal.throwIfAborted();
    if (pending || !name.trim() || names.includes(name)) throw new Error('步骤须逐项等待，名称须有效且唯一：' + name);
    names.push(name);
    pending = true;
    try {
      await check();
    } catch (cause) {
      const error = new Error('[' + name + '] ' + (cause instanceof Error ? cause.message : String(cause)), { cause });
      if (cause instanceof Error && cause.stack) error.stack = error.message + '\n' + cause.stack;
      errors.push(error);
    } finally {
      pending = false;
    }
  });
  signal.throwIfAborted();
  if (pending || !names.length) throw new Error('有步骤未完成或未执行');
  if (errors.length) throw new AggregateError(errors, errors.map((e) => e.message).join('\n'));
}

export const test = base.extend<{ step: Step }>({
  step: async ({ task, signal }, use) => {
    const names: string[] = [];
    Object.assign(task.meta, { steps: names });
    await checkSteps(signal, names, use);
  },
});
