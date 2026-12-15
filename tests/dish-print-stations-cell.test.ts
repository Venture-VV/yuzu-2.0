// 零点菜品表「同时出单档口」一格的写法（店主 2026-12-14，docs/PENDING_DECISIONS.md TS10）：纯规则，不连库。
// 拦：括号里的顿号被当成两个档口、空着被当成去掉、写法不对照样导进去、整理后的写法与菜品编辑读回的不一样（导出导回不一致）。
import { expect } from 'vitest';
import { test } from './steps';
import { parsePrintStationsCell, printStationsCellOf } from '../src/shared/dish-print-stations';

const ok = (raw: string) => {
  const r = parsePrintStationsCell(raw);
  if (!r.ok) throw new Error(r.message);
  return r;
};
const bad = (raw: string) => {
  const r = parsePrintStationsCell(raw);
  expect(r.ok, raw).toBe(false);
  return r.ok ? '' : r.message;
};

test('同时出单档口一格', async ({ step }) => {
  await step('空着是不改，「无」「没有」「不要」是去掉', () => {
    expect(ok('  ')).toEqual({ ok: true, cell: { kind: 'keep' }, text: '' });
    for (const s of ['无', '没有', '不要']) expect(ok(s)).toEqual({ ok: true, cell: { kind: 'clear' }, text: '无' });
  });
  await step('顿号、逗号、分号、换行隔开；括号里的顿号不断开；半角括号也认；整理成菜品编辑读回的写法', () => {
    const r = ok('面点(饼),凉菜（酱料、葱丝）\n 卤水 ');
    expect(r.cell).toEqual({
      kind: 'set',
      list: [
        { name: '面点', task: '饼' },
        { name: '凉菜', task: '酱料、葱丝' },
        { name: '卤水', task: '' },
      ],
    });
    expect(r.text).toBe('面点（饼）、凉菜（酱料、葱丝）、卤水');
    // 导出写的与导入整理后的一样：导出导回原样
    expect(
      printStationsCellOf([
        { stationName: '面点', task: '饼' },
        { stationName: '卤水', task: '' },
      ]),
    ).toBe(ok('面点（饼）、卤水').text);
    expect(printStationsCellOf([])).toBe('');
  });
  await step('最多 3 个、不重复（不分大小写）、做什么最多 10 个字、括号要配对、括号后面不能再写字', () => {
    expect(bad('甲、乙、丙、丁')).toContain('最多 3 个');
    expect(bad('面点、面点（饼）')).toContain('写重复了');
    expect(bad('Bar、bar')).toContain('写重复了');
    expect(bad('面点（一二三四五六七八九十一）')).toContain('最多 10 个字');
    expect(bad('面点（饼')).toContain('括号没配对');
    expect(bad('面点）')).toContain('括号没配对');
    expect(bad('面点（饼）多')).toContain('看不懂');
  });
});
