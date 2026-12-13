import { EscPos } from './escpos';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readdirSync } from 'node:fs';
import { PRINT_PAYLOAD_MAX_BYTES } from '@shared/devices';
import type { PrintLayout, PaperData } from '@shared/print-design';
import { rectangles, paint } from '@shared/print-painter';

// 只有启用定制版式时才加载绘图引擎，短缺字体或过长单据继续使用原生指令。
const load = createRequire(import.meta.url);
let ready = false;
export function printRaster(layout: PrintLayout, values: PaperData) {
  const { width, height } = rectangles(layout, values);
  const trim = layout.type === 'portrait' ? 8 : 0;
  const printable = width - 2 * trim;
  if (height > 4096) return null;
  try {
    const { createCanvas, GlobalFonts, Path2D } = load('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
    if (!ready) {
      if (!GlobalFonts.has('Heiti TC') && !GlobalFonts.has('Noto Sans CJK SC')) {
        const dir = join(dirname(load.resolve('@free-fonts/zhuque-fangsong/package.json')), 'fonts');
        for (const file of readdirSync(dir)) if (file.endsWith('.woff2')) GlobalFonts.registerFromPath(join(dir, file));
        if (!GlobalFonts.has('Zhuque Fangsong (technical preview)')) return null;
      }
      ready = true;
    }
    const ctx = createCanvas(width, height).getContext('2d');
    const issue = paint(ctx as unknown as CanvasRenderingContext2D, layout, values, Path2D as unknown as typeof globalThis.Path2D);
    if (issue) return null;
    const rgba = ctx.getImageData(trim, 0, printable, height).data;
    const bytes = new Uint8Array((printable * height) / 8);
    for (let j = 0; j < bytes.length; j++) {
      let val = 0;
      for (let k = 0; k < 8; k++) if (rgba[j * 32 + k * 4]! < 150) val |= 128 >> k;
      bytes[j] = val;
    }
    return { width: printable, height, bytes };
  } catch {
    return null;
  }
}

// 空白行转走纸，带内容的行按条带送出，不截断超过任务上限的票据。
export function renderReceipt(layout: PrintLayout, values: PaperData) {
  const img = printRaster(layout, values);
  if (!img) return null;
  const { bytes, width, height } = img;
  const p = new EscPos().init();
  const stride = width / 8;
  const blank = (row: number) => !bytes.subarray(row * stride, (row + 1) * stride).some(Boolean);
  for (let start = 0; start < height; ) {
    const skip = blank(start);
    let end = start + 1;
    while (end < height && end - start < 255 && blank(end) === skip) end++;
    if (skip) p.feedDots(end - start);
    else p.bitmap({ width, height: end - start, bytes: bytes.subarray(start * stride, end * stride) });
    start = end;
  }
  return p.bytes().length <= PRINT_PAYLOAD_MAX_BYTES - 2048 ? p : null;
}
