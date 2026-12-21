// 收银台 F9 打单并锁单先占住的打印窗口（src/client/features/frontdesk/hotkeys.tsx 的 reservePrintWindow）：
// 店主 2026-12-21 现场（v8.5.143，Windows 外壳「柚子门店」）：原来先开空白窗口（window.open('')，即 about:blank），
// 外壳只放门店系统同源的新窗口，空白窗口被拦下，F9 打单、只打不锁一律报「打印窗口被浏览器拦下了」，只有结账后的结账单打得出来。
// 现在先开门店系统同源的占位页 /print/wait，锁好账再让它跳到预结单。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRINT_WAIT_PATH, reservePrintWindow } from '../src/client/features/frontdesk/hotkeys';

const ROOT = join(import.meta.dirname, '..');

describe('打单并锁单先占的打印窗口开同源占位页，不开空白窗口', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reservePrintWindow 开 /print/wait（同源路径），被拦下返回 null', () => {
    const fake = {} as Window;
    const open = vi.fn<(url?: string, target?: string, features?: string) => Window | null>(() => fake);
    vi.stubGlobal('window', { open });
    expect(reservePrintWindow()).toBe(fake);
    expect(open).toHaveBeenCalledTimes(1);
    const [url, target] = open.mock.calls[0]!;
    expect(url).toBe('/print/wait');
    expect(url).not.toBe('');
    expect(url).not.toMatch(/^about:/);
    expect(target).toBe('_blank');

    open.mockReturnValueOnce(null);
    expect(reservePrintWindow()).toBeNull();
  });

  it('占位页登记在 /print 下，且收银台、发卡台没有再开空白窗口的地方', () => {
    expect(PRINT_WAIT_PATH).toBe('/print/wait');
    const app = readFileSync(join(ROOT, 'src/client/App.tsx'), 'utf8');
    const print = app.slice(app.indexOf("path: '/print',"));
    expect(print.slice(0, print.indexOf('],'))).toContain("{ path: 'wait', element: <PrintWaitPage /> }");

    const blank = /window\.open\(\s*(''|""|``|'about:blank')/;
    for (const dir of ['src/client/features/frontdesk', 'src/client/features/frontline']) {
      for (const f of readdirSync(join(ROOT, dir))) {
        if (!/\.tsx?$/.test(f)) continue;
        expect(blank.test(readFileSync(join(ROOT, dir, f), 'utf8')), `${dir}/${f} 开了空白窗口（Windows 外壳会拦下）`).toBe(false);
      }
    }
  });
});
