// 迁移测试需要空库。先换掉上个文件留下的工作库，避免并行进程排队拆几百张旧表。
// 单库账号没有建库权限，保留用例自己的 resetPublicSchema 路径。
import { beforeAll, expect, vi } from 'vitest';
// 一次性测试库分批复用进程，每个文件仍从新模块开始（包括权限模块、模拟支付与门店时区）。
if (process.env.TEST_DB_TEMPLATE === '1') {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
}

const file = expect.getState().testPath ?? '';
if (/(?:^|[\\/])(?:upgrade(?:-[\w-]+)?|db-review-rollback|migrate-no-tx)\.test\.ts$/.test(file)) {
  beforeAll(async () => {
    const { recreateFromTemplate } = await import('./test-db');
    await recreateFromTemplate('empty');
  });
}
