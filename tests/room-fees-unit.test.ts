// 店主 2026-12-15 第 2 批（docs/ROOM_BILLING_1215.md 第 3.2、3.3 节）：房型收费方案的核对与写法，不要数据库。
//   · feePlanProblem：每类房间能选的收费方式、按小时 / 只卖套餐 / 过夜加钟点各要填的、套餐从少到多越长越贵、范围；
//   · feePlanText：照运营表（第 3.3 节）的写法；feePlanRulesText：开房规则那一列；
//   · 后台草稿：输入框的字换成分与整数、换收费方式带出初始值、价格总览的行与「收费」那一格。

import { describe, expect, it } from 'vitest';
import type { RoomCategoriesAdmin, RoomCategory } from '../src/shared/room-center';
import { defaultFeePlan, feeCellsOf, feePlanFits, feePlanProblem, feePlanRulesText, feePlanText, parseFeeCells, sameFeePlan, withFeeCells, type RoomFeePlan } from '../src/shared/room-fees';
import { parseRoomTypeSheet } from '../src/shared/room-types';
import { draftOf, feeCell, planOfDraft, priceRows, switchMode } from '../src/client/features/admin/roomFeePlanDraft';

const base: RoomFeePlan = { ...defaultFeePlan('service'), mode: 'none' };
const hourly = (hourPrice: number, pkg?: [number, number]): RoomFeePlan => ({
  ...base,
  mode: 'hourly',
  hourPrice,
  minHours: 2,
  autoPackage: !!pkg,
  packages: pkg ? [{ hours: pkg[0], price: pkg[1] }] : [],
});
const packages = (...list: [number, number][]): RoomFeePlan => ({ ...base, mode: 'package', corkage: true, packages: list.map(([hours, price]) => ({ hours, price })) });
const hotel = (night: number, hours: number, price: number): RoomFeePlan => ({ ...base, mode: 'hotel', nightPrice: night, graceMinutes: 15, packages: [{ hours, price }] });

