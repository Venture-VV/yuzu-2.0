// 电子菜单的字体（8.4.x，品牌部《工作台字体需求》，docs/EMENU.md 第 26 节，PENDING_DECISIONS.md「品牌部工作台字体」ZX1–ZX8）：
//   中文与数字是 TW-Sung（品牌部给的 TTF，只修了竖排表的版本号），英文是 Source Serif 4 18pt Light（正体，店主 12-14 换掉第一次的斜体）字宽 110% 另存的一份（Tangqi Serif Wide）。
// 核对随应用打包的两个字体文件、授权文件、样式表里的字体声明与三串字体、工作台主题的每个字体选项、顶栏量字宽的字体串。
// 以前（8.1.19 PD5、8.3.9 PE1、ZF1）这里核对的是授权的品牌英文字体、Lusitana、Average Sans 的数字，这一版起都换掉了。

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { test } from './steps';
import { EMENU_SURFACE } from '../src/shared/studio/surfaces';

const css = readFileSync(new URL('../src/client/features/emenu/emenu.css', import.meta.url), 'utf8');
const header = readFileSync(new URL('../src/client/features/emenu/header.tsx', import.meta.url), 'utf8');
const fontFile = (name: string) => readFileSync(new URL(`../src/client/features/emenu/fonts/${name}`, import.meta.url));
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const stackOf = (name: string) => {
  const m = new RegExp(`${name}:\\s*([^;]+);`).exec(css);
  if (!m) throw new Error(`样式表里没有 ${name}`);
  return split(m[1]!);
};
const split = (stack: string) => stack.split(',').map((f) => f.trim().replace(/^'|'$/g, ''));
/** 样式表里某个字体名的每一条 @font-face（正体、斜体各一条的算两条） */
const facesOf = (family: string) => [...css.matchAll(new RegExp(`@font-face \\{\\s*font-family: '${family}';([\\s\\S]*?)\\}`, 'g'))].map((m) => m[1]!);
const descriptor = (face: string, key: string) => new RegExp(`${key}:\\s*([^;]+);`).exec(face)?.[1]?.trim();
/** unicode-range 展开成码位区间 */
const ranges = (face: string) =>
  (descriptor(face, 'unicode-range') ?? '').split(',').map((r) => {
    const [a, b] = r.trim().replace(/^U\+/, '').split('-');
    return [Number.parseInt(a!, 16), Number.parseInt(b ?? a!, 16)] as const;
  });
const covers = (face: string, cp: number) => ranges(face).some(([a, b]) => cp >= a && cp <= b);

const SUNG = 'TW-Sung-98-1-2-dev.ttf';
const SERIF = 'TangqiSerifWide-Light.woff2';
/** 三串字体共同的次序：行框之后是数字、英文、中文，TW-Sung 缺的字落到朱雀仿宋 */
const EN_HEAD = ['Em Box En', 'Em Num', 'Em En', 'TW-Sung', 'Zhuque Fangsong'];
const ZH_HEAD = ['Em Box Zh', 'Em Num', 'Em Latin', 'TW-Sung', 'Zhuque Fangsong'];

test('中文与数字：TW-Sung（品牌部《工作台字体需求》第 1 条，ZX1、ZX2、ZX4）', async ({ step }) => {
  await step('随应用打包的是品牌部给的那份 TTF 只修了竖排表版本号的一份（scripts/emenu-fonts.py sung），授权说明跟着', () => {
    const font = fontFile(SUNG);
    expect(sha256(font)).toBe('b588adc33ff981bdfd5db91ab11275051d826448dd50e3807f01281ba960d44f');
    expect(font.subarray(0, 4).equals(Buffer.from([0, 1, 0, 0]))).toBe(true);
    // 竖排表 vhea 的版本号是 1.0：品牌部给的原文件写成 0x00010001，Chrome / Firefox 的字体检查整款拒收（平板上一个字都用不上）
    const tables = new Map<string, number>();
    for (let i = 0; i < font.readUInt16BE(4); i++) tables.set(font.toString('latin1', 12 + 16 * i, 16 + 16 * i), font.readUInt32BE(12 + 16 * i + 8));
    expect(font.readUInt32BE(tables.get('vhea')!)).toBe(0x00010000);
    // 字名、版权声明没动
    expect(font.includes(Buffer.from('TW-Sung-98_1', 'utf16le').swap16())).toBe(true);
    const license = readFileSync(new URL('../src/client/features/emenu/fonts/TW-Sung-LICENSE.txt', import.meta.url), 'utf8');
    expect(license).toContain('政府資料開放授權條款－第1版');
    expect(license).toContain('https://data.gov.tw/dataset/5961');
    expect(license).toContain('668c97e7fa4a4b86242fd7bf5c8be207c100e598b06d57d9a87267211410e0c1');
    expect(license).toContain('b588adc33ff981bdfd5db91ab11275051d826448dd50e3807f01281ba960d44f');
  });
  await step('TW-Sung 管中文；Em Num 是同一个文件、只管 0–9；字重都覆盖 1–1000（写了粗体浏览器也不描粗，ZX9）', () => {
    const [sung] = facesOf('TW-Sung');
    expect(facesOf('TW-Sung')).toHaveLength(1);
    expect(descriptor(sung!, 'src')).toBe(`url('./fonts/${SUNG}') format('truetype')`);
    expect(descriptor(sung!, 'unicode-range')).toBeUndefined();
    expect(descriptor(sung!, 'font-weight')).toBe('1 1000');
    const [num] = facesOf('Em Num');
    expect(descriptor(num!, 'src')).toBe(`url('./fonts/${SUNG}') format('truetype')`);
    expect(descriptor(num!, 'unicode-range')).toBe('U+0030-0039');
    expect(descriptor(num!, 'font-weight')).toBe('1 1000');
  });
});

