// 本地定向集成：只向当前进程刚创建的一次性 PG 写入。没有容器或端口不对就停止，不回退到已有的库。
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, lstatSync, rmSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { join, delimiter } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ROOT } from './source.mjs';
import { clients } from './pg-client.mjs';

export function labArgs(args) {
  const files = args.filter((arg) => !arg.startsWith('--'));
  const option = args.find((arg) => arg.startsWith('--workers='));
  const timezone = args.find((arg) => arg.startsWith('--timezone='))?.slice('--timezone='.length);
  if (args.length !== files.length + Number(Boolean(option)) + Number(timezone !== undefined)) throw new Error('参数未知或重复');
  if (timezone !== undefined) {
    if (!/^(?:UTC|[A-Za-z_]+(?:[/][A-Za-z0-9_+-]+){1,2})$/.test(timezone)) throw new Error('请提供有效的门店时区名');
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  }
  if (!files.length || !files.every((f) => /^tests\/(?:[\w-]+\/)*[\w.-]+\.test\.ts$/.test(f) && existsSync(join(ROOT, f)) && lstatSync(join(ROOT, f)).isFile()) || new Set(files).size !== files.length)
    throw new Error('请逐个指定 tests/ 下实际存在的 .test.ts，文件名不能重复');
  if (option && !/^--workers=[1-6]$/.test(option)) throw new Error('只接受一个 --workers=1 到 --workers=6');
  const limit = files.length >= 24 && totalmem() >= 16 * 1024 ** 3 ? 6 : 4;
  return { files, ...(timezone ? { timezone } : {}), workers: Math.min(files.length, option ? Number(option.at(-1)) : Math.min(limit, availableParallelism())) };
}
// 最重的备份、恢复和迁移集中时会争抢同一个临时 PostgreSQL。
// 每三批轮流各取一份长文件。批内长的先开始，短的填空。只排顺序，不按耗时删选。
export function labBatches(files, workers, timings) {
  const sorted = [...files].sort((a, b) => (timings[b] ?? 0) - (timings[a] ?? 0));
  if (workers === 1) return [sorted];
  const count = Math.ceil(files.length / (10 * workers));
  const batches = Array.from({ length: count }, () => []);
  for (let start = 0; start < count; start += 3) {
    const width = Math.min(3, count - start);
    const from = Math.floor((start * files.length) / count);
    const end = Math.floor(((start + width) * files.length) / count);
    for (let i = from; i < end; i++) batches[start + ((i - from) % width)].push(sorted[i]);
  }
  return batches;
}

// 只数同一套接字下其他正在跑的临时库。已启动的任务不降级；同刻启动可同时礼让。
export function sharedWorkers(requested, explicit, ids, self) {
  return !explicit && ids.some((id) => id && id !== self) ? Math.min(2, requested) : requested;
}

