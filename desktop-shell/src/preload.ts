// 外壳自己的页面（setup.html、notice.html）用的桥：只在 file:// 页面上暴露，门店系统的页面（https）拿不到；
// 主进程那边还会再核一次发请求的页面（main.ts 的 trusted）。
import { contextBridge, ipcRenderer } from 'electron';

const CHANNELS = ['state', 'probe', 'confirmServer', 'save', 'serialPorts', 'printers', 'checkUpdate', 'installUpdate', 'retry', 'openSetup', 'closeSetup'] as const;

if (location.protocol === 'file:') {
  const api: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  for (const c of CHANNELS) api[c] = (...args: unknown[]) => ipcRenderer.invoke(`shell:${c}`, ...args);
  contextBridge.exposeInMainWorld('yuzuShell', api);
}
