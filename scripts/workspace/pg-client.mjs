// 仅供本机临时库的备份用例。用容器内同版本客户端，透传真实二进制流和退出码，无宿主目录挂载。
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export function pgArgs(command, args, env, port) {
  const dump = command === 'pg_dump';
  const valid = dump
    ? args.length === 3 && args[0] === '-Fc' && args[1] === '-f'
    : command === 'pg_restore' && args.length === 5 && args[0] === '--no-owner' && args[1] === '--exit-on-error' && ['-d', '--dbname'].includes(args[2]);
  const file = args.at(-1);
  if (!valid || !isAbsolute(file)) throw new Error('未支持的测试备份参数');
  const url = !dump && /^postgres(ql)?:/.test(args[3]) ? new URL(args[3]) : null;
  const db = url ? url.pathname.slice(1) : dump ? env.PGDATABASE : args[3];
  const local = url
    ? url.hostname === '127.0.0.1' && url.port === String(port) && !url.search && !url.hash && url.username === 'postgres'
    : env.PGHOST === '127.0.0.1' && env.PGPORT === String(port) && env.PGUSER === 'postgres' && env.PGDATABASE === db;
  if (!local || !/^yuzu_(?:test_|customer_restore_test_)[a-zA-Z0-9_]+$/.test(db)) throw new Error('数据库未指向本轮本机测试容器');
  return { dump, file, client: [command, '-U', 'postgres', ...(dump ? ['-Fc'] : ['--no-owner', '--exit-on-error']), '-d', db] };
}

export function client(command, id, port, endpoint) {
  const { dump, file, client } = pgArgs(command, process.argv.slice(2), process.env, port);
  const fd = openSync(file, dump ? 'wx' : 'r', 0o600);
  try {
    const r = spawnSync('docker', ['--host', endpoint, 'exec', ...(dump ? [] : ['-i']), id, ...client], { stdio: dump ? ['ignore', fd, 'inherit'] : [fd, 'ignore', 'inherit'], timeout: 90_000 });
    process.exitCode = r.status ?? 1;
  } finally {
    closeSync(fd);
  }
}

export function clients(id, port, endpoint) {
  const dir = mkdtempSync(join(tmpdir(), 'yuzu-pg-'));
  try {
    for (const command of ['pg_dump', 'pg_restore']) {
      const call = [command, id, port, endpoint].map((v) => JSON.stringify(v)).join(',');
      const source = '#!/usr/bin/env node\nimport(' + JSON.stringify(import.meta.url) + ').then(m=>m.client(' + call + ')).catch(()=>{console.error("测试备份客户端失败");process.exitCode=1})\n';
      writeFileSync(join(dir, command), source, { mode: 0o700 });
    }
    return dir;
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}
