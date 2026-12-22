import { parseYuan } from '@shared/money';
import { BOARD_CATEGORIES, type BoardBreakdown, type BoardPreview } from '@shared/board-preview';
import { unprocessable } from '../lib/errors';
import { readXlsx, serialToDate, type XlsxCell } from '../lib/xlsx-read';

type Line = Map<number, XlsxCell>;
const invalid = (message: string) => unprocessable('BOARD_PREVIEW_INVALID', message);

function sheetRows(buffer: Buffer) {
  // 复用受限的工作簿读取器，出错不回显工作簿内路径、公式、单元格内容。
  let book;
  try {
    book = readXlsx(buffer, { maxTotal: 24 * 1024 * 1024, maxNodes: 950_000, maxCells: 300_000, maxCols: 96, maxRow: 30_001 });
  } catch {
    throw invalid('无法读取工作簿。请用未加密的单日 .xlsx，最多 3 万行、96 列、30 万个单元格。');
  }
  if (book.sheets.length !== 1) throw invalid('请单独导出一张项目收入明细表，避免遗漏其他工作表。');
  const sheet = book.sheets[0]!;
  if (sheet.merges.length) throw invalid('明细表中有合并单元格，请导出无合并的明细。');
  return [...sheet.rows.entries()].sort(([a], [b]) => a - b);
}

function value(cell: XlsxCell | undefined, row: number, label: string): string {
  if (!cell || cell.type === 'error' || cell.type === 'boolean' || cell.formula !== null || !cell.value?.trim()) throw invalid(`第 ${row} 行「${label}」缺失或不是有效原值，请用原始明细。`);
  return cell.value.trim();
}

const normalize = (name: string) => name.replace(/\s/g, '').replace(/(?:（元）|\(元\))$/g, '');
function columns(header: Line) {
  const names = [...header].map(([index, cell]) => ({ index, name: normalize(value(cell, cell.row, '表头')) }));
  function find(required: boolean, ...aliases: string[]) {
    const hits = names.filter((n) => aliases.includes(n.name));
    if (hits.length > 1) throw invalid(`「${aliases[0]}」有多个候选列，请只保留一列。`);
    if (!hits.length && required) throw invalid(`缺少「${aliases[0]}」列，请检查明细表表头。`);
    return hits[0]?.index ?? -1;
  }
  return {
    day: find(true, '营业日期', '营业日'),
    order: find(true, '订单号'),
    tag: find(true, '手牌号'),
    item: find(true, '项目名称'),
    sales: find(true, '销售金额'),
    discount: find(true, '优惠金额', '优惠'),
    revenue: find(true, '销售收入', '金额'),
    store: find(false, '门店', '门店名称'),
    code: find(false, '门店编码', '门店代码'),
    category: find(false, '项目类别', '项目类型', '经营品类'),
    id: find(false, '项目明细ID', '明细行号', '明细ID'),
  };
}

function amount(line: Line, index: number, row: number, label: string) {
  const raw = value(line.get(index), row, label);
  const text = raw.replace(/^-/, '');
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) throw invalid(`第 ${row} 行「${label}」应为金额，最多两位小数。`);
  const cents = parseYuan(text);
  if (cents === null) throw invalid(`第 ${row} 行「${label}」金额超出范围。`);
  return raw.startsWith('-') ? -cents : cents;
}

function identifier(cell: XlsxCell | undefined, row: number, label: string) {
  const raw = value(cell, row, label);
  if (raw.length > 128 || /^[+-]?\d+(\.\d+)?e[+-]?\d+$/i.test(raw) || (cell?.type === 'number' && !/^\d{1,15}$/.test(raw)))
    throw invalid(`第 ${row} 行「${label}」可能丢失精度，请从原系统按文本重新导出。`);
  return raw.toUpperCase();
}

