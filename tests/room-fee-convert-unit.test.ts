// 店主 2026-12-15 第 2 批 2c（docs/ROOM_BILLING_1215.md 第 8 节、FJ47）：旧设置换算成房型收费，不要数据库。
//   · 原样换得过来的（价目表「88/1H/2H起开」这种、按业态每小时价、轰趴房的档、客房全天房加钟点房）换成收费方案，状态「原样」；
//   · 换的时候改了的（30 分钟一段改整小时、起步价对不上每小时 × 起开、封顶去掉、开台费没地方放）一条条写出来，状态「有改动」；
//   · 换不了的（房间旧价不一样、一口价、不是整小时、客房没有全天房价、房费项目停用）写原因、不给方案；
//   · 只换价格那几样，开房时怎么问、为做按摩开的房不计费、开瓶费照现在设的；跟现在一样的为「一样」。

import { describe, expect, it } from 'vitest';
import { convertOldPrices, oldPriceText, type FeeConvertRoom, type OldRoomPrice } from '../src/shared/room-fee-convert';
import { defaultFeePlan, type RoomFeePlan } from '../src/shared/room-fees';

const rooms = (old: OldRoomPrice, ...codes: string[]): FeeConvertRoom[] => codes.map((code) => ({ code, old }));
const catalog = (o: Partial<Extract<OldRoomPrice, { kind: 'catalog' }>>): OldRoomPrice => ({
  kind: 'catalog',
  name: '足浴房',
  priceCents: 17600,
  durationMinutes: 120,
  extraPriceCents: 8800,
  extraMinutes: 60,
  capCents: null,
  graceMinutes: 10,
  ...o,
});
const rule = (o: Partial<Extract<OldRoomPrice, { kind: 'rule' }>> = {}): OldRoomPrice => ({
  kind: 'rule',
  businessType: '足浴',
  itemName: '足浴房费',
  hourPrice: 8800,
  minMinutes: 120,
  stepMinutes: 60,
  capCents: 0,
  ...o,
});

describe('价目表「房间价格」（从开房起算）', () => {
  it('起步价 = 每小时 × 起开小时、超时每小时：原样换成按小时', () => {
    const r = convertOldPrices('service', rooms(catalog({}), 'F301', 'F302'), null);
    expect(r.status).toBe('ok');
    expect(r.plan).toMatchObject({ mode: 'hourly', hourPrice: 8800, minHours: 2, graceMinutes: 10, autoPackage: false, packages: [], openAsk: 'ask', freeForService: true });
    expect(r.olds).toEqual(['价目表「足浴房」¥176 / 2 小时起，超时 ¥88 / 1 小时（从开房起算）：F301、F302']);
    expect(r.notes).toEqual([]);
  });

  it('起步价对不上、封顶、30 分钟一段、宽限超过 59：换过来但一条条写明', () => {
    const r = convertOldPrices('service', rooms(catalog({ priceCents: 39900, extraPriceCents: 10000, extraMinutes: 30, capCents: 99900, graceMinutes: 90 }), 'S301'), null);
    expect(r.status).toBe('diff');
    expect(r.plan).toMatchObject({ mode: 'hourly', hourPrice: 20000, minHours: 2, graceMinutes: 59 });
    expect(r.notes).toEqual([
      '原来每 30 分钟一段 ¥100，换成每小时 ¥200、按整小时算（FJ8）',
      '原来起步 ¥399 含 2 小时，换成每小时 ¥200 × 2 小时 = ¥400',
      '原来封顶 ¥999，换过来不封顶；要封顶请加一档套餐、勾「满额自动转」',
      '原来宽限 90 分钟，最多 59 分钟，换成 59',
    ]);
  });

  it('没写超时价的按起步价一段一段加：起步 1 小时原样，起步 2 小时换成每小时并写明', () => {
    expect(convertOldPrices('service', rooms(catalog({ priceCents: 6800, durationMinutes: 60, extraPriceCents: null, extraMinutes: null }), 'Q301'), null)).toMatchObject({
      status: 'ok',
      plan: { hourPrice: 6800, minHours: 1 },
    });
    const two = convertOldPrices('service', rooms(catalog({ priceCents: 17600, durationMinutes: 120, extraPriceCents: null, extraMinutes: null }), 'Q301'), null);
    expect(two).toMatchObject({ status: 'diff', plan: { hourPrice: 8800, minHours: 2 } });
    expect(two.notes).toEqual(['原来每 2 小时一段 ¥176，换成每小时 ¥88']);
  });

  it('一口价、起步不是整小时、每段分钟换不成每小时：换不了，写原因', () => {
    expect(convertOldPrices('service', rooms(catalog({ durationMinutes: null }), 'F301'), null)).toMatchObject({
      status: 'none',
      plan: null,
      notes: ['价目表「足浴房」是一口价 ¥176，换不成按小时'],
    });
    expect(convertOldPrices('service', rooms(catalog({ durationMinutes: 90 }), 'F301'), null).notes).toEqual(['价目表「足浴房」起步含 90 分钟，不是整小时，换不成起开几小时']);
    expect(convertOldPrices('service', rooms(catalog({ extraMinutes: 45, extraPriceCents: 6600 }), 'F301'), null)).toMatchObject({
      status: 'none',
      notes: ['原来每 45 分钟一段 ¥66，换不成每小时的价'],
    });
  });

  it('同一个房型里的房间旧价不一样：换不成一份，两种价都列出来', () => {
    const r = convertOldPrices('service', [...rooms(catalog({}), 'F301', 'F302'), ...rooms(catalog({ name: '三人足浴房', priceCents: 19600, extraPriceCents: 9800 }), 'F309')], null);
    expect(r.status).toBe('none');
    expect(r.plan).toBeNull();
    expect(r.olds).toHaveLength(2);
    expect(r.olds[1]).toContain('F309');
    expect(r.notes).toEqual(['这个房型里的房间现在收的不一样，换不成一份；请先把房间分到不同的房型，或直接在房型上填']);
  });
});

