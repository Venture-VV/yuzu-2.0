import { encode } from 'uqr';
import type { CupLabels } from './dining';
import { pickupLabel } from './dining-meals';
import type { LabelPaper } from './label-paper';

export function supportsTouchillPaper(paper: LabelPaper) {
  return (paper.widthMm === 40 && paper.heightMm === 30) || (paper.widthMm === 50 && paper.heightMm === 70);
}

export interface PrintBitmap {
  width: number;
  height: number;
  bytes: Uint8Array;
}

function brandMark(width: number, base64: string): PrintBitmap {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  return { width, height: (bytes.length * 8) / width, bytes };
}

const smallMark = brandMark(
  40,
  'AAB/n8AAAH//wAAAP/+Af/gB8AB//A/f/jAAH//+AAMf//4P/wHDjg//A4cOAAAHDgx8AA4eDH/8HDwcP/x4eDgAAfH3+AADw8fwAAAAg4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAQPAgAAB//+ADAD//wEOQBw8AY5v+B/xzn////HMcAADgYxhwHGBjGH/8YGMYYAxj4xh//GP/2H/8Yf+AYABgAAAA/+AAAAD/wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA99k9loxkeUGWjGR5QfaMZkllloxjzz2W/wAAAAAA',
);
export const touchillMark = brandMark(
  72,
  'AAAAA/gAAPwAAAAAA/////wAAAAAAf////wAAAAAAf////gAAAAAAP////AAP8AAAAAP+AAAP///gAB/wAAAP///gAP/AAP8H///gD/////8D///AD/////8AAAAAD/////8AAAAAB/////8AAAH+AA+A+A8Af//+AB+A+A8Af//+AD8B8B8Af//8AD4D8B4AAAP8AHwD4B4AAAAAAPgHwB4EAAAAA/APgD4P/wAAB+AfAD4P///gD8A/AHwH///gP4D+AHwH///AfwH8APgD/AAB/gfwA/gAAAAP+B/j//AAAAAf8D/B/8AAAAAPwB8B/4AAAAADAAQA/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAcAAAAAAAAAAA+AAAAAAAAD/B+APgAAAAAD/////gAAIAAD/////AAAOAAB/////AAAPgAAA/B+AABgPhgAB+AfAAB4Ph4AD4APwAB8Ph9//wD///B8Ph9///////B8Ph8//////+B8Ph8f/////8B8Hh8AAAAAPgA8Hh8CAABwPgA8Hg8D///4PgA8Hg8D///8PgA8HA4D///4HgA4HA4DwAA4HgQ4HA4DwAA4Hg/8HA4D///4Hg///44D///4Hgf//44D///4Hgf//4wDgAAAPgAAAAADABgAPgAAAAAAAB///gAAAAAAAB///AAAAAAAAA//+AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA/x+GGH4wZnBw/z/GGP8wZnBwGHDGGcMwZnBwGGDmGYEwZnBwGGBmGYA/5nBwGOBmGYA/5nBwGGBmGYA45nBwGHDmOcOwZnBwGH/H8P8wZn9/GD+D4P4wZn9/AAAAAAAAAAAA',
);

function drinkCode(url: string, small: boolean): PrintBitmap {
  const matrix = encode(url, { ecc: 'M', border: 0 });
  const scale = Math.floor((small ? 74 : 111) / matrix.size);
  const height = matrix.size * scale;
  const width = Math.ceil(height / 8) * 8;
  const bytes = new Uint8Array((width / 8) * height);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < height; col++) {
      if (matrix.data[Math.floor(row / scale)]![Math.floor(col / scale)]) {
        const offset = (row * width) / 8 + (col >> 3);
        bytes[offset] = bytes[offset]! | (128 >> (col % 8));
      }
    }
  }
  return { width, height, bytes };
}

type LabelPart =
  | { kind: 'ink'; left: number; top: number; width: number; height: number; reverse: boolean }
  | { kind: 'image'; left: number; top: number; image: PrintBitmap }
  | { kind: 'text'; left: number; top: number; content: string; scale: number; height: number; number: boolean; white: boolean; width: number };

function clean(value: string) {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replaceAll('"', '”')
    .replaceAll('\\', '／')
    .trim();
}

function dots(content: string) {
  return Array.from(content).reduce((width, char) => width + (char.codePointAt(0)! < 128 ? 12 : 24), 0);
}

function linesOf(value: string, limit: number) {
  const lines: string[] = [];
  let row = '';
  for (const char of value) {
    if (dots(row + char) > limit) {
      lines.push(row);
      row = '';
    }
    row += char;
  }
  if (row) lines.push(row);
  return lines;
}

