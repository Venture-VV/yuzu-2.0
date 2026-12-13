import type { VectorMark } from '@shared/print-design';

// 只提取单色轮廓，不把上传的文档挂到页面或保存。
export async function readMark(file: File): Promise<VectorMark> {
  if (file.size > 128000) throw Error('请将 SVG 简化至 128 KB 以内');
  const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet|\b(?:href|src)\s*=|\bon[a-z]+\s*=|<(?:script|foreignObject|image|style)\b/i.test(source)) throw Error('请只保留本地的单色矢量路径');
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const svg = doc.documentElement as unknown as SVGSVGElement;
  if (svg.localName !== 'svg' || !svg.viewBox || doc.querySelector('parsererror')) throw Error('请使用有效的 SVG 文件');
  const { x, y, width, height } = svg.viewBox.baseVal;
  if (!width || !height) throw Error('请导出包含 viewBox 的 SVG');
  const paths: VectorMark['paths'] = [];
  for (const element of svg.querySelectorAll<SVGGraphicsElement>('*')) {
    const tag = element.localName;
    if (['svg', 'g', 'desc', 'title', 'metadata'].includes(tag)) continue;
    const fail = '请先将文字、描边和图形转为单色填充路径后再导出';
    if (!['path', 'rect', 'circle', 'ellipse', 'polygon'].includes(tag)) throw Error(fail);
    const number = (key: string) => Number(element.getAttribute(key) ?? 0);
    let d = element.getAttribute('d') ?? '';
    if (tag === 'rect') d = 'M' + number('x') + ' ' + number('y') + 'h' + number('width') + 'v' + number('height') + 'h-' + number('width') + 'Z';
    if (tag === 'polygon') d = 'M' + element.getAttribute('points') + 'Z';
    if (tag === 'circle' || tag === 'ellipse') {
      const a = number('r') || number('rx'),
        b = number('r') || number('ry');
      const arc = 'a' + a + ' ' + b + ' 0 1 0 ';
      d = 'M' + (number('cx') - a) + ' ' + number('cy') + arc + 2 * a + ' 0' + arc + -2 * a + ' 0Z';
    }
    let matrix = new DOMMatrix(),
      fill = '';
    for (let item: SVGGraphicsElement | null = element; item; item = item.parentElement as unknown as SVGGraphicsElement | null) {
      const t = item.transform?.baseVal.consolidate()?.matrix;
      if (t) matrix = matrix.preMultiplySelf(DOMMatrix.fromMatrix(t));
      fill ||= item.style.fill || item.getAttribute('fill') || '';
      if (item.hasAttribute('clip-path') || item.hasAttribute('mask') || item.hasAttribute('class') || (item.getAttribute('stroke') || 'none') !== 'none') throw Error(fail);
    }
    if (fill === 'none' || fill.includes('url(') || !/^\s*[Mm][MmLlHhVvCcSsQqTtAaZz0-9eE+.,\s-]+$/.test(d) || d.length > 32000) throw Error(fail);
    paths.push({ d, white: /^(white|#fff|#ffffff|rgb\(255,\s*255,\s*255\))$/i.test(fill), matrix: [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f] });
  }
  if (!paths.length || paths.length > 160) throw Error('请使用 1 到 160 条矢量路径');
  return { box: [x, y, width, height], paths };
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