describe('房态中心规则里按业态的房费（下钟后起算）', () => {
  it('每小时价、起步 2 小时、按 1 小时一段：原样换成按小时，宽限用房型现在的（没设过为 10）', () => {
    expect(convertOldPrices('service', rooms(rule(), 'F301'), null)).toMatchObject({ status: 'ok', plan: { mode: 'hourly', hourPrice: 8800, minHours: 2, graceMinutes: 10 } });
  });

  it('30 分钟一段、起步 90 分钟、有封顶：换过来并写明', () => {
    const r = convertOldPrices('service', rooms(rule({ stepMinutes: 30, minMinutes: 90, capCents: 60000 }), 'F301'), null);
    expect(r).toMatchObject({ status: 'diff', plan: { hourPrice: 8800, minHours: 2 } });
    expect(r.notes).toEqual(['原来每 30 分钟一段，换成按整小时算（FJ8）', '原来起步 90 分钟，换成起开 2 小时', '原来封顶 ¥600，换过来不封顶；要封顶请加一档套餐、勾「满额自动转」']);
  });

  it('没设房费的房间：不收房费（技师服务房、休息大厅原样）；项目停用的换不了', () => {
    expect(convertOldPrices('service', rooms({ kind: 'none' }, 'A101'), null)).toMatchObject({ status: 'ok', plan: { mode: 'none', hourPrice: null } });
    expect(convertOldPrices('hall', rooms({ kind: 'none' }, 'B01'), null)).toMatchObject({ status: 'ok', plan: { mode: 'none' } });
    expect(convertOldPrices('service', rooms({ kind: 'broken', reason: '按业态「足浴」的房费项目已停用或没有价格，旧设置换不出来' }, 'F301'), null)).toMatchObject({
      status: 'none',
      notes: ['按业态「足浴」的房费项目已停用或没有价格，旧设置换不出来'],
    });
  });

  it('换出来这一类房间用不了（休息大厅按小时）：换不了，写明', () => {
    expect(convertOldPrices('hall', rooms(rule(), 'B01'), null)).toMatchObject({ status: 'none', plan: null, notes: ['换出来的收费不行：这类房间的收费只能选「不收房费」'] });
  });
});

describe('开房计时房：价目表「轰趴房」的档、按业态的计费', () => {
  const party: OldRoomPrice = {
    kind: 'party',
    name: '轰趴房',
    tiers: [
      { label: '70平 12小时', minutes: 720, priceCents: 159900 },
      { label: '70平 6小时', minutes: 360, priceCents: 99900 },
    ],
    graceMinutes: 10,
  };
  it('几档按小时数排好，原样换成只卖套餐', () => {
    expect(convertOldPrices('party', rooms(party, 'H203', 'H205'), null)).toMatchObject({
      status: 'ok',
      plan: {
        mode: 'package',
        minHours: 0,
        packages: [
          { hours: 6, price: 99900 },
          { hours: 12, price: 159900 },
        ],
      },
    });
  });

  it('包天算 24 小时；12 小时比 6 小时便宜的换不了（新的超时往上升一档）', () => {
    const cheap: OldRoomPrice = { ...party, tiers: party.tiers.map((t) => (t.minutes === 720 ? { ...t, priceCents: 89900 } : t)) };
    expect(convertOldPrices('party', rooms(cheap, 'H203'), null)).toMatchObject({ status: 'none', notes: ['换出来的收费不行：12 小时的套餐要比 6 小时的贵'] });
    const day: OldRoomPrice = { ...party, tiers: [...party.tiers, { label: '70平 包天', minutes: 1440, priceCents: 259900 }] };
    expect(convertOldPrices('party', rooms(day, 'H203'), null).plan?.packages.map((p) => p.hours)).toEqual([6, 12, 24]);
    const odd: OldRoomPrice = { ...party, tiers: [{ label: '70平 90分钟', minutes: 90, priceCents: 29900 }] };
    expect(convertOldPrices('party', rooms(odd, 'H203'), null).notes).toEqual(['「70平 90分钟」是 90 分钟，套餐要整小时、最长 72 小时']);
  });

  it('按业态每小时价：换成按小时；有开台费的写明还没地方放', () => {
    const usage: OldRoomPrice = { kind: 'usage', businessType: '棋牌', itemName: '棋牌房费', hourPrice: 6800, minMinutes: 120, stepMinutes: 60, extraPrice: null, openFee: 0 };
    expect(convertOldPrices('party', rooms(usage, 'Q301'), null)).toMatchObject({ status: 'ok', plan: { mode: 'hourly', hourPrice: 6800, minHours: 2 } });
    const withOpen = convertOldPrices('party', rooms({ ...usage, openFee: 2000 }, 'Q301'), null);
    expect(withOpen.status).toBe('diff');
    expect(withOpen.notes).toEqual(['原来另收开台费 ¥20，收费方案里还没有开台费这一项（第 3 批随计费加上）']);
  });

  it('「基础价含起步 + 每段加钟」：加钟价换成每小时，基础价对不上的写明', () => {
    const usage: OldRoomPrice = { kind: 'usage', businessType: '娱乐室', itemName: '娱乐室', hourPrice: 3900, minMinutes: 120, stepMinutes: 60, extraPrice: 1990, openFee: 0 };
    const r = convertOldPrices('party', rooms(usage, 'Y01'), null);
    expect(r).toMatchObject({ status: 'diff', plan: { hourPrice: 1990, minHours: 2 } });
    expect(r.notes).toEqual(['原来起步 ¥39 含 2 小时，换成每小时 ¥19.90 × 2 小时 = ¥39.80']);
    expect(oldPriceText(usage)).toBe('开单即占用「娱乐室」：¥39 含 2 小时，之后每 1 小时加 ¥19.90');
  });
});

