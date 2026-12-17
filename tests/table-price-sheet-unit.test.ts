// 店主 2026-12-16 第 2 批 2g（FJ25、FJ49）：《台位与价格》的读法（@shared/table-price-sheet），不接数据库。
//   · 表头认法：有「台位类型」「台位号」；《房间与房价》照旧认；《娱乐设备》第 4 批起不收（FJ25），认出来写明改导这张；
//   · 收费保留台位原来的算法：按时长「39/2H，加钟/19.9」、按小时「20/1H/1H起开，每30分钟」、不收；写错的是那一行的问题；
//   · 导出的写法再读回来是同样的计费；一种台位几行收费写得不一样的报错。

import { describe, expect, it } from 'vitest';
import { retiredImportOf, spaceImportKindOf } from '../src/shared/space-import';
import { isTablePriceHeader, parseTableFee, parseTablePriceSheet, tableCodesText, tableFeeText, yuanText, type TableFee } from '../src/shared/table-price-sheet';

const HEADER = ['台位类型', '消费分区', '台位号', '收费方式', '收费标准', '收费项目', '开台费'];
const rowsOf = (lines: string[][]) => lines.map((cells, i) => ({ row: i + 2, cells }));

describe('《台位与价格》的表头', () => {
  it('有台位类型、台位号的是这张；《房间与房价》照旧认；《娱乐设备》认出来是不再收的', () => {
    expect(isTablePriceHeader(HEADER)).toBe(true);
    expect(isTablePriceHeader(['台位种类', '分区', '台号', '计费方式'])).toBe(true);
    expect(spaceImportKindOf(HEADER)).toBe('tablePrices');
    // 拦的缺陷：《娱乐设备》不收了还当成能导的表，或认不出来只报「不是房间」、不说改导哪一张
    for (const head of [
      ['设备号', '设备名称', 'mac地址', '英文名', '设备类型', '设备分组', '位置号', '消费分区'],
      ['设备类型', '设备号'],
    ]) {
      expect(spaceImportKindOf(head)).toBeNull();
      expect(retiredImportOf(head)).toMatchObject({ name: '娱乐设备', use: '台位与价格' });
    }
    // 《台位与价格》《房间与房价》不是不再收的（《房间列表》、房型台账 4b 起不收，在 room-price-sheet-unit.test.ts）
    for (const head of [HEADER, ['房型', '大类', '房间号']]) expect(retiredImportOf(head)).toBeNull();
    expect(spaceImportKindOf(['房型', '大类', '房间号'])).toBe('prices');
    expect(isTablePriceHeader(['台位类型', '消费分区'])).toBe(false);
  });
});

describe('台位的收费（FJ49：保留原来的算法）', () => {
  it('按时长：起步价含几小时，之后每段加钟（不写段长是 60 分钟）', () => {
    expect(parseTableFee('按时长', '39/2H，加钟/19.9')).toEqual({ fee: { mode: 'block', price: 3900, minMinutes: 120, stepMinutes: 60, extraPrice: 1990 }, errors: [] });
    expect(parseTableFee('起步+加钟', '39元/120分钟,加钟/10/30分钟').fee).toEqual({ mode: 'block', price: 3900, minMinutes: 120, stepMinutes: 30, extraPrice: 1000 });
    expect(parseTableFee('按时长', '39／2h  加钟19.9').fee).toEqual({ mode: 'block', price: 3900, minMinutes: 120, stepMinutes: 60, extraPrice: 1990 });
  });
  it('按小时：每小时价，起步与每段可以不写（起步 1 小时、每 30 分钟一段）', () => {
    expect(parseTableFee('按小时', '20/1H/2H起开，每60分钟').fee).toEqual({ mode: 'hourly', price: 2000, minMinutes: 120, stepMinutes: 60 });
    expect(parseTableFee('计时', '20/H').fee).toEqual({ mode: 'hourly', price: 2000, minMinutes: 60, stepMinutes: 30 });
    expect(parseTableFee('按小时', '15.5/小时，每15分钟').fee).toEqual({ mode: 'hourly', price: 1550, minMinutes: 60, stepMinutes: 15 });
  });
  it('不收、两列都空（不动）、写错的写明原因', () => {
    expect(parseTableFee('不收', '')).toEqual({ fee: null, errors: [] });
    expect(parseTableFee('', '')).toEqual({ fee: undefined, errors: [] });
    expect(parseTableFee('', '39/2H，加钟/19.9').errors).toEqual(['写了收费标准，要先写收费方式（按时长、按小时、不收）']);
    expect(parseTableFee('包场', '99').errors).toEqual(['收费方式「包场」看不懂，写按时长、按小时或不收']);
    expect(parseTableFee('不收', '20/H').errors).toEqual(['不收的收费标准空着']);
    expect(parseTableFee('按时长', '39/2H').errors[0]).toContain('看不懂');
    expect(parseTableFee('按时长', '39/2H，加钟/19.9/45分钟').errors).toEqual(['加钟每段只能是 15、30、60 分钟']);
    expect(parseTableFee('按时长', '39/12H，加钟/19.9').errors).toEqual(['起步价含的时长要在 1 分钟到 10 小时之间']);
    expect(parseTableFee('按时长', '39/2H，加钟/19.999').errors).toEqual(['价钱「19.999」写不对（最多 2 位小数）']);
    expect(parseTableFee('按小时', '20/1H，每20分钟').errors).toEqual(['每段只能是 15、30、60 分钟']);
  });
  it('元的写法：整元不带小数，角分照写（整数分算，不经过小数）', () => {
    expect([0, 5, 50, 1990, 1999, 3900, 100005, 10_000_000].map(yuanText)).toEqual(['0', '0.05', '0.5', '19.9', '19.99', '39', '1000.05', '100000']);
  });
  it('导出的写法再读回来一样', () => {
    const fees: TableFee[] = [
      { mode: 'block', price: 3900, minMinutes: 120, stepMinutes: 60, extraPrice: 1990 },
      { mode: 'block', price: 3990, minMinutes: 90, stepMinutes: 30, extraPrice: 1000 },
      { mode: 'hourly', price: 2000, minMinutes: 60, stepMinutes: 30 },
      { mode: 'hourly', price: 1555, minMinutes: 0, stepMinutes: 15 },
    ];
    expect(fees.map(tableFeeText)).toEqual(['39/2H，加钟/19.9', '39.9/90分钟，加钟/10/30分钟', '20/1H/1H起开，每30分钟', '15.55/1H/0分钟起开，每15分钟']);
    for (const f of fees) expect(parseTableFee(f.mode === 'block' ? '按时长' : '按小时', tableFeeText(f)).fee).toEqual(f);
  });
});

