import { encode } from 'uqr';
import { isLabel, printWidth, type PaperData, type PrintBlock, type PrintLayout } from './print-design';
import { touchillMark } from './touchill-print';

export const dot = (value: number) => Math.round(value * 8);
export const families = {
  sans: 'Arial, "PingFang SC", "Heiti TC", "Noto Sans CJK SC", "Zhuque Fangsong (technical preview)", sans-serif',
  serif: 'Georgia, "Songti SC", "Noto Serif CJK SC", "Zhuque Fangsong (technical preview)", serif',
  round: '"Arial Rounded MT Bold", "Hiragino Maru Gothic Pro", "Noto Sans CJK SC", "Zhuque Fangsong (technical preview)", sans-serif',
  mono: '"Courier New", "PT Mono", "Heiti TC", "Noto Sans CJK SC", "Zhuque Fangsong (technical preview)", monospace',
};
export function rectangles(layout: PrintLayout, values: PaperData) {
  const fixed = isLabel(layout.type);
  let cursor = 12;
  const boxes = layout.blocks.map((entry) => {
    const { role } = entry;
    const raw = values[role] ?? '';
    const rows = typeof raw === 'string' ? [raw] : raw;
    const words =
      (['title', 'custom'].includes(role) || (role === 'brand' && fixed)) && entry.value
        ? [entry.value]
        : role === 'footer' && entry.value
          ? [...rows.filter(Boolean), entry.value]
          : rows.length
            ? rows
            : [''];
    const left = dot(entry.x),
      width = dot(entry.w);
    const rowHeight = dot(entry.h);
    const top = fixed ? dot(entry.y) : cursor + dot(entry.y);
    const height = fixed ? rowHeight : rowHeight * words.length;
    cursor = top + height;
    return { entry, words, left, top, width, height, rowHeight };
  });
  return { boxes, width: dot(printWidth(layout.type)), height: fixed ? dot(layout.type === 'compact' ? 30 : 70) : cursor + 24 };
}
function drawMark(context: CanvasRenderingContext2D, entry: PrintBlock, width: number, height: number, Path: typeof Path2D) {
  if (entry.vector) {
    const {
      box: [left, top, sourceWidth, sourceHeight],
      paths,
    } = entry.vector;
    const factor = Math.min(width / sourceWidth, height / sourceHeight);
    context.translate((width - sourceWidth * factor) / 2, (height - sourceHeight * factor) / 2);
    context.scale(factor, factor);
    context.translate(-left, -top);
    for (const path of paths) {
      context.save();
      context.transform(...path.matrix);
      context.fillStyle = path.white ? '#fff' : '#000';
      context.fill(new Path(path.d));
      context.restore();
    }
  } else {
    const scale = Math.min(width / touchillMark.width, height / touchillMark.height);
    const offset = (width - touchillMark.width * scale) / 2;
    for (let row = 0; row < touchillMark.height; row++)
      for (let col = 0; col < touchillMark.width; col++)
        if (touchillMark.bytes[(row * touchillMark.width) / 8 + (col >> 3)]! & (128 >> (col % 8)))
          context.fillRect(Math.floor(offset + col * scale), Math.floor(row * scale), Math.ceil(scale), Math.ceil(scale));
  }
}
export function paint(context: CanvasRenderingContext2D, layout: PrintLayout, values: PaperData, Path: typeof Path2D, resolveFont?: ((text: string) => string) | null) {
  const frame = rectangles(layout, values);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, frame.width, frame.height);
  const issues: string[] = [];
  for (const { entry, words, left, top, width, height, rowHeight } of frame.boxes) {
    const { role } = entry;
    context.save();
    context.translate(left, top);
    context.beginPath();
    context.rect(0, 0, width, height);
    context.clip();
    context.fillStyle = '#000';
    if (role === 'logo' || role === 'art') drawMark(context, entry, width, height, Path);
    else if (role === 'line') context.fillRect(0, 0, width, height);
    else if (role === 'dash') {
      for (let col = 0; col < width; col += 15) context.fillRect(col, 0, 8, height);
    } else if (role === 'qr') {
      if (words[0]) {
        const matrix = encode(words[0], { ecc: 'M', border: 4 });
        const unit = Math.floor(Math.min(width, height) / matrix.size);
        if (unit < 2) issues.push('二维码太小');
        const offset = Math.floor((width - matrix.size * unit) / 2);
        matrix.data.forEach((row, index) =>
          row.forEach((dark, col) => {
            if (dark) context.fillRect(offset + col * unit, offset + index * unit, unit, unit);
          }),
        );
      }
    } else {
      if (entry.invert) {
        context.beginPath();
        context.roundRect(0, 0, width, height, 5);
        context.fill();
        context.fillStyle = '#fff';
      }
      const padding = entry.invert ? 5 : 0;
      context.textBaseline = 'middle';
      const draw = (text: string, start: number, available: number, center: number, align: PrintBlock['align']) => {
        if (!text) return;
        const family = resolveFont?.(text) ?? families[entry.face];
        let size = dot(entry.size);
        const setFont = () => {
          context.font = (entry.bold ? '700 ' : '400 ') + size + 'px ' + family;
        };
        setFont();
        while (context.measureText(text).width > available && size > 16) {
          size--;
          setFont();
        }
        if (context.measureText(text).width > available * 1.25) issues.push('文字过长，请加宽或调整字号');
        context.textAlign = align;
        context.fillText(text, start + (align === 'right' ? available : align === 'center' ? available / 2 : 0), center, available);
      };
      words.forEach((value, index) => {
        const [first, ...rest] = value.split('\t');
        const right = rest.join(' ');
        const center = rowHeight * (index + 0.5);
        const available = width - 2 * padding;
        if (right) {
          const side = Math.min(available * 0.46, Math.max(available * 0.24, Array.from(right).length * dot(entry.size) * 0.75));
          draw(first!, padding, available - side - 6, center, 'left');
          draw(right, width - padding - side, side, center, 'right');
        } else draw(first!, padding, available, center, entry.align);
      });
    }
    context.restore();
  }
  return issues[0] ?? '';
}