describe('客房房型价', () => {
  const day = (price: number, typeName = '大床房'): OldRoomPrice => ({ kind: 'hotel', typeName, daily: true, price, blockMinutes: null });
  const hour = (price: number, minutes = 180): OldRoomPrice => ({ kind: 'hotel', typeName: '钟点房', daily: false, price, blockMinutes: minutes });
  it('全天房当过夜价、钟点房当钟点套餐，宽限默认 15 分钟', () => {
    const r = convertOldPrices('hotel', [...rooms(day(59900), 'R01', 'R02'), ...rooms(hour(39900), 'R03')], null);
    expect(r).toMatchObject({ status: 'ok', plan: { mode: 'hotel', nightPrice: 59900, graceMinutes: 15, packages: [{ hours: 3, price: 39900 }] } });
  });

  it('全天房价不一样、没有全天房、钟点不是整小时：换不了；没挂客房房型的房间写明', () => {
    expect(convertOldPrices('hotel', [...rooms(day(59900), 'R01'), ...rooms(day(69900, '大房间'), 'R02')], null)).toMatchObject({
      status: 'none',
      notes: ['这几间的全天房价不一样（¥599、¥699），请先分成不同的房型'],
    });
    expect(convertOldPrices('hotel', rooms(hour(39900), 'R03'), null).notes).toEqual(['这个房型的房间没有全天房的价，客房要有过夜价']);
    expect(convertOldPrices('hotel', [...rooms(day(59900), 'R01'), ...rooms(hour(19900, 90), 'R03')], null).notes).toEqual(['「钟点房」是 90 分钟，套餐要整小时、最长 72 小时']);
    const part = convertOldPrices('hotel', [...rooms(day(59900), 'R01'), ...rooms({ kind: 'none' }, 'R05')], null);
    expect(part).toMatchObject({ status: 'diff', plan: { nightPrice: 59900 }, notes: ['R05 没挂客房房型，按其余几间换'] });
  });
});

describe('与房型现在的收费', () => {
  it('只换价格那几样，其余照现在设的；一样的为「一样」', () => {
    const current: RoomFeePlan = { ...defaultFeePlan('service'), mode: 'hourly', hourPrice: 8800, minHours: 2, graceMinutes: 5, openAsk: 'defer', freeForService: false, corkage: true };
    const same = convertOldPrices('service', rooms(rule(), 'F301'), current);
    expect(same.status).toBe('same');
    expect(same.plan).toMatchObject({ graceMinutes: 5, openAsk: 'defer', freeForService: false, corkage: true });
    const raised = convertOldPrices('service', rooms(rule({ hourPrice: 9800 }), 'F301'), current);
    expect(raised).toMatchObject({ status: 'ok', plan: { hourPrice: 9800, openAsk: 'defer', corkage: true } });
  });

  it('还没有房间的房型：旧设置里找不到它的价', () => {
    expect(convertOldPrices('service', [], null)).toMatchObject({ status: 'none', plan: null, olds: [], notes: ['这个房型还没有房间，旧设置里找不到它的价'] });
  });

  it('房间多的只列前 8 间', () => {
    const codes = Array.from({ length: 10 }, (_, i) => `F3${String(i).padStart(2, '0')}`);
    expect(convertOldPrices('service', rooms(rule(), ...codes), null).olds[0]).toMatch(/F307 等 10 间$/);
  });
});