describe('一种台位在一个分区一行', () => {
  it('台位号区间展开；收费写在一行，其余行空着；收费项目、开台费（「不收」去掉）', () => {
    const p = parseTablePriceSheet(
      HEADER,
      rowsOf([
        ['台球', '三楼', 'TQ01—TQ03、TQ05', '按时长', '39/2H，加钟/19.9', '台球台费', '不收'],
        ['台球', 'VIP区', 'TQ08', '', '', '', ''],
        ['PS5', '三楼', 'PS01-03', '按小时', '20/H', '', ''],
        ['桌游', '三楼', 'ZY01', '', '', '', ''],
      ]),
    );
    expect(p.issues).toEqual([]);
    expect(p.types).toEqual(['台球', 'PS5', '桌游']);
    expect(p.lines.map((l) => [l.type, l.area, l.codes])).toEqual([
      ['台球', '三楼', ['TQ01', 'TQ02', 'TQ03', 'TQ05']],
      ['台球', 'VIP区', ['TQ08']],
      ['PS5', '三楼', ['PS01', 'PS02', 'PS03']],
      ['桌游', '三楼', ['ZY01']],
    ]);
    expect(p.fees).toEqual([
      { row: 2, type: '台球', fee: { mode: 'block', price: 3900, minMinutes: 120, stepMinutes: 60, extraPrice: 1990 }, item: '台球台费', openItem: null },
      { row: 4, type: 'PS5', fee: { mode: 'hourly', price: 2000, minMinutes: 60, stepMinutes: 30 }, item: undefined, openItem: undefined },
    ]);
    expect(tableCodesText(['TQ05', 'TQ02', 'TQ01', 'TQ03'])).toBe('TQ01—TQ03、TQ05');
  });
  it('写错的是那一行的问题；台位号重了、一种台位两行收费不一样都报', () => {
    const p = parseTablePriceSheet(
      HEADER,
      rowsOf([
        ['台球', '三楼', 'TQ01—TQ02', '按时长', '39/2H，加钟/19.9', '', ''],
        ['台球', '四楼', 'TQ09', '按时长', '49/2H，加钟/19.9', '', ''],
        ['PS5', '', 'PS01', '', '', '', ''],
        ['电竞标准单人机位区', '三楼', 'DJ01', '', '', '', ''],
        ['飞镖', '三楼', 'TQ02', '', '', '', ''],
        ['飞镖', '三楼', '1号', '', '', '', ''],
      ]),
    );
    expect(p.issues).toEqual([
      { row: 3, message: '「台球」在第 2 行已经写了收费，这一行写得不一样：一种台位的收费写在一行，其余几行空着' },
      { row: 4, message: '消费分区没填（写楼层，如「三楼」，或「楼层与区域」里已有的区域）' },
      { row: 5, message: '台位类型「电竞标准单人机位区」超过 8 个字' },
      { row: 6, message: '台位号 TQ02 和第 2 行重了' },
      { row: 7, message: '台位号「1号」写法不对（字母开头，后面是数字或字母，2–8 位）' },
    ]);
    // 有问题的行不算进来；第 3 行（收费不一样）的台位号照算，收费以第 2 行为准
    expect(p.lines.map((l) => l.row)).toEqual([2, 3]);
    expect(p.fees).toHaveLength(1);
  });
  it('表头少了必填的、只有表头的', () => {
    expect(parseTablePriceSheet(['台位类型', '台位号'], []).issues).toEqual([{ row: 1, message: '表头少了「消费分区」：请用导出的《台位与价格》改' }]);
    expect(parseTablePriceSheet(HEADER, []).issues).toEqual([{ row: 1, message: '表里只有表头，没有要导入的台位' }]);
  });
});
