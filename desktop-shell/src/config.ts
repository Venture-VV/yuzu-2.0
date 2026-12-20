// 这台电脑上的外壳设置：记在 %APPDATA%/柚子门店/config.json，不进页面、不上传。字段与校验在 core/config.ts。
import { app } from 'electron';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import { defaults, normalizeConfig, type ShellConfig } from './core/config';

/** 打包时 build.mjs 写入（YUZU_DEFAULT_SERVER）；空 = 第一次打开时让人填 */
declare const DEFAULT_SERVER: string;

const file = () => join(app.getPath('userData'), 'config.json');

export function loadConfig(): ShellConfig {
  const base = defaults(hostname(), typeof DEFAULT_SERVER === 'string' ? DEFAULT_SERVER : '');
  let raw: unknown = {};
  try {
    if (existsSync(file())) raw = JSON.parse(readFileSync(file(), 'utf8'));
  } catch {
    raw = {};
  }
  return normalizeConfig(raw, base);
}

/** 先写临时文件再改名，断电不留半个文件 */
export function saveConfig(next: ShellConfig): void {
  const tmp = `${file()}.tmp`;
  writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
  renameSync(tmp, file());
}
