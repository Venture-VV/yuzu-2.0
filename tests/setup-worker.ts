// 本机快测会复用进程，文件之间不沿用模块（含模拟支付、权限和时区）、替身、时钟和临时环境变量。
// Vitest 自己会在换文件后清注册表和还原 spy。这里按文件重置，避免影响同一条规则内的准备。
import { afterAll, vi } from 'vitest';

vi.useRealTimers();
vi.unstubAllGlobals();
vi.unstubAllEnvs();
vi.resetModules();

const original = { ...process.env };
afterAll(() => {
  for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
  for (const [key, value] of Object.entries(original)) if (process.env[key] !== value) process.env[key] = value;
});
