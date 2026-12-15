import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';
import { clearAppOnlyEnv, pinProcessTimeZone } from './tests/app-only-env.ts';

// 秒级这一档（npm run test:unit，工程治理三期）：只跑不要数据库的用例，不建测试库、不迁移。
// 跑哪些文件由 scripts/test-tiers.mjs 按导入关系认出来、从命令行传进来；这里只是去掉了 vitest.config.ts 里建库的那一步。
// 只给应用用的环境变量照全量配置一样清掉（tests/app-only-env.ts）：同一条用例在两档里行为一致，
// 终端里带着 INTEGRATIONS_MOCK=true 起过应用也不影响 npm run test:unit、npm run test:quick。
clearAppOnlyEnv();
// 用例一律在 UTC 下跑（与 CI 一致；门店时区和进程时区不同，按进程时区取钟点的写法会被用例抓到），见 tests/app-only-env.ts
pinProcessTimeZone();
const reuse = !process.env.CI;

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
    // 升级用例（tests/upgrade-*.test.ts）的时限另放宽到 2 分钟，见 tests/setup-timeouts.ts
    // 本机只复用进程，文件重新加载模块。CI 和 --isolate 仍然逐文件开进程。
    isolate: !reuse,
    sequence: { setupFiles: 'list' },
    setupFiles: [...(reuse ? ['tests/setup-worker.ts'] : []), 'tests/setup-timeouts.ts'],
    testTimeout: 30_000,
  },
});
