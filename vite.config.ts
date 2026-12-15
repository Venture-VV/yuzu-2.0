import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, normalizePath } from 'vite';
import { dvhFallback } from './scripts/dvh-fallback.ts';

const srcDir = normalizePath(fileURLToPath(new URL('./src/', import.meta.url)));
const workbench = srcDir + 'client/features/workbench/WorkbenchPage.tsx';
// 当前构建同一个模块的图只走一遍。只看静态依赖，保留动态导入的页面边界。
const workbenchTrees = new WeakMap<object, Set<string>>();

// 前端构建：产物输出到 dist/client，由后端统一托管，局域网内无需访问外网。
export default defineConfig({
  root: 'src/client',
  publicDir: 'public',
  plugins: [react(), tailwindcss()],
  // 不认识 dvh 的老浏览器退回 vh（8.1.4，scripts/dvh-fallback.ts）
  css: { postcss: { plugins: [dvhFallback()] } },
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('./src/shared', import.meta.url)),
      '@client': fileURLToPath(new URL('./src/client', import.meta.url)),
      // 饭堂门口终端在浏览器里找脸（自动刷脸，docs/FACE_V2.md 第 11.2 节）：用 onnxruntime-web 不自带 WebAssembly 的那一份，
      // WebAssembly 走 public/concierge/ocr/name-runtime/（本机 OCR 已经带着，同一个版本）；默认那份会让 Vite 再打进去 15 MB
      'onnxruntime-web/wasm': fileURLToPath(new URL('./node_modules/onnxruntime-web/dist/ort.wasm.min.mjs', import.meta.url)),
    },
  },
  build: {
    outDir: fileURLToPath(new URL('./dist/client', import.meta.url)),
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    // 避免每个共用图标和工具各发一次请求。基础库和图标独立缓存，首屏只收静态依赖。
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'framework', priority: 4, test: /\/node_modules\/(?:react|react-dom|scheduler|react-router|@tanstack\/(?:query-core|react-query)|clsx)\// },
            { name: 'icons', priority: 3, test: /\/node_modules\/lucide-react\// },
            { name: 'initial', priority: 2, tags: ['$initial'] },
            {
              debugName: 'workbench',
              minShareCount: 2,
              test: (id) => id.startsWith(srcDir),
              name(id, graph) {
                const page = graph.getModuleInfo(workbench);
                if (!page) return null;
                let files = workbenchTrees.get(page);
                if (!files) {
                  files = new Set([workbench]);
                  for (const file of files) {
                    for (const dep of graph.getModuleInfo(file)?.importedIds ?? []) if (dep.startsWith(srcDir)) files.add(dep);
                  }
                  workbenchTrees.set(page, files);
                }
                return files.has(id) ? 'member-kit' : null;
              },
            },
          ],
        },
      },
    },
    // 录好的柚子声音（canteen-kit 的 intro/voice、scan-voice）不内联成 data: 地址：几 KB 的短句默认会被内联，
    // 页面的内容安全策略只放行本机与 blob: 的音频（src/server/app.ts 的 PAGE_CSP），改成生效以后 data: 的放不出来
    assetsInlineLimit: (file) => (/\.(mp3|m4a|ogg|wav)$/i.test(file) ? false : undefined),
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': { target: `http://127.0.0.1:${process.env.PORT ?? 8080}`, changeOrigin: false },
      // 学堂看图块的图（8.3.4）：在后端的 academy-packs/media/，开发时也转给后端（Codex 审查 #117）
      '/academy-media': { target: `http://127.0.0.1:${process.env.PORT ?? 8080}`, changeOrigin: false },
    },
  },
});
