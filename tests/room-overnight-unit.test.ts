// 店主 2026-12-15 需求 2：过夜标准的判断与说法（@shared/room-overnight）、规则里的今日过夜标准（@shared/room-center-rules）。纯函数，不连库。

import { describe, expect, it } from 'vitest';
import { test } from './steps';
import { DEFAULT_ROOM_CENTER_RULES, MAX_OVERNIGHT_STANDARD, normalizeRoomCenterRules } from '../src/shared/room-center-rules';
import { OVERNIGHT_WAIVE_LABEL, overnightCheckOf, overnightRefusal, overnightText, overnightWaiveReason } from '../src/shared/room-overnight';

test('到没到今日过夜标准', async ({ step }) => {
  await step('按摩合计不少于标准才算到；后台没设（0）一律没到', () => {
    expect(overnightCheckOf(180000, 180000)).toEqual({ massage: 180000, standard: 180000, reached: true });
    expect(overnightCheckOf(179999, 180000).reached).toBe(false);
    expect(overnightCheckOf(500000, 0).reached).toBe(false);
    expect(overnightCheckOf(0, 0).reached).toBe(false);
  });
  await step('给前台看的一句：到了、差多少、没设去哪设', () => {
    expect(overnightText(overnightCheckOf(196000, 180000))).toBe('按摩 ¥1,960.00，到了今日过夜标准 ¥1,800.00：可以免房费');
    expect(overnightText(overnightCheckOf(98000, 180000))).toBe('按摩 ¥980.00，没到今日过夜标准 ¥1,800.00（差 ¥820.00）：房费不能免');
    expect(overnightText(overnightCheckOf(98000, 0))).toContain('后台没设今日过夜标准');
    expect(overnightRefusal('F611', overnightCheckOf(98000, 180000))).toBe('F611 按摩 ¥980.00，没到今日过夜标准 ¥1,800.00（差 ¥820.00）：房费不能免；照「房间价格」收');
  });
  await step('记在折扣上的原因写明按摩与标准，不超过 64 字', () => {
    expect(overnightWaiveReason(overnightCheckOf(98000, 90000))).toBe(`${OVERNIGHT_WAIVE_LABEL}：按摩 ¥980.00 / 标准 ¥900.00`);
    expect(overnightWaiveReason(overnightCheckOf(9_999_999_999, MAX_OVERNIGHT_STANDARD)).length).toBeLessThanOrEqual(64);
  });
});

describe('规则里的今日过夜标准', () => {
  it('默认 0（不设）；存的是整数分、在范围里的照存，别的回到 0', () => {
    expect(DEFAULT_ROOM_CENTER_RULES.overnightStandard).toBe(0);
    expect(normalizeRoomCenterRules({}).overnightStandard).toBe(0);
    expect(normalizeRoomCenterRules({ overnightStandard: 180000 }).overnightStandard).toBe(180000);
    expect(normalizeRoomCenterRules({ overnightStandard: MAX_OVERNIGHT_STANDARD }).overnightStandard).toBe(MAX_OVERNIGHT_STANDARD);
    for (const bad of [-1, 1.5, MAX_OVERNIGHT_STANDARD + 1, '1800', null]) expect(normalizeRoomCenterRules({ overnightStandard: bad }).overnightStandard).toBe(0);
  });
});