export function cupDestination(data: Pick<CupLabels, 'orderNo' | 'pickupNo' | 'where' | 'deliverRoom'>) {
  const location = clean(data.where);
  const room = clean(data.deliverRoom ?? '');
  const table = location.startsWith('桌 ') ? location.slice(2).trim() : '';
  const pickup = data.pickupNo == null ? '' : pickupLabel(data.pickupNo);
  if (table) {
    const serial = clean(data.orderNo).split('-').pop();
    return { head: table, kind: '桌台', place: serial ? '单号 ' + serial : location };
  }
  if (room) return { head: room, kind: '房间', place: location || '房 ' + room };
  return { head: pickup || clean(data.orderNo), kind: pickup ? '取餐' : '单号', place: location || clean(data.orderNo) };
}

export function touchillCup(data: CupLabels, item: CupLabels['labels'][number], paper: LabelPaper, timeZone: string) {
  if (!supportsTouchillPaper(paper)) return null;
  const small = paper.widthMm === 40;
  const width = small ? 320 : 384;
  const height = paper.heightMm * 8;
  const parts: LabelPart[] = [];
  const text = (left: number, top: number, content: string, scale = 1, tall = scale, number = false, white = false) =>
    parts.push({ kind: 'text', left, top, content, scale, number, white, width: dots(content) * scale, height: tall * (number ? 20 : 24) });
  const rule = (left: number, top: number, width: number, height: number, reverse = false) => parts.push({ kind: 'ink', left, top, width, height, reverse });
  const when = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(data.createdAt));
  const { head, place } = cupDestination(data);
  const seq = item.seq + '/' + data.total;
  const drink = clean(item.name);
  const notes = linesOf(clean(item.note), small ? 204 : 336);
  const names = linesOf(drink, small ? 288 : 336);
  const headRows = linesOf(head, small ? 120 : 216);
  if (!head || headRows.length > 2 || names.length !== 1 || notes.length > 2 || dots(place) > (small ? 204 : 216) || dots(seq) > 108) return null;
  const badge = small ? ([12, 10, 128, 52] as const) : ([16, 44, 240, 88] as const);
  const [left, top, badgeWidth, badgeHeight] = badge;
  const numeric = /^[A-Za-z0-9-]+$/.test(head);
  const scale = Math.min(small ? 2 : 3, Math.floor((badgeWidth - 8) / dots(head)));
  const tall = small ? (numeric ? 2 : 1) : 3;
  if (headRows.length === 1) text(left + Math.floor((badgeWidth - dots(head) * scale) / 2), top + Math.floor((badgeHeight - tall * (numeric ? 20 : 24)) / 2), head, scale, tall, numeric, true);
  else headRows.forEach((row, index) => text(left + Math.floor((badgeWidth - dots(row)) / 2), top + (small ? 2 : 20) + index * 24, row, 1, 1, numeric, true));
  rule(left, top, badgeWidth, badgeHeight, true);
  parts.push({ kind: 'image', left: small ? 268 : 292, top: small ? 10 : 42, image: small ? smallMark : touchillMark });
  text(small ? 144 : 16, small ? 10 : 152, '小天使水吧');
  text(small ? 144 : 308, small ? 40 : 154, when, 1, 1, true);
  rule(small ? 12 : 16, small ? 70 : 195, small ? 296 : 352, 3);
  const nameScale = dots(drink) * 2 <= (small ? 288 : 336) ? 2 : 1;
  text(small ? 14 : 16, small ? 80 : 230, drink, nameScale, 2);
  notes.forEach((note, index) => text(small ? 14 : 16, (small ? 132 : 324) + (notes.length === 1 ? 8 : 0) + index * 26, note));
  const shared = dots(place) + dots(seq) + 12 <= 204;
  if (!small || shared) for (let pos = small ? 14 : 16; pos < (small ? 210 : 360); pos += 16) rule(pos, small ? 186 : 386, 8, 2);
  if (small) {
    if (!shared && notes.length === 2) return null;
    text(14, shared ? 201 : 166, place);
    text(218 - dots(seq), 201, seq, 1, 1, true);
  } else {
    text(16, 416, place);
    text(16, 475, '杯序');
    text(82, 464, seq, dots(seq) <= 72 ? 2 : 1, 2, true);
  }
  if (item.drinkUrl && /^https:\/\/[!-~]{1,72}$/.test(item.drinkUrl)) {
    const image = drinkCode(item.drinkUrl, small);
    parts.push({ kind: 'image', left: Math.floor((small ? 272 : 307) - image.height / 2), top: Math.floor((small ? 184 : 464) - image.height / 2), image });
  }
  return { width, height, parts };
}
