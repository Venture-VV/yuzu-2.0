// 店主 2026-12-14 验收（docs/CASHIER_GIFTS.md 第 2 节）：浏览器结账单漏标【赠】、通用版缺赠饮行的实收；水吧出品单缺【赠】、原价和实收。
// 结账单一行怎么写抽成 checkoutLineView，小票（ESC/POS）与浏览器结账单的品牌版、通用版都用它；出品单的赠饮行另写。不要数据库。
import { describe, expect, it } from 'vitest';
import { checkoutLineView } from '../src/shared/print';
import { buildKitchenTicket, type KitchenTicketDoc } from '../src/server/devices/kitchen-slip';
import { decodePrintedText } from '../src/server/devices/escpos';

describe('结账单一行的写法（小票与浏览器结账单共用）', () => {
  it('水吧赠饮（一行两杯只免一杯）：标【赠】，右边写实收，下面写原价与实收', () => {
    expect(checkoutLineView({ amount: 7600, lineDiscount: { finalAmount: 3800, rule: 'water_gift' } })).toEqual({
      mark: '【赠】',
      amount: 3800,
      detail: '原价 ¥76.00 · 实收 ¥38.00',
    });
  });

  it('首杯赠、折到 0 的标【赠】；没折到 0 的别的规则标【折】；团队套餐不标（调用方写「套餐内」）；没打折的照原价、不写原价实收', () => {
    expect(checkoutLineView({ amount: 1800, lineDiscount: { finalAmount: 0, rule: 'first_cup' } }).mark).toBe('【赠】');
    expect(checkoutLineView({ amount: 6800, lineDiscount: { finalAmount: 0, rule: null } }).mark).toBe('【赠】');
    expect(checkoutLineView({ amount: 69_900, lineDiscount: { finalAmount: 20_000, rule: 'massage_gift' } }).mark).toBe('【折】');
    expect(checkoutLineView({ amount: 8000, lineDiscount: { finalAmount: 0, rule: 'group_package' } })).toMatchObject({ mark: null, amount: 0 });
    expect(checkoutLineView({ amount: 2200, lineDiscount: null })).toEqual({ mark: null, amount: 2200, detail: null });
  });
});

describe('水吧出品单的赠饮行', () => {
  const doc = (stationName: string): KitchenTicketDoc => ({
    stationName,
    title: '厨房单',
    where: '手牌 A8060',
    guest: null,
    orderNo: 'CD20261214-0003',
    orderedAt: new Date('2026-12-14T15:20:00+08:00'),
    postedBy: '小王',
    orderNote: '',
    reason: 'first',
    lines: [
      { name: '柠檬茶', quantity: 2, note: '少冰', urgent: false, hold: false, takeaway: false, parts: [], gift: { amount: 7600, finalAmount: 3800 } },
      { name: '奶茶', quantity: 1, note: '', urgent: false, hold: false, takeaway: false, parts: [] },
    ],
  });
  const meta = { instanceLabel: '演示库', production: false, timeZone: 'Asia/Shanghai' };

  it('通用版与品牌制作单：赠饮那一行菜名前标【赠】，下面写原价与实收；没赠的不写', () => {
    for (const t of [decodePrintedText(buildKitchenTicket(doc('水吧'), meta)), decodePrintedText(buildKitchenTicket(doc('水吧'), { ...meta, touchill: true, paperWidth: 80 }))]) {
      expect(t).toContain('【赠】柠檬茶');
      // 小票机的字库里 ¥ 打成全角的 ￥
      expect(t).toMatch(/原价 [¥￥]76\.00 · 实收 [¥￥]38\.00/);
      expect(t).not.toContain('【赠】奶茶');
      expect(t.match(/原价/g)).toHaveLength(1);
    }
  });
});
