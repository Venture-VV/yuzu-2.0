// 桌台批量导入的模板与「新建桌台」对得上（店主 2026-12-14，TZ17：「模版填写信息跟新建桌台要填写的信息不匹配导致导入失败」）：
//   · 模板的列名、先后与「新建桌台」弹窗的标签一样，只有桌号必填；以后改了弹窗或模板的一边，这里变红；
//   · 填写须知每一列都写到；
//   · 一格一格的读法与弹窗的输入框同一个范围（座位 1–99、排序 0–9999、低消最多 ¥1,000,000、服务费最多 30%），
//     Excel 百分比格式存的服务费（10% 存成 0.1）看不准、不猜。
// 不要数据库。

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { test } from './steps';
import { TABLE_IMPORT_COLUMNS, TABLE_IMPORT_REQUIRED_COLUMNS, TABLE_LIST_COLUMNS, TABLE_LIST_NOTES, tableMinSpendOf, tableSeatsOf, tableServiceFeeOf, tableSortOf } from '../src/shared/tables-import';
import { isTableListHeader } from '../src/shared/space-import';

test('模板与「新建桌台」一样', async ({ step }) => {
  await step('列名、先后与「新建桌台」弹窗（DiningSection.tsx 的 TableDialog）的标签一样', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'client', 'features', 'admin', 'DiningSection.tsx'), 'utf8');
    const start = src.indexOf('function TableDialog(');
    expect(start).toBeGreaterThan(0);
    const end = src.indexOf('\nfunction ', start + 1);
    const dialog = src.slice(start, end < 0 ? undefined : end);
    const labels = [...dialog.matchAll(/<Field label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toEqual([...TABLE_IMPORT_COLUMNS]);
  });
  await step('下载的模板就是这七列，只有桌号必填；表头少列时要的是原来四列（旧表也有）', () => {
    expect(TABLE_LIST_COLUMNS.map((c) => c.name)).toEqual([...TABLE_IMPORT_COLUMNS]);
    expect(TABLE_LIST_COLUMNS.filter((c) => c.required).map((c) => c.name)).toEqual(['桌号']);
    expect(TABLE_IMPORT_REQUIRED_COLUMNS).toEqual(['桌号', '分区', '座位', '包房房型']);
  });
  await step('填写须知每一列都写到', () => {
    for (const c of TABLE_IMPORT_COLUMNS) expect(TABLE_LIST_NOTES).toContain(`${c}：`);
  });
  await step('新模板、旧表放到空间台账都认得出是《桌台列表》', () => {
    expect(isTableListHeader([...TABLE_IMPORT_COLUMNS])).toBe(true);
    expect(isTableListHeader(['桌台号', '桌台类型', '消费分区', '标准用餐人数'])).toBe(true);
    expect(isTableListHeader(['房号', '房间类型'])).toBe(false);
  });
});

test('一格一格的读法（与弹窗的输入框同一个范围）', async ({ step }) => {
  await step('座位：空着按 4，1–99，「6人」「６」「6.0」都认', () => {
    expect(['', '6', '6人', ' 6 位', '６', '6.0', '99'].map(tableSeatsOf)).toEqual([4, 6, 6, 6, 6, 6, 99]);
    expect(['0', '100', '四', '-1', '2.5'].map(tableSeatsOf)).toEqual([null, null, null, null, null]);
  });
  await step('排序：空着按 0，0–9999 的整数', () => {
    expect(['', '0', '12', '9999', '3.0'].map(tableSortOf)).toEqual([0, 0, 12, 9999, 3]);
    expect(['10000', '-1', '一', '1.5'].map(tableSortOf)).toEqual([null, null, null, null]);
  });
  await step('低消（元）→ 分：空着、「不设」为 0；带¥、千分位、「元」、全角都认；最多 ¥1,000,000；不用浮点数', () => {
    expect(['', '不设', '800', '800.5', '¥1,280.50', '800元', '８００', '0.1', '1000000'].map(tableMinSpendOf)).toEqual([0, 0, 80000, 80050, 128050, 80000, 80000, 10, 100_000_000]);
    expect(['八百', '-1', '800.123', '1000000.01'].map(tableMinSpendOf)).toEqual([null, null, null, null]);
  });
  await step('服务费（%）→ 万分之几：空着跟门店默认、「不收」与 0 不收；带「%」的不到 1% 也认，没带的 0.1 看不准', () => {
    expect(['', '不收', '0', '10', '10%', '12.5', '３０', '0.5%', '0%'].map(tableServiceFeeOf)).toEqual([
      { bp: null },
      { bp: 0 },
      { bp: 0 },
      { bp: 1000 },
      { bp: 1000 },
      { bp: 1250 },
      { bp: 3000 },
      { bp: 50 },
      { bp: 0 },
    ]);
    expect(['0.1', '0.15', '0.99'].map(tableServiceFeeOf)).toEqual(['unclear', 'unclear', 'unclear']);
    expect(['31', '30.01', '十', '-5', '10.123', '无'].map(tableServiceFeeOf)).toEqual(['bad', 'bad', 'bad', 'bad', 'bad', 'bad']);
  });
});