describe('收费方案的核对', () => {
  it('运营表里的每一行都过得去（第 3.3 节）', () => {
    expect(feePlanProblem(hourly(8800, [12, 69900]), 'service')).toBeNull();
    expect(feePlanProblem(hourly(6800), 'party')).toBeNull();
    expect(feePlanProblem(packages([6, 99900], [12, 159900]), 'party')).toBeNull();
    expect(feePlanProblem(hotel(59900, 3, 39900), 'hotel')).toBeNull();
    expect(feePlanProblem(base, 'hall')).toBeNull();
    expect(feePlanProblem(base, 'service')).toBeNull();
  });

  it('每类房间只能选对应的收费方式', () => {
    expect(feePlanProblem(hourly(8800), 'hotel')).toBe('这类房间的收费只能选「过夜 + 钟点」');
    expect(feePlanProblem(hourly(8800), 'hall')).toBe('这类房间的收费只能选「不收房费」');
    expect(feePlanProblem(packages([6, 99900]), 'service')).toBe('这类房间的收费只能选「不收房费」「按小时」');
    expect(feePlanFits({ mode: 'hourly' }, 'service')).toBe(true);
    expect(feePlanFits({ mode: 'hourly' }, 'hotel')).toBe(false);
  });

  it('各方式要填的与不该填的', () => {
    expect(feePlanProblem({ ...hourly(8800), hourPrice: null }, 'service')).toBe('请填每小时价（¥0.01 到 ¥100,000）');
    expect(feePlanProblem({ ...hourly(8800), autoPackage: true }, 'service')).toBe('勾了「满额自动转」要填至少一档套餐');
    expect(feePlanProblem({ ...base, mode: 'package' }, 'party')).toBe('只卖套餐的房型至少填一档套餐');
    expect(feePlanProblem({ ...packages([6, 99900]), minHours: 2 }, 'party')).toBe('只卖套餐的房型不设起开时长');
    expect(feePlanProblem({ ...hotel(59900, 3, 39900), nightPrice: null }, 'hotel')).toBe('请填过夜价（¥0.01 到 ¥100,000）');
    expect(feePlanProblem({ ...base, packages: [{ hours: 6, price: 100 }] }, 'service')).toBe('不收房费的房型不填套餐');
    expect(feePlanProblem({ ...base, hourPrice: 8800 }, 'service')).toBe('只有按小时收费填每小时价');
    expect(feePlanProblem({ ...hourly(8800), nightPrice: 100 }, 'service')).toBe('只有客房填过夜价');
  });

  it('套餐从少到多、越长越贵；范围', () => {
    expect(feePlanProblem(packages([12, 159900], [6, 99900]), 'party')).toBe('套餐按小时数从少到多填，同样的小时数只填一档');
    expect(feePlanProblem(packages([6, 99900], [6, 109900]), 'party')).toBe('套餐按小时数从少到多填，同样的小时数只填一档');
    expect(feePlanProblem(packages([6, 99900], [12, 99900]), 'party')).toBe('12 小时的套餐要比 6 小时的贵');
    expect(feePlanProblem(packages([0, 100]), 'party')).toBe('套餐时长是 1–72 小时');
    expect(feePlanProblem(packages([73, 100]), 'party')).toBe('套餐时长是 1–72 小时');
    expect(feePlanProblem(packages([6, 0]), 'party')).toBe('套餐价要在 ¥0.01 到 ¥100,000 之间');
    expect(feePlanProblem(packages([1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7]), 'party')).toBe('套餐最多 6 档');
    expect(feePlanProblem(hourly(10_000_001), 'service')).toBe('请填每小时价（¥0.01 到 ¥100,000）');
    expect(feePlanProblem(hourly(10_000_000), 'service')).toBeNull();
    expect(feePlanProblem({ ...hourly(8800), minHours: 25 }, 'service')).toBe('起开时长是 0–24 小时');
    expect(feePlanProblem({ ...hourly(8800), graceMinutes: 60 }, 'service')).toBe('不加收的分钟数是 0–59');
  });
});

describe('收费方案的写法', () => {
  it('照运营表写', () => {
    expect(feePlanText(hourly(8800, [12, 69900]))).toBe('按小时 ¥88，起开 2 小时；12 小时 ¥699 满额转');
    expect(feePlanText(hourly(6800))).toBe('按小时 ¥68，起开 2 小时，不封顶');
    expect(feePlanText({ ...hourly(9950, [12, 69900]), autoPackage: false, minHours: 0 })).toBe('按小时 ¥99.50；12 小时 ¥699');
    expect(feePlanText(packages([6, 99900], [12, 159900]))).toBe('只卖套餐：6 小时 ¥999 / 12 小时 ¥1,599');
    expect(feePlanText(hotel(59900, 3, 39900))).toBe('过夜 ¥599；钟点 3 小时 ¥399');
    expect(feePlanText(base)).toBe('不收房费');
  });

  it('开房规则那一列', () => {
    expect(feePlanRulesText(hourly(8800, [12, 69900]))).toBe('每次问，整点后 10 分钟内不加收，做按摩开的房不计费');
    expect(feePlanRulesText({ ...packages([6, 99900]), openAsk: 'defer', freeForService: false, capacityBlock: true })).toBe('默认暂不计费，超出选的档 10 分钟内不升档，能挂开瓶费，超人数拦住');
    expect(feePlanRulesText(hotel(59900, 3, 39900))).toBe('每次问，钟点宽限 15 分钟，做按摩开的房不计费');
    expect(feePlanRulesText(base)).toBe('');
  });
});

