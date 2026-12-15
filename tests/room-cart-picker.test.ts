// 房里点单、零售 / 杂项的点选窗口（店主 2026-12-15「在房间的点单应该可以弹出点单模块的点选操作下单」，roomCartPicker.tsx）里不带界面的两样：
//   · parsePick：电脑上照旧能敲「可乐 2」「kl*2」「雪碧x3」——名字或首字母，后面可以跟数量；
//   · addToCart：同一样合成一行；限量的不超过还剩的；一行最多 99。
// 拦的是：敲数量被当成名字的一部分、点两下成了两行、限量 2 份的点成 3 份（服务端会整单拒绝）。
import { expect } from 'vitest';
import { test } from './steps';
import { addToCart, parsePick } from '../src/client/features/frontline/roomCartPicker';

test('房里点单的点选窗口（店主 2026-12-15）', async ({ step }) => {
  await step('parsePick：名字后面跟数量（空格、*、×、x），没跟的算 1 份', () => {
    expect(parsePick('可乐 2')).toEqual({ q: '可乐', qty: 2 });
    expect(parsePick('kl*2')).toEqual({ q: 'kl', qty: 2 });
    expect(parsePick('雪碧×3')).toEqual({ q: '雪碧', qty: 3 });
    expect(parsePick(' 柠檬茶x12 ')).toEqual({ q: '柠檬茶', qty: 12 });
    expect(parsePick('可乐')).toEqual({ q: '可乐', qty: 1 });
    expect(parsePick('7up')).toEqual({ q: '7up', qty: 1 });
  });
  await step('addToCart：同一样合成一行、加到还剩的为止、最多 99', () => {
    const tea = { id: 1, name: '柠檬茶', price: 1800, remaining: null };
    const juice = { id: 2, name: '西瓜汁', price: 2800, remaining: 2 };
    let lines = addToCart([], tea, 1);
    lines = addToCart(lines, tea, 2);
    lines = addToCart(lines, juice, 1);
    expect(lines).toEqual([
      { id: 1, name: '柠檬茶', price: 1800, qty: 3, note: '' },
      { id: 2, name: '西瓜汁', price: 2800, qty: 1, note: '' },
    ]);
    // 限量 2 份：再加 5 份也只到 2
    expect(addToCart(lines, juice, 5).find((l) => l.id === 2)!.qty).toBe(2);
    // 一次敲 99 再加：不超过 99
    expect(addToCart(addToCart([], tea, 99), tea, 1)[0]!.qty).toBe(99);
    // 写过的备注不因为再加一份丢掉
    const noted = lines.map((l) => (l.id === 1 ? { ...l, note: '少冰' } : l));
    expect(addToCart(noted, tea, 1).find((l) => l.id === 1)).toMatchObject({ qty: 4, note: '少冰' });
  });
});
