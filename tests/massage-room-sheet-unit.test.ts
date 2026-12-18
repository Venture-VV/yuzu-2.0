import { expect, it } from 'vitest';
import { buildWorkbook } from '../src/server/lib/xlsx';
import { readXlsx } from '../src/server/lib/xlsx-read';
import { priceSheet as exportSheet } from '../src/server/modules/price-catalog/sheet-io';
import { parsePriceCatalog } from '../src/server/modules/price-catalog/parse';
import { massageWorkbook as workbook } from './price-workbook';
const parse = (buf: Buffer) => parsePriceCatalog(readXlsx(buf), { only: 'massage' });
it('旧表类型与新表支持房型，多种写法去重，未知和冲突要定位行列', () => {
  const old = parse(
    workbook(
      [
        ['加项', 'sPa 房/头疗房'],
        ['SPA', '房间'],
      ],
      true,
    ),
  );
  expect(old.issues.filter((i) => i.level === 'error')).toEqual([]);
  expect(old.entries[0]?.massageRoomTypes).toEqual(['SPA', '头疗']);
  expect(old.entries[1]?.massageRoomTypes).toBeUndefined();
  const wrong = parse(
    workbook([
      ['SPA', '房间', '按摩房'],
      ['加项', '房间', '头疗房、客房'],
      ['加项', '房间', '未知房'],
      ['助浴', '浴区', 'SPA房'],
    ]),
  );
  expect(wrong.issues.filter((i) => i.level === 'error').map((i) => [i.row, i.field])).toEqual([2, 3, 4, 5].map((n) => [n, '支持房型']));
  const entry = parse(workbook([['加项', '头疗房', '按摩房、踩背房/按摩房']])).entries[0]!;
  expect(entry.massageRoomTypes).toEqual(['按摩', '踩背']);
  expect(parse(buildWorkbook([exportSheet('massage', [entry], '合成')])).entries[0]?.massageRoomTypes).toEqual(entry.massageRoomTypes);
});