/** 纯预检。相同手牌可消费多次，同名同价不能据此删除。 */
export function previewBoard(buffer: Buffer, businessDate: string, store: { id: number; name: string; code: string }, capture?: (parts: BoardBreakdown) => void): BoardPreview {
  const [head, ...rows] = sheetRows(buffer);
  if (!head || !rows.length) throw invalid('表内没有项目明细。');
  const col = columns(head[1]);
  const orders = new Set<string>();
  const visits = new Map<string, number>();
  const groups = new Map<string, { visits: Set<string>; revenue: number }>();
  const categories = BOARD_CATEGORIES.map((name) => ({ name, visits: new Set<string>(), revenue: 0 }));
  const seen = new Set<string>();
  let revenue = 0,
    sales = 0,
    discount = 0,
    differenceLines = 0,
    repeatedLines = 0,
    negativeLines = 0;
  for (const [row, line] of rows) {
    const dayCell = line.get(col.day);
    const day = value(dayCell, row, '营业日期');
    const date =
      dayCell?.type === 'number' && /^\d+$/.test(day)
        ? serialToDate(Number(day))
        : day.replace(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/, (_, y: string, m: string, d: string) => [y, m.padStart(2, '0'), d.padStart(2, '0')].join('-'));
    if (date !== businessDate) throw invalid(`第 ${row} 行营业日期与所选日期不符，请按单个营业日导出。`);
    if ((col.store >= 0 && value(line.get(col.store), row, '门店') !== store.name) || (col.code >= 0 && value(line.get(col.code), row, '门店编码') !== store.code))
      throw invalid(`第 ${row} 行门店与当前门店不符，请核对后重新选择。`);
    const order = identifier(line.get(col.order), row, '订单号');
    const tag = identifier(line.get(col.tag), row, '手牌号');
    const item = value(line.get(col.item), row, '项目名称');
    if (item.length > 200) throw invalid(`第 ${row} 行项目名称过长。`);
    const net = amount(line, col.revenue, row, '销售收入');
    const gross = amount(line, col.sales, row, '销售金额');
    const off = amount(line, col.discount, row, '优惠金额');
    const key = col.id >= 0 ? JSON.stringify([order, identifier(line.get(col.id), row, '明细行号')]) : JSON.stringify([order, tag, item, gross, off, net]);
    if (seen.has(key)) {
      if (col.id >= 0) throw invalid(`第 ${row} 行在同一订单内明细编号重复，请核对原表。`);
      repeatedLines++;
    }
    seen.add(key);
    orders.add(order);
    const visit = JSON.stringify([order, tag]);
    visits.set(visit, (visits.get(visit) ?? 0) + net);
    const group = groups.get(order) ?? { visits: new Set<string>(), revenue: 0 };
    group.visits.add(visit);
    group.revenue += net;
    groups.set(order, group);
    if (col.category >= 0) {
      const name = value(line.get(col.category), row, '项目类别');
      const category = categories.find((c) => c.name === name);
      if (category) {
        category.visits.add(visit);
        category.revenue += net;
      }
    }
    revenue += net;
    sales += gross;
    discount += off;
    if (net !== gross - off) differenceLines++;
    if (net < 0) negativeLines++;
  }
  if (capture) {
    const team = { orders: 0, revenue: 0, visits: 0 };
    for (const group of groups.values()) {
      if (group.visits.size < 10) continue;
      team.orders++;
      team.visits += group.visits.size;
      team.revenue += group.revenue;
    }
    const tiers = Array.from({ length: 3 }, () => ({ visits: 0, revenue: 0 }));
    for (const spend of visits.values()) {
      const bucket = tiers[spend < 50_000 ? 0 : spend < 100_000 ? 1 : 2]!;
      bucket.visits++;
      bucket.revenue += spend;
    }
    capture({ team, tiers, categories: col.category < 0 ? null : categories.map((c) => ({ ...c, visits: c.visits.size })) });
  }
  return {
    businessDate,
    storeId: store.id,
    storeMatched: col.store >= 0 || col.code >= 0,
    lines: rows.length,
    orders: orders.size,
    visits: visits.size,
    revenue,
    perVisit: Math.round(revenue / visits.size),
    sales,
    discount,
    differenceLines,
    repeatedLines,
    negativeLines,
  };
}
