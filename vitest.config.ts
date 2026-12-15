import { availableParallelism } from 'node:os';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';
import { clearAppOnlyEnv, pinProcessTimeZone } from './tests/app-only-env.ts';

// 集成测试按文件并行：每个并行进程用自己的测试库（库名加进程编号，见 tests/helpers.ts 的 TEST_DB），互不清库；
// 开跑前由 tests/global-setup.ts 建好这些库。TEST_WORKERS=1 默认单库串行，另设 TEST_DB_TEMPLATE=1 则串行使用单独的 _w1 副本。
const workers = Math.max(1, Number(process.env.TEST_WORKERS) || Math.min(4, availableParallelism()));
process.env.TEST_WORKERS = String(workers);

// 只给应用用的开关不带进用例（8.1.5，说明见 tests/app-only-env.ts）：秒级一档的 vitest.unit.config.ts 用同一份清单
clearAppOnlyEnv();
// 用例一律在 UTC 下跑（与 CI 一致；门店时区和进程时区不同，按进程时区取钟点的写法会被用例抓到），见 tests/app-only-env.ts
pinProcessTimeZone();

export default defineConfig({
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    pool: 'forks',
    fileParallelism: workers > 1,
    maxWorkers: workers,
    globalSetup: ['tests/global-setup.ts'],
    // 升级用例（tests/upgrade-*.test.ts）的时限另放宽到 2 分钟，见 tests/setup-timeouts.ts
    sequence: { setupFiles: 'list' },
    setupFiles: [...(process.env.TEST_DB_TEMPLATE === '1' ? ['tests/setup-worker.ts'] : []), 'tests/setup-timeouts.ts', 'tests/setup-database.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