describe('后台草稿', () => {
  it('摊成草稿再换回来不变；初始值按房间种类', () => {
    for (const [plan, source] of [
      [hourly(8800, [12, 69900]), 'service'],
      [packages([6, 99900], [12, 159900]), 'party'],
      [hotel(59900, 3, 39900), 'hotel'],
      [base, 'hall'],
    ] as const) {
      expect(planOfDraft(draftOf(plan, source), source)).toEqual(plan);
    }
    expect(draftOf(null, 'party')).toMatchObject({ mode: 'hourly', minHours: '2', graceMinutes: '10', hourPrice: '' });
    expect(draftOf(null, 'hotel')).toMatchObject({ mode: 'hotel', minHours: '0', graceMinutes: '15' });
    expect(draftOf(null, 'service').mode).toBe('none');
  });

  it('输入的字换成分与整数；填得不对说哪里', () => {
    const d = { ...draftOf(null, 'party'), hourPrice: '８８', packages: [{ hours: '12', price: '699.5' }], autoPackage: true };
    expect(planOfDraft(d, 'party')).toMatchObject({ hourPrice: 8800, packages: [{ hours: 12, price: 69950 }], autoPackage: true });
    expect(planOfDraft({ ...d, hourPrice: '' }, 'party')).toBe('每小时价填金额，例如 88 或 99.5');
    expect(planOfDraft({ ...d, minHours: '1.5' }, 'party')).toBe('起开时长填整数');
    expect(planOfDraft({ ...d, packages: [{ hours: '', price: '699' }] }, 'party')).toBe('第 1 档的小时数填整数');
    // 几档填的先后不要紧
    const two = {
      ...d,
      mode: 'package' as const,
      minHours: '0',
      autoPackage: false,
      hourPrice: '',
      packages: [
        { hours: '12', price: '1599' },
        { hours: '6', price: '999' },
      ],
    };
    expect(planOfDraft(two, 'party')).toMatchObject({
      packages: [
        { hours: 6, price: 99900 },
        { hours: 12, price: 159900 },
      ],
      hourPrice: null,
      graceMinutes: 10,
    });
    // 只卖套餐的「超出几分钟内不升档」照填的存（第 3 批 3a 按它升档）
    expect(planOfDraft({ ...two, graceMinutes: '20' }, 'party')).toMatchObject({ graceMinutes: 20 });
    // 不收房费：别的几样不送
    expect(planOfDraft({ ...d, mode: 'none' }, 'party')).toMatchObject({ mode: 'none', hourPrice: null, packages: [], minHours: 0, autoPackage: false });
  });

  it('换收费方式：起开、宽限还是初始值的换成新方式的初始值', () => {
    const none = draftOf(null, 'service');
    expect(switchMode({ ...none, minHours: '0' }, 'hourly')).toMatchObject({ mode: 'hourly', minHours: '2', graceMinutes: '10' });
    expect(switchMode({ ...none, minHours: '3' }, 'hourly').minHours).toBe('3');
    expect(switchMode({ ...none, graceMinutes: '10' }, 'hotel').graceMinutes).toBe('15');
    expect(switchMode({ ...none, graceMinutes: '15' }, 'hourly').graceMinutes).toBe('10');
    expect(switchMode({ ...none, graceMinutes: '5' }, 'hotel').graceMinutes).toBe('5');
    expect(switchMode({ ...none, graceMinutes: '15' }, 'package').graceMinutes).toBe('10');
  });

  it('价格总览：在用的房型康美养生在前，带房号；客房只有间数；「收费」那一格', () => {
    const cat = (id: number, name: string, source: RoomCategory['source'], active = true): RoomCategory => ({
      id,
      name,
      source,
      businessTypes: [],
      sortOrder: id,
      active,
      version: 1,
      orderOutlets: null,
      codePrefix: null,
      groupName: '',
      department: null,
      hotelRoomTypeId: null,
    });
    const d = {
      categories: [cat(1, '棋牌房', 'party'), cat(2, '双人足浴房', 'service'), cat(3, '客房小房间', 'hotel'), cat(4, '停用房', 'party', false)],
      spaces: [
        { spaceId: 11, code: 'Q301', categoryId: 1 },
        { spaceId: 12, code: 'F301', categoryId: 2 },
        { spaceId: 13, code: 'F302', categoryId: 2 },
      ],
      placement: [
        { id: 1, rooms: 1, department: 'leisure', home: 'leisure' },
        { id: 2, rooms: 2, department: 'kangmei', home: 'kangmei' },
        { id: 3, rooms: 7, department: 'kangmei', home: 'kangmei' },
        { id: 4, rooms: 0, department: 'leisure', home: 'leisure' },
      ],
    } as unknown as RoomCategoriesAdmin;
    expect(priceRows(d).map((r) => [r.category.name, r.rooms, r.roomCount])).toEqual([
      ['双人足浴房', ['F301', 'F302'], 2],
      ['客房小房间', [], 7],
      ['棋牌房', ['Q301'], 1],
    ]);
    expect(feeCell(undefined, 'service')).toEqual({ text: '未定价', warn: true });
    expect(feeCell(hourly(6800), 'party')).toEqual({ text: '按小时 ¥68，起开 2 小时，不封顶', warn: false });
    expect(feeCell(hourly(6800), 'hotel')).toEqual({ text: '按小时 ¥68，起开 2 小时，不封顶（种类改过，收费方式对不上，请改收费）', warn: true });
  });
});

