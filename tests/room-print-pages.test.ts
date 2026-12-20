// 康美房间单据的页面（src/client/features/print/Room*PrintPage.tsx）：每一联（每个 <article>）都要带 TouchillBrandHead——
// 页眉里非正式服打出实例标记（data-testid="print-instance"），测试服、演示服打出来的单子和正式服的分得开。
// Codex P1 #4992755617：排房到号领位单（held 那一联）只有黑顶横幅、没有页眉，非正式服打出来认不出。
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(import.meta.dirname, '../src/client/features/print');

/** 按 <article …> … </article> 切出每一联，返回没带 TouchillBrandHead 的那几联的 data-testid */
function slipsWithoutBrandHead(code: string): string[] {
  const missing: string[] = [];
  for (const m of code.matchAll(/<article\b([^>]*)>([\s\S]*?)<\/article>/g)) {
    if (!/<TouchillBrandHead\b/.test(m[2]!)) missing.push(/data-testid="([^"]+)"/.exec(m[1]!)?.[1] ?? '(没写 data-testid)');
  }
  return missing;
}

describe('康美房间单据每一联都带页眉与实例标记', () => {
  it('认得出没带页眉的那一联，带了的放过', () => {
    const code = `<article data-testid="a"><TouchillDarkBanner title="x" /></article><article data-testid="b"><TouchillBrandHead pill="y" /></article>`;
    expect(slipsWithoutBrandHead(code)).toEqual(['a']);
  });

  const pages = readdirSync(DIR).filter((f) => /^Room\w*PrintPage\.tsx$/.test(f));
  it('找得到房间单据的页面', () => expect(pages.length).toBeGreaterThanOrEqual(4));
  for (const page of pages) {
    it(page, () => expect(slipsWithoutBrandHead(readFileSync(join(DIR, page), 'utf8'))).toEqual([]));
  }
});
