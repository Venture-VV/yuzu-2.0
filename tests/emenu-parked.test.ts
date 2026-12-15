// 没下单的菜按桌留在平板上（电子菜单 MU23，第 E4 批第一步）：同一拨客人接着点才拿回来。
// 自助桌每拨客人都没有手牌（visitId 0）：清过台重新开的不给（#646 审查 P1），只看这次开台是不是存下以前就开着的。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_REMARK, parkCart, PARKED_MS, takeParked, type CartLine } from '../src/client/features/emenu/store';

const line: CartLine = { itemId: 9001, dishId: 1, quantity: 2 };

describe('没下单的菜按桌留在平板上（MU23）', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T12:30:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('同一拨客人（同一张手牌、开台早于存下）接着点：拿回来，拿了就去掉', () => {
    parkCart('A01', 21, [line], EMPTY_REMARK);
    expect(takeParked('a01 ', 21, '2026-12-15T12:00:00Z')).toEqual({ cart: [line], remark: EMPTY_REMARK });
    expect(takeParked('A01', 21, '2026-12-15T12:00:00Z')).toBeNull();
  });

  it('自助桌清过台又开了一拨（都没有手牌）：这次开台在存下以后，不给、扔掉', () => {
    parkCart('B1', 0, [line], EMPTY_REMARK);
    expect(takeParked('B1', 0, '2026-12-15T12:40:00Z')).toBeNull();
    expect(takeParked('B1', 0, '2026-12-15T12:00:00Z')).toBeNull();
  });

  it('换了手牌、不知道开台时刻、过了 3 小时：都不给', () => {
    parkCart('A02', 21, [line], EMPTY_REMARK);
    expect(takeParked('A02', 22, '2026-12-15T12:00:00Z')).toBeNull();
    parkCart('A02', 21, [line], EMPTY_REMARK);
    expect(takeParked('A02', 21, null)).toBeNull();
    parkCart('A02', 21, [line], EMPTY_REMARK);
    vi.setSystemTime(Date.now() + PARKED_MS + 1);
    expect(takeParked('A02', 21, '2026-12-15T12:00:00Z')).toBeNull();
  });

  it('同一张桌再存一次盖掉上一份；存空的就是去掉', () => {
    parkCart('A03', 21, [line], EMPTY_REMARK);
    parkCart('A03', 21, [], EMPTY_REMARK);
    expect(takeParked('A03', 21, '2026-12-15T12:00:00Z')).toBeNull();
  });
});
