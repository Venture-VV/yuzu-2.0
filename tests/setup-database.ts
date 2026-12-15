// 迁移测试需要空库。先换掉上个文件留下的工作库，避免并行进程排队拆几百张旧表。
// 单库账号没有建库权限，保留用例自己的 resetPublicSchema 路径。
import { beforeAll, expect } from 'vitest';
const file = expect.getState().testPath ?? '';
if (/(?:^|[\\/])(?:upgrade(?:-[\w-]+)?|db-review-rollback|migrate-no-tx)\.test\.ts$/.test(file)) {
  beforeAll(async () => {
    const { recreateFromTemplate } = await import('./test-db');
    await recreateFromTemplate('empty');
  });
}
