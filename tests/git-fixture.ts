// 每个测试文件只建一次起点。复制 .git、工作区和本地裸仓，origin 只指向同一份副本里的 ../remote.git。
// 每例在自己的一套仓库里真实提交、抓取和推送，不共享工作区、对象写入、引用或钩子。
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach } from 'vitest';

export const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function identity(cwd: string) {
  git(cwd, 'config', 'user.name', 'test');
  git(cwd, 'config', 'user.email', 'test@example.test');
  git(cwd, 'config', 'commit.gpgsign', 'false');
  git(cwd, 'config', 'tag.gpgsign', 'false');
}

export function gitFixture(prefix: string, init: (dev: string) => void) {
  const folders: string[] = [];
  let template: string | undefined;
  const clean = (dir: string) => rmSync(dir, { recursive: true, force: true });
  afterEach(() => folders.splice(0).forEach(clean));
  afterAll(() => {
    if (template) clean(template);
  });

  function prepare() {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    try {
      const dev = join(dir, 'dev'),
        work = join(dir, 'work');
      mkdirSync(dev);
      git(dir, 'init', '--quiet', '--bare', '-b', 'main', 'remote.git');
      git(dev, 'init', '--quiet', '-b', 'main');
      identity(dev);
      git(dev, 'remote', 'add', 'origin', '../remote.git');
      init(dev);
      git(dev, 'push', '--quiet', '-u', 'origin', 'main', '--tags');
      git(dir, 'clone', '--quiet', '--no-hardlinks', 'remote.git', 'work');
      git(work, 'remote', 'set-url', 'origin', '../remote.git');
      identity(work);
      return dir;
    } catch (error) {
      clean(dir);
      throw error;
    }
  }

  function copy() {
    template ??= prepare();
    const folder = mkdtempSync(join(tmpdir(), prefix));
    folders.push(folder);
    cpSync(template, folder, { recursive: true });
    return { folder, remote: join(folder, 'remote.git'), dev: join(folder, 'dev'), work: join(folder, 'work') };
  }
  return { folders, copy };
}
