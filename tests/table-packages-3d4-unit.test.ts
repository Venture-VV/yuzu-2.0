// 第 3 批 3d-4（店主 2026-12-16 FJ49「台位的套餐随第 3 批加」，FJ55 待确认）：台位套餐的算法与《台位与价格》的写法。
// 纯函数，不要数据库；结束时挂的、页面估算的都走 usagePackageFee（R36）。金额是整数分，手算核对。

import { describe, expect, it } from 'vitest';
import { parseTableFee, tableFeeText, type TableFee } from '../src/shared/table-price-sheet';
import { pricingText, usageEstimate, usagePackageFee } from '../src/shared/usages';

const yuan = (c: number) => `¥${c / 100}`;
/** 按小时 ¥20、起步 1 小时、每 30 分钟一段（每段 ¥10）；满额转 3 小时 ¥49、5 小时 ¥79 */
const HOURLY = {
  hourPrice: 2000,
  minMinutes: 60,
  stepMinutes: 30,
  openFee: 0,
  extraPrice: null,
  packages: [
    { hours: 3, price: 4900 },
    { hours: 5, price: 7900 },
  ],
};
/** 按时长 ¥39 含 2 小时、之后每小时加 ¥19.9；满额转 5 小时 ¥89 */
const BLOCK = { hourPrice: 3900, minMinutes: 120, stepMinutes: 60, openFee: 0, extraPrice: 1990, packages: [{ hours: 5, price: 8900 }] };
/** 只卖套餐：3 小时 ¥99、6 小时 ¥169 */
const ONLY = {
  hourPrice: 0,
  minMinutes: 60,
  stepMinutes: 60,
  openFee: 0,
  extraPrice: null,
  packages: [
    { hours: 3, price: 9900 },
    { hours: 6, price: 16900 },
  ],
  packageOnly: true,
};

const fee = (minutes: number, p: typeof HOURLY | typeof BLOCK | typeof ONLY) => usagePackageFee(minutes, p, p.hourPrice);

describe('满额自动转（按小时）', () => {
  // 拦的缺陷：按时长算的钱已经超过套餐价还照时长收（没转），或没够套餐价就转了（多收）
  it('够了套餐价才转，一样多也转；没够照按时长算', () => {
    expect(fee(90, HOURLY)).toBeNull(); // 3 段 ¥30 < ¥49
    expect(fee(120, HOURLY)).toBeNull(); // 4 段 ¥40
    expect(fee(121, HOURLY)).toMatchObject({ packages: [{ hours: 3, price: 4900, count: 1 }], tailSteps: 0, amount: 4900, chargedMinutes: 180 }); // 5 段 ¥50 > ¥49
    // 一样多也转：按时长 5 段 ¥50 与 3 小时 ¥50 一样
    expect(usagePackageFee(150, { ...HOURLY, packages: [{ hours: 3, price: 5000 }] }, 2000)).toMatchObject({ amount: 5000, packages: [{ hours: 3, count: 1 }] });
    expect(usageEstimate(90, HOURLY)).toBe(3000);
    expect(usageEstimate(150, { ...HOURLY, openFee: 500 })).toBe(5400);
  });
  // 拦的缺陷：套餐用完以后没接着收（少收），或接着收又从起步算（多收）
  it('套餐以后按段接着收、不再起步；接着收够了下一档的价换成更长的那档', () => {
    // 200 分钟：3 小时套餐 + 20 分钟（1 段 ¥10）= ¥59，比按时长 7 段 ¥70、5 小时 ¥79 都省
    expect(fee(200, HOURLY)).toMatchObject({ packages: [{ hours: 3, count: 1 }], packageAmount: 4900, tailSteps: 1, tailUnit: 1000, tailAmount: 1000, amount: 5900, chargedMinutes: 210 });
    // 250 分钟：3 小时 + 3 段 = ¥79，与 5 小时 ¥79 一样多：取先算到的 3 小时那种接法（钱一样）
    expect(fee(250, HOURLY)!.amount).toBe(7900);
    // 290 分钟：3 小时 + 4 段 ¥89 > 5 小时 ¥79
    expect(fee(290, HOURLY)).toMatchObject({ packages: [{ hours: 5, count: 1 }], tailSteps: 0, amount: 7900 });
    // 10 小时：5 小时两轮 ¥158（3 小时三轮加 1 小时 ¥167，按时长 ¥200）
    expect(fee(600, HOURLY)).toMatchObject({ packages: [{ hours: 5, price: 7900, count: 2 }], tailSteps: 0, amount: 15800, chargedMinutes: 600 });
  });
});

describe('满额自动转（按时长：起步价 + 加钟）', () => {
  // 拦的缺陷：套餐以后按每小时价而不是加钟价接着收
  it('起步价加钟够了套餐价转套餐；套餐以后每段收加钟价', () => {
    expect(fee(240, BLOCK)).toBeNull(); // ¥39 + 2 × ¥19.9 = ¥78.8 < ¥89
    expect(fee(241, BLOCK)).toMatchObject({ amount: 8900, tailSteps: 0 }); // ¥98.7 > ¥89
    // 301 分钟：5 小时 ¥89 + 1 段加钟 ¥19.9 = ¥108.9 < 按时长 ¥118.6
    expect(fee(301, BLOCK)).toMatchObject({ packageAmount: 8900, tailSteps: 1, tailUnit: 1990, amount: 10890, chargedMinutes: 360 });
    expect(usageEstimate(301, BLOCK)).toBe(10890);
  });
});

