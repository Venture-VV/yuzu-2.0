import { SaxesParser } from 'saxes';
import type { VectorMark } from '@shared/print-design';

// 只提取单色轮廓，不把上传的文档挂到页面或保存。
export async function readMark(file: File): Promise<VectorMark> {
  if (file.size > 128000) throw Error('请将 SVG 简化至 128 KB 以内');
  const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|\b(?:href|src)\s*=|\bon[a-z]+\s*=|<(?:script|foreignObject|image|style)\b/i.test(source)) throw Error('请只保留本地的单色矢量路径');
  const fail = '请先将文字、描边和图形转为单色填充路径后再导出';
  const parser = new SaxesParser({ xmlns: false });
  const paths: VectorMark['paths'] = [];
  const stack: { matrix: DOMMatrix; fill: string }[] = [];
  let box: VectorMark['box'] | undefined;
  parser.on('doctype', () => {
    throw Error(fail);
  });
  parser.on('opentag', ({ name: tag, attributes: attrs }) => {
    if (!stack.length) {
      if (tag !== 'svg') throw Error('请使用有效的 SVG 文件');
      const view = (attrs.viewBox ?? '')
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      if (view.length !== 4 || !view.every(Number.isFinite) || view[2]! <= 0 || view[3]! <= 0) throw Error('请导出包含 viewBox 的 SVG');
      box = [view[0]!, view[1]!, view[2]!, view[3]!];
    } else if (tag === 'svg' || stack.length > 64) throw Error(fail);
    const parent = stack.at(-1);
    let matrix = parent?.matrix ?? new DOMMatrix();
    if (attrs.transform) {
      // 由浏览器只解析受限的数值变换，不将用户文件作为 DOM 加载。
      const transform = attrs.transform.trim();
      if (!/^(?:(?:matrix|translate|scale|rotate|skewX|skewY)\([+.,0-9eE\s-]+\)[,\s]*)+$/.test(transform)) throw Error(fail);
      const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      group.setAttribute('transform', transform);
      const t = group.transform.baseVal.consolidate();
      if (!t) throw Error(fail);
      matrix = matrix.multiply(DOMMatrix.fromMatrix(t.matrix));
    }
    const style = Object.fromEntries((attrs.style ?? '').split(';').map((s) => s.split(':').map((v) => v.trim())));
    const fill = style.fill || attrs.fill || parent?.fill || '';
    if (attrs['clip-path'] || attrs.mask || attrs.class || (style.stroke || attrs.stroke || 'none') !== 'none') throw Error(fail);
    stack.push({ matrix, fill });
    if (['svg', 'g', 'desc', 'title', 'metadata'].includes(tag)) return;
    if (!['path', 'rect', 'circle', 'ellipse', 'polygon'].includes(tag) || paths.length >= 160) throw Error(fail);
    const number = (key: string) => Number(attrs[key] ?? 0);
    let d = attrs.d ?? '';
    if (tag === 'rect') d = 'M' + number('x') + ' ' + number('y') + 'h' + number('width') + 'v' + number('height') + 'h-' + number('width') + 'Z';
    if (tag === 'polygon') d = 'M' + attrs.points + 'Z';
    if (tag === 'circle' || tag === 'ellipse') {
      const a = number('r') || number('rx'),
        b = number('r') || number('ry');
      const arc = 'a' + a + ' ' + b + ' 0 1 0 ';
      d = 'M' + (number('cx') - a) + ' ' + number('cy') + arc + 2 * a + ' 0' + arc + -2 * a + ' 0Z';
    }
    if (fill === 'none' || fill.includes('url(') || !/^\s*[Mm][MmLlHhVvCcSsQqTtAaZz0-9eE+.,\s-]+$/.test(d) || d.length > 32000) throw Error(fail);
    paths.push({ d, white: /^(white|#fff|#ffffff|rgb\(255,\s*255,\s*255\))$/i.test(fill), matrix: [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f] });
  });
  parser.on('closetag', () => {
    stack.pop();
  });
  parser.write(source).close();
  if (!box || !paths.length || paths.length > 160) throw Error('请使用 1 到 160 条矢量路径');
  return { box, paths };
}
export function transformMark(mark: VectorMark, turn: boolean): VectorMark {
  const [x, y, w, h] = mark.box;
  const transform = turn ? new DOMMatrix([0, 1, -1, 0, h + y, -x]) : new DOMMatrix([-1, 0, 0, 1, w + x, -y]);
  return {
    box: [0, 0, turn ? h : w, turn ? w : h],
    paths: mark.paths.map((path) => {
      const { a, b, c, d, e, f } = transform.multiply(new DOMMatrix(path.matrix));
      return { ...path, matrix: [a, b, c, d, e, f] };
    }),
  };
}
