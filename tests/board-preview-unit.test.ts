import { describe, expect, it } from 'vitest';
import { buildXlsx } from '../src/server/lib/xlsx';
import { previewBoard } from '../src/server/modules/board-preview';

const headers = ['营业日期', '订单号', '手牌号', '项目名称', '销售金额(元)', '优惠金额（元）', '销售收入(元)', '门店'];
const day = '2026-01-01';
const store = { id: 3, name: '测试甲店', code: 'S3' };
const line = [day, 'A001', '001', '项目甲', '1,200.10', 10.1, 1190, store.name];
function preview(rows: (number | string)[][], names = headers) {
  return previewBoard(buildXlsx({ name: '明细', columns: names.map((header) => ({ header })), rows }), day, store);
}
describe('董事会单营业日预检', () => {
  it('同一订单按手牌去重，跨订单分开，保留零元与负数，明细不回传', () => {
    const result = preview([
      line,
      [46023, 'a001', '001', '项目乙', -40, 0, -40, store.name],
      ['2026/1/1', 'A001', '002', '项目丙', 0, 0, 0, store.name],
      [day, 'A002', '001', '项目丁', 5.05, 0, 5.05, store.name],
    ]);
    expect(result).toEqual({
      businessDate: day,
      storeId: 3,
      storeMatched: true,
      lines: 4,
      orders: 2,
      visits: 3,
      revenue: 115505,
      perVisit: 38502,
      sales: 116515,
      discount: 1010,
      differenceLines: 0,
      repeatedLines: 0,
      negativeLines: 1,
    });
  });
  it('同价多次消费保留并提示，缺店名不宣称已校验，差额不平账', () => {
    const row = [...line.slice(0, 6), '1189.99'];
    expect(preview([row, row], headers.slice(0, 7))).toMatchObject({ storeMatched: false, repeatedLines: 1, revenue: 237998, differenceLines: 2 });
  });
  it('重复明细编号拒绝，真实多次消费可并存', () => {
    const names = [...headers, '明细ID'];
    expect(() =>
      preview(
        [
          [...line, '1'],
          [...line, '1'],
        ],
        names,
      ),
    ).toThrow('编号重复');
    expect(
      preview(
        [
          [...line, '1'],
          [...line, '2'],
        ],
        names,
      ),
    ).toMatchObject({ lines: 2, repeatedLines: 0, visits: 1 });
  });
  it.each([
    [0, '2026-01-02', '营业日期'],
    [1, '', '订单号'],
    [1, 1234567890123456, '精度'],
    [2, '1e15', '精度'],
    [2, '', '手牌号'],
    [3, '', '项目名称'],
    [4, '12,3', '销售金额'],
    [5, '0.001', '优惠金额'],
    [6, '', '销售收入'],
    [7, '测试乙店', '门店'],
  ] as const)('第二条明细的第 %i 列有误，整表拒绝（%s）', (index, val, field) => {
    const bad = [...line];
    bad[index] = val;
    expect(() => preview([line, bad])).toThrow(new RegExp('第 3 行.*' + field));
  });
  it('拒绝空表、坏文件和歧义表头', () => {
    expect(() => preview([])).toThrow('没有项目明细');
    expect(() => previewBoard(Buffer.from('invalid'), day, store)).toThrow('无法读取工作簿');
    expect(() => preview([line], headers.slice(0, 6))).toThrow('缺少「销售收入」');
    expect(() => preview([line], [...headers, '金额'])).toThrow('多个候选列');
  });
});
