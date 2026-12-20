// 打包外壳的 main 与 preload（esbuild），把页面、主线的 usb-print-relay.ps1 与应用图标拷到位（docs/STORE_APPS.md 第 4 节）。
// YUZU_DEFAULT_SERVER=https://门店域名 node build.mjs：装好第一次打开时地址已填好（仍要核对实例才记下）；不设 = 让人填。
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const dist = join(here, 'dist');
const res = join(here, 'build-res');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
mkdirSync(res, { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: false,
  legalComments: 'none',
  alias: { '@shared': join(root, 'src/shared') },
  logLevel: 'warning',
};

await build({
  ...common,
  entryPoints: [join(here, 'src/main.ts')],
  outfile: join(dist, 'main.js'),
  // 原生模块与 electron-updater 留在 node_modules（electron-builder 按 dependencies 装进安装包）
  external: ['electron', 'serialport', 'electron-updater'],
  define: { DEFAULT_SERVER: JSON.stringify(process.env.YUZU_DEFAULT_SERVER ?? '') },
});

// 沙盒里的 preload 只能 require('electron')，其余都打进去
await build({ ...common, entryPoints: [join(here, 'src/preload.ts')], outfile: join(dist, 'preload.js'), external: ['electron'] });

for (const f of readdirSync(join(here, 'src/pages'))) copyFileSync(join(here, 'src/pages', f), join(dist, f));
copyFileSync(join(root, 'src/client/public/tools/usb-print-relay.ps1'), join(res, 'usb-print-relay.ps1'));
copyFileSync(join(root, 'src/client/public/icons/app-512.png'), join(res, 'icon.png'));
console.log('外壳已打包到 dist/，资源在 build-res/');
