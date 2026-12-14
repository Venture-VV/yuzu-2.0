// 前端构建产物预先压缩（gzip、brotli）：服务端按浏览器声明的 Accept-Encoding 直接发压缩好的文件
// （@fastify/static 的 preCompressed），不在每次请求时压缩。只压缩文本类文件；图片、WOFF2 字体本身已经压缩过，不再处理。
// 没压缩过的 TTF / OTF 字体也压（品牌部《工作台字体需求》，docs/EMENU.md 第 26 节）：电子菜单的 TW-Sung 照品牌部给的原样发
// （只修了一处表头），7.8 MB 的 TTF gzip 后约 4.3 MB；浏览器解开后与原文件逐字节一样。brotli 用 9 档（约 2 秒，
// 11 档要 18 秒、只再小 4%），免得 CI 每次构建多等。
// 测试服首次打开慢（主脚本约 1 MB、没有压缩传输），Codex 2026-10-30 实测 gzip 后约小 72%。
// 8.3.6（CI 提速，docs/TESTING.md 第 7 节）：几个文件同时压（zlib 的异步接口在线程池里跑，按核数并发），压出来的字节与原来逐个同步压的一样；
// 原来逐个同步压，brotli 最高档压 17 MB 文本要 30 多秒，比 vite 构建本身慢十倍，CI 里每个要构建的 job 都付一遍。
// 用法：node scripts/compress-assets.mjs [目录，默认 dist/client]
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const gzipAsync = promisify(gzip);
const brotliAsync = promisify(brotliCompress);

const root = process.argv[2] ?? 'dist/client';
const TEXT = new Set(['.js', '.mjs', '.css', '.html', '.svg', '.json', '.txt', '.webmanifest']);
/** 没压缩过的字体：也压，brotli 降到 9 档 */
const RAW_FONT = new Set(['.ttf', '.otf']);
/** 太小的文件压缩后省不了多少，还多一次查找，不压 */
const MIN_BYTES = 1024;

async function* files(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* files(path);
    else if (entry.isFile()) yield path;
  }
}

const all = [];
for await (const path of files(root)) all.push(path);
// 先清掉上一次留下的压缩文件（只单独重跑这个脚本时才会有），再重新压缩。
// 只清「原文件还在」的那些（x.gz 旁边有 x）：本来就以 .gz 发布的文件不是我们压出来的，不能删——
// 管家部本机 OCR 的语言模型就是 chi_sim.traineddata.gz（8.0.12 整改：原来一律删，打包后的系统识别不了小票）。
const present = new Set(all);
for (const path of all.filter((p) => (p.endsWith('.gz') || p.endsWith('.br')) && present.has(p.slice(0, -3)))) await rm(path);

let count = 0;
let raw = 0;
let gz = 0;
let br = 0;
async function compress(path) {
  const data = await readFile(path);
  if (data.length < MIN_BYTES) return;
  const [gzipped, brotli] = await Promise.all([
    gzipAsync(data, { level: 9 }),
    brotliAsync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: RAW_FONT.has(extname(path)) ? 9 : 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }),
  ]);
  // 压缩后不比原文件小就不留（服务端找不到压缩文件时照常发原文件）
  if (gzipped.length < data.length) await writeFile(`${path}.gz`, gzipped);
  if (brotli.length < data.length) await writeFile(`${path}.br`, brotli);
  count += 1;
  raw += data.length;
  gz += Math.min(gzipped.length, data.length);
  br += Math.min(brotli.length, data.length);
}

// 大文件先压（最慢的那个先开始，总用时接近最大的一个文件），同时最多压「核数」个
const queue = [];
for (const path of all) if (TEXT.has(extname(path)) || RAW_FONT.has(extname(path))) queue.push({ path, size: (await stat(path)).size });
queue.sort((a, b) => b.size - a.size || a.path.localeCompare(b.path));
let next = 0;
await Promise.all(
  Array.from({ length: Math.max(1, availableParallelism()) }, async () => {
    while (next < queue.length) await compress(queue[next++].path);
  }),
);

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(`预压缩 ${count} 个文件：原 ${kb(raw)} → gzip ${kb(gz)}，brotli ${kb(br)}`);
