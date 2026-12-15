// 验收打开页面、换账号、执行命令行检查时，普通构建可能正在替换 dist。
// 对本轮的前后端取独立副本，使用同一份清单确认内容，退出后仅清掉本轮副本。
import { createHash } from 'node:crypto';
import { constants, cpSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const parts = ['client', 'server'];

export function buildDigest(root) {
  const hash = createHash('sha256');
  for (const file of ['client/index.html', 'server/index.js', 'server/cli.js']) {
    if (!lstatSync(join(root, file)).isFile()) throw new Error('缺少构建入口');
  }
  for (const part of parts) {
    const dir = join(root, part);
    if (!lstatSync(dir).isDirectory()) throw new Error('构建目录异常');
    for (const file of readdirSync(dir, { recursive: true }).sort()) {
      const path = join(dir, file);
      const stat = lstatSync(path);
      if (stat.isDirectory()) continue;
      if (!stat.isFile()) throw new Error('构建中包含链接或特殊文件');
      hash.update(JSON.stringify([part, file, stat.size])).update(readFileSync(path));
    }
  }
  return hash.digest('hex');
}

export function verifyCopy(dist, cache, expected) {
  const dir = mkdtempSync(join(cache, 'runtime-'));
  const close = () => rmSync(dir, { recursive: true, force: true });
  try {
    for (const part of parts) cpSync(join(dist, part), join(dir, part), { recursive: true, mode: constants.COPYFILE_FICLONE });
    if (buildDigest(dir) !== expected) throw new Error('复制期间构建内容有变化');
    return { client: join(dir, 'client'), app: join(dir, 'server/index.js'), cli: join(dir, 'server/cli.js'), close };
  } catch (error) {
    close();
    throw error;
  }
}