describe('房型台账的收费四列（第 2 批 2b）', () => {
  const cells = (收费方式: string, 收费标准 = '', 套餐 = '', 能挂开瓶费 = '') => ({ 收费方式, 收费标准, 套餐, 能挂开瓶费 });

  it('运营表的写法都认得；四列都空不动', () => {
    expect(parseFeeCells(cells('按小时', '88/1H/2H起开', '699/12H'))).toEqual({
      fee: { mode: 'hourly', hourPrice: 8800, minHours: 2, nightPrice: null, packages: [{ hours: 12, price: 69900 }], corkage: false },
      errors: [],
    });
    expect(parseFeeCells(cells('按小时', '６８元 / 小时，2小时起开')).fee).toMatchObject({ hourPrice: 6800, minHours: 2, packages: [] });
    expect(parseFeeCells(cells('按小时', '99.5/1h')).fee).toMatchObject({ hourPrice: 9950, minHours: 0 });
    expect(parseFeeCells(cells('只卖套餐', '', '1599/12小时、999/6H', '是')).fee).toEqual({
      mode: 'package',
      hourPrice: null,
      minHours: 0,
      nightPrice: null,
      packages: [
        { hours: 6, price: 99900 },
        { hours: 12, price: 159900 },
      ],
      corkage: true,
    });
    expect(parseFeeCells(cells('过夜 ＋ 钟点', '￥599/晚', '399/3H')).fee).toMatchObject({ mode: 'hotel', nightPrice: 59900, packages: [{ hours: 3, price: 39900 }] });
    expect(parseFeeCells(cells('不收房费')).fee).toMatchObject({ mode: 'none', packages: [], corkage: false });
    expect(parseFeeCells(cells(''))).toEqual({ fee: null, errors: [] });
  });

  it('看不懂的写明哪里', () => {
    expect(parseFeeCells(cells('', '88/1H')).errors).toEqual(['写了收费标准、套餐或开瓶费，要先写收费方式（不收房费、按小时、只卖套餐、过夜 + 钟点）']);
    expect(parseFeeCells(cells('包月')).errors).toEqual(['收费方式「包月」看不懂，写不收房费、按小时、只卖套餐或过夜 + 钟点']);
    expect(parseFeeCells(cells('按小时')).errors).toEqual(['按小时要在收费标准里写每小时价，例如 88/1H/2H起开']);
    expect(parseFeeCells(cells('按小时', '八十八')).errors).toEqual(['收费标准「八十八」看不懂，按小时写成 88/1H/2H起开（每小时 88、起开 2 小时）或 88/1H']);
    expect(parseFeeCells(cells('只卖套餐', '999', '999/6H')).errors).toEqual(['只卖套餐的几档写在「套餐」里，收费标准空着']);
    expect(parseFeeCells(cells('只卖套餐', '', '6小时999')).errors).toEqual(['套餐「6小时999」看不懂，写成 699/12H（12 小时 699），几档用顿号隔开']);
    expect(parseFeeCells(cells('不收房费', '', '699/12H')).errors).toEqual(['不收房费的套餐空着']);
    expect(parseFeeCells(cells('只卖套餐', '', '999/6H', '看情况')).errors).toEqual(['能挂开瓶费「看情况」看不懂，写「是」或空着']);
  });

  it('合到原来的方案上只换四列管的；按小时写了套餐就是满额转；导出再导回不变', () => {
    const before: RoomFeePlan = { ...hourly(8800, [12, 69900]), openAsk: 'defer', freeForService: false, capacityBlock: true, graceMinutes: 5 };
    const next = withFeeCells(before, parseFeeCells(cells('按小时', '98/1H/2H起开', '799/12H')).fee!);
    expect(next).toEqual({ ...before, hourPrice: 9800, packages: [{ hours: 12, price: 79900 }] });
    expect(sameFeePlan(before, next)).toBe(false);
    expect(sameFeePlan(before, withFeeCells(before, parseFeeCells(feeCellsOf(before)).fee!))).toBe(true);
    // 换了收费方式：宽限换成新方式的初始值；按小时没写套餐不满额转
    expect(withFeeCells(before, parseFeeCells(cells('过夜 + 钟点', '599/晚')).fee!)).toMatchObject({ mode: 'hotel', graceMinutes: 15, hourPrice: null, autoPackage: false, packages: [] });
    expect(withFeeCells(before, parseFeeCells(cells('按小时', '68/1H')).fee!).autoPackage).toBe(false);
    for (const plan of [hourly(8800, [12, 69900]), hourly(9950), packages([6, 99900], [12, 159900]), hotel(59900, 3, 39900), base]) {
      expect(feeCellsOf(plan).套餐).not.toContain(',');
      expect(withFeeCells(plan, parseFeeCells(feeCellsOf(plan)).fee!)).toEqual(plan);
    }
    expect(feeCellsOf(hourly(8800, [12, 69900]))).toEqual({ 收费方式: '按小时', 收费标准: '88/1H/2H起开', 套餐: '699/12H', 能挂开瓶费: '' });
    expect(feeCellsOf(packages([6, 99900], [12, 159900]))).toEqual({ 收费方式: '只卖套餐', 收费标准: '', 套餐: '999/6H、1599/12H', 能挂开瓶费: '是' });
  });

  it('房型台账：有「收费方式」列时「收费标准」是新写法；没有的旧文件照旧当收费参考', () => {
    const room = '单人间：F301—F302（2间）';
    const withFee = parseRoomTypeSheet(
      ['房型', '总数', '收费参考', '区域', '房间备注', '收费方式', '收费标准', '套餐', '开瓶费'],
      [{ row: 2, cells: ['双人足浴房', '2间', '旧的文字', '足浴', room, '按小时', '88/1H/2H起开', '699/12H', ''] }],
    );
    expect(withFee.issues).toEqual([]);
    expect(withFee.rows[0]).toMatchObject({ feeRef: '旧的文字', fee: { mode: 'hourly', hourPrice: 8800, minHours: 2 } });
    const old = parseRoomTypeSheet(['房型', '总数', '收费标准', '区域', '房间备注'], [{ row: 2, cells: ['双人足浴房', '2间', '88/1H/2H起开', '足浴', room] }]);
    expect(old.issues).toEqual([]);
    expect(old.rows[0]).toMatchObject({ feeRef: '88/1H/2H起开', fee: null });
    const bad = parseRoomTypeSheet(['房型', '总数', '区域', '房间备注', '收费方式', '收费标准'], [{ row: 3, cells: ['棋牌房', '2间', '娱乐', room, '按小时', '68'] }]);
    expect(bad.issues).toEqual([{ row: 3, message: '收费标准「68」看不懂，按小时写成 88/1H/2H起开（每小时 88、起开 2 小时）或 88/1H' }]);
  });
});