describe('只卖套餐', () => {
  // 拦的缺陷：只卖套餐的台位按时长算了，或超过最长一档以后不收
  it('盖得住的最便宜一档；超过最长一档按最长一档收几轮、余下的再取一档；没有宽限', () => {
    expect(fee(0, ONLY)).toMatchObject({ packages: [{ hours: 3, count: 1 }], amount: 9900 });
    expect(fee(180, ONLY)!.amount).toBe(9900);
    expect(fee(181, ONLY)).toMatchObject({ packages: [{ hours: 6, count: 1 }], amount: 16900 });
    expect(fee(400, ONLY)).toMatchObject({
      packages: [
        { hours: 6, count: 1 },
        { hours: 3, count: 1 },
      ],
      amount: 26800,
      chargedMinutes: 540,
      tailSteps: 0,
    });
    expect(fee(720, ONLY)).toMatchObject({ packages: [{ hours: 6, count: 2 }], amount: 33800 });
    expect(usageEstimate(181, { ...ONLY, openFee: 1000 })).toBe(17900);
  });
  it('没设套餐的照按时长算', () => {
    expect(usagePackageFee(500, { ...HOURLY, packages: [] }, 2000)).toBeNull();
    expect(usagePackageFee(500, { ...HOURLY, packages: null }, 2000)).toBeNull();
  });
});

describe('计费说明', () => {
  it('满额转写在时长价后面，只卖套餐只写几档', () => {
    expect(pricingText({ ...HOURLY, openFee: 500 }, yuan)).toBe('每小时 ¥20，起步 60 分钟，之后每 30 分钟计一次；满额转套餐 3 小时 ¥49 / 5 小时 ¥79，开台费 ¥5');
    expect(pricingText(ONLY, yuan)).toBe('只卖套餐：3 小时 ¥99 / 6 小时 ¥169');
    // 没套餐的与以前一字不差
    expect(pricingText({ ...BLOCK, packages: null, openFee: 0 }, yuan)).toBe('2 小时 ¥39，之后每 60 分钟加 ¥19.9');
  });
});

describe('《台位与价格》的写法', () => {
  // 拦的缺陷：导出的套餐导回来认不出、或认成别的价
  it('满额转接在收费标准后面，只卖套餐写几档；导出再导回一样', () => {
    const cases: [string, string, TableFee][] = [
      ['按时长', '39/2H，加钟/19.9；满额转5H/89', { mode: 'block', price: 3900, minMinutes: 120, stepMinutes: 60, extraPrice: 1990, packages: [{ hours: 5, price: 8900 }] }],
      [
        '按小时',
        '20/1H/1H起开，每30分钟；满额转3H/49、5H/79',
        {
          mode: 'hourly',
          price: 2000,
          minMinutes: 60,
          stepMinutes: 30,
          packages: [
            { hours: 3, price: 4900 },
            { hours: 5, price: 7900 },
          ],
        },
      ],
      [
        '只卖套餐',
        '3H/99、6H/169',
        {
          mode: 'package',
          packages: [
            { hours: 3, price: 9900 },
            { hours: 6, price: 16900 },
          ],
        },
      ],
    ];
    for (const [mode, text, want] of cases) {
      expect(parseTableFee(mode, text)).toEqual({ fee: want, errors: [] });
      expect(tableFeeText(want)).toBe(text);
    }
    // 别的写法：半角分号、「满额自动转」「小时」
    expect(parseTableFee('按时长', '39/2H,加钟/19.9;满额自动转 5小时/89').fee).toEqual(cases[0]![2]);
    expect(parseTableFee('套餐', '3小时/99、6小时/169').fee).toEqual(cases[2]![2]);
  });
  // 拦的缺陷：写错的套餐照样写进计费
  it('写错的报出来', () => {
    expect(parseTableFee('只卖套餐', '').errors[0]).toContain('只卖套餐要写收费标准');
    expect(parseTableFee('只卖套餐', '6H/169、3H/99').errors[0]).toContain('从少到多');
    expect(parseTableFee('只卖套餐', '3H/169、6H/99').errors[0]).toContain('要比 3 小时的贵');
    expect(parseTableFee('只卖套餐', '3H/99；满额转6H/169').errors[0]).toContain('不用写「满额转」');
    expect(parseTableFee('按小时', '20/1H；满额转3H').errors[0]).toContain('套餐「3H」看不懂');
    expect(parseTableFee('按小时', '20/1H；满额转').errors[0]).toContain('至少写一档套餐');
    expect(parseTableFee('按小时', '20/1H；满额转1.5H/30').errors[0]).toContain('看不懂');
  });
});