export function localPort(text) {
  const port = Number(/^127\.0\.0\.1:(\d+)$/.exec(text.trim())?.[1]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('未获得唯一的本机回环端口');
  return port;
}
// 选择一次，后续启动、端口、就绪、备份和清理全部锁定到该套接字。
export function localEndpoint(env, inspect) {
  const endpoint = env.DOCKER_CONTEXT ? inspect(env.DOCKER_CONTEXT) : env.DOCKER_HOST || inspect();
  if (!/^(?:unix:\/\/\/[^\r\n\0]+|npipe:\/\/\/\/\.\/pipe\/[\w.-]+)$/.test(endpoint)) throw new Error('测试只接受本机 Docker 套接字');
  return endpoint;
}
function cli(args, extra = {}) {
  return execFileSync('docker', args, { env: { ...process.env, ...extra }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 45000 }).trim();
}
export async function lab(args) {
  const { files, workers: requested, timezone } = labArgs(args);
  if (!existsSync(join(ROOT, 'node_modules/vitest/vitest.mjs'))) throw new Error('先运行 npm ci');
  if (readdirSync(ROOT).some((f) => /^\.env(?:\.|$)/.test(f) && f !== '.env.example')) throw new Error('请在没有本地 .env 配置的独立工作树里运行');
  const endpoint = localEndpoint(process.env, (name) => cli(['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}', ...(name ? ['--', name] : [])]));
  const docker = (args, extra) => cli(['--host', endpoint, ...args], { DOCKER_CONTEXT: undefined, DOCKER_HOST: undefined, ...extra });
  const key = randomBytes(24).toString('hex');
  const name = 'yuzu_test_' + randomBytes(6).toString('hex');
  const started = performance.now();
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  let cid, commands;
  process.on('SIGINT', abort);
  process.on('SIGTERM', abort);
  try {
    cid = docker(
      [
        'run',
        '--pull=never',
        '--detach',
        '--rm',
        '--label',
        'org.yuzu.purpose=local-test',
        '--tmpfs',
        '/var/lib/postgresql/data:rw,size=2900m',
        '--memory=4g',
        '-p',
        '127.0.0.1::5432',
        '-e',
        'POSTGRES_PASSWORD',
        '-e',
        'POSTGRES_DB=' + name,
        'postgres:16-alpine',
        '-c',
        'max_locks_per_transaction=512',
        // 仅限本次随机创建、全内存且测试后销毁的容器。永不用于已有库或备份恢复验收。
        '-c',
        'fsync=off',
        '-c',
        'synchronous_commit=off',
        '-c',
        'full_page_writes=off',
        '-c',
        'wal_level=minimal',
        '-c',
        'max_wal_senders=0',
        '-c',
        'jit=off',
      ],
      { POSTGRES_PASSWORD: key },
    );
    if (!/^[a-f0-9]{64}$/.test(cid)) throw new Error('测试容器标识不正确');
    const port = localPort(docker(['port', cid, '5432/tcp']));
    for (let n = 0; ; n++) {
      ctrl.signal.throwIfAborted();
      try {
        docker(['exec', cid, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', name]);
        break;
      } catch {
        if (n >= 60) throw new Error('临时 PostgreSQL 启动超时');
      }
      await delay(500, undefined, { signal: ctrl.signal });
    }
    const explicit = args.some((s) => s.startsWith('--workers='));
    const ids = !explicit && requested > 2 ? docker(['ps', '--quiet', '--no-trunc', '--filter', 'label=org.yuzu.purpose=local-test']).split(/\s+/) : [];
    const workers = sharedWorkers(requested, explicit, ids, cid);
    if (workers < requested) console.log('同机另有一次性测试，本次并发从 ' + requested + ' 降至 ' + workers);
    const env = Object.fromEntries(['PATH', 'HOME', 'USER', 'TMPDIR', 'TEMP', 'TMP', 'LANG', 'SystemRoot'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
    if (process.platform !== 'win32') {
      commands = clients(cid, port, endpoint);
      env.PATH = commands + delimiter + env.PATH;
    }
    if (timezone) env.APP_TIMEZONE = timezone;
    Object.assign(env, { APP_ENV: 'test', TEST_DATABASE_URL: 'postgres://postgres:' + key + '@127.0.0.1:' + port + '/' + name, TEST_WORKERS: String(workers), TEST_DB_TEMPLATE: '1' });
    console.log('一次性 PostgreSQL 16 · ' + workers + ' 个独立工作库 · ' + files.length + ' 个指定文件' + (timezone ? ' · ' + timezone : ''));
    const exit = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['scripts/workspace/run-lab.mjs', ...files], { cwd: ROOT, env, stdio: 'inherit', signal: ctrl.signal });
      child.once('error', reject);
      child.once('close', resolve);
    });
    if (exit !== 0) throw new Error('定向测试未通过');
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
    try {
      if (commands) rmSync(commands, { force: true, recursive: true });
    } finally {
      if (cid && /^[a-f0-9]{64}$/.test(cid)) {
        docker(['stop', '--time', '10', cid]);
        console.log('已停止本次临时容器，含启动和收尾共 ' + ((performance.now() - started) / 1000).toFixed(2) + ' 秒');
      }
    }
  }
}