test('英文：Source Serif Light、字宽 110%（品牌部《工作台字体需求》第 2 条，ZX3、ZX5）', async ({ step }) => {
  await step('随应用打包的是脚本生成的那一份（改名 Tangqi Serif Wide），OFL 许可跟着、写明改了什么', () => {
    const font = fontFile(SERIF);
    expect(font.subarray(0, 4).toString('latin1')).toBe('wOF2');
    // scripts/emenu-fonts.py en 用品牌部给的 SourceSerif4_18pt-Light.ttf 生成，同样的输入出同样的文件
    expect(sha256(font)).toBe('9e97c5c8564322cbba61098fa1f0a47cb20c8ff478361a5cbbb36513b0771ee6');
    const ofl = readFileSync(new URL('../src/client/features/emenu/fonts/OFL-SourceSerif.txt', import.meta.url), 'utf8');
    expect(ofl).toContain("Reserved Font Name 'Source'");
    expect(ofl).toContain('SIL OPEN FONT LICENSE Version 1.1');
    expect(ofl).toContain('horizontally scaled to 110%');
    const script = readFileSync(new URL('../scripts/emenu-fonts.py', import.meta.url), 'utf8');
    expect(script).toMatch(/^WGHT = 300\b/m);
    expect(script).toMatch(/^SCALE_X = 1\.1\b/m);
    expect(script).toContain("SERIF_SHA256 = 'e4266050c1643f076efe541b54bd69ca11cd16c39e0c2c5f525a9fd836cb69b8'");
    expect(ofl).toContain('Source Serif 4 18pt Light');
  });
  await step('Em En、Em Latin 只有正体一条（勾了斜体的由浏览器斜过来），字重覆盖 1–1000（页面写了粗体也是这一款 Light），数字不在范围里', () => {
    for (const family of ['Em En', 'Em Latin']) {
      const faces = facesOf(family);
      expect(
        faces.map((f) => descriptor(f, 'font-style')),
        family,
      ).toEqual(['normal']);
      for (const f of faces) {
        expect(descriptor(f, 'src'), family).toBe(`url('./fonts/${SERIF}') format('woff2')`);
        expect(descriptor(f, 'font-weight'), family).toBe('1 1000');
        for (const cp of [0x41, 0x7a, 0xe9, 0x20]) expect(covers(f, cp), `${family} U+${cp.toString(16)}`).toBe(true);
        for (let cp = 0x30; cp <= 0x39; cp++) expect(covers(f, cp), `${family} 数字`).toBe(false);
        expect(covers(f, 0x4e2d), `${family} 不管中文`).toBe(false);
      }
    }
    // 英文字体串带英文的弯引号、破折号、省略号；中文字体串里的 Em Latin 不带，中文标点照旧 TW-Sung
    const [en] = facesOf('Em En');
    const [latin] = facesOf('Em Latin');
    for (const cp of [0x201c, 0x201d, 0x2014, 0x2026]) {
      expect(covers(en!, cp)).toBe(true);
      expect(covers(latin!, cp)).toBe(false);
    }
  });
});

test('三串字体、工作台主题、顶栏量宽（ZX1–ZX5）', async ({ step }) => {
  await step('样式表：英文、菜名英文（衬线展示体）、中文三串都是 行框 → 数字 → 英文 → TW-Sung → 朱雀仿宋', () => {
    expect(stackOf('--em-en').slice(0, 5)).toEqual(EN_HEAD);
    expect(stackOf('--em-en-display').slice(0, 5)).toEqual(EN_HEAD);
    expect(stackOf('--em-zh').slice(0, 5)).toEqual(ZH_HEAD);
    // 以前的几款不再在字体串里，也不再打包
    for (const old of ['Lusitana', 'Average Sans', 'Playfair Display', 'Tangqi Brand En', 'Tangqi Brand Latin', 'Em Zh Num'])
      for (const v of ['--em-en', '--em-en-display', '--em-zh']) expect(stackOf(v), `${v} 里没有 ${old}`).not.toContain(old);
    expect(css).not.toMatch(/@import '@fontsource\//);
    // 不再给顶替字体补字距
    expect(css).toMatch(/\.emenu \.em-en \{\s*font-family: var\(--em-en\);\s*letter-spacing: 0;/);
    expect(css).toMatch(/\.emenu\[data-lang='en'\] \{\s*font-family: var\(--em-en\);\s*letter-spacing: 0;/);
  });
  await step('工作台主题：默认两项与样式表同一串；别的选项也先用这两款，系统字体只兜底', () => {
    const zhDefault = EMENU_SURFACE.fonts.zh.find((f) => f.key === EMENU_SURFACE.fonts.default.zh)!;
    const enDefault = EMENU_SURFACE.fonts.en.find((f) => f.key === EMENU_SURFACE.fonts.default.en)!;
    expect(split(zhDefault.stack)).toEqual(stackOf('--em-zh'));
    expect(split(enDefault.stack)).toEqual(stackOf('--em-en'));
    for (const f of EMENU_SURFACE.fonts.en) expect(split(f.stack).slice(0, 4), f.key).toEqual(EN_HEAD.slice(0, 4));
    for (const f of EMENU_SURFACE.fonts.zh) expect(split(f.stack).slice(0, 4), f.key).toEqual(ZH_HEAD.slice(0, 4));
  });
  await step('顶栏量分类字宽的两串与样式表一致（去掉行框字体）', () => {
    expect(split(/const EN_FONTS = "([^"]+)"/.exec(header)![1]!)).toEqual(stackOf('--em-en-display').slice(1));
    expect(split(/const ZH_FONTS = "([^"]+)"/.exec(header)![1]!)).toEqual(stackOf('--em-zh').slice(1));
  });
});
