// 重复下单提醒（防并发 BK7）不用数据库的部分：怎么算「同样的」、请求头与拒绝内容怎么读、文字怎么写、问答一次只问一件。
import { describe, expect, it } from 'vitest';
import { parseRepeatSeen, repeatLineText, repeatsOf, seenHeaderValue, type RepeatLine } from '../src/shared/repeat-order';
import { isRepeatOf, type RepeatCandidate } from '../src/server/modules/frontdesk/repeat-order';
import { answerRepeat, askRepeat } from '../src/client/lib/repeatAsk';

const line = (over: Partial<RepeatCandidate> = {}): RepeatCandidate => ({ itemId: 7, tier: 'standard', name: '搓澡', unitPrice: 6800, source: 'desk', addonOf: null, ...over });
const shown = (over: Partial<RepeatLine> = {}): RepeatLine => ({ lineId: 1, name: '搓澡', quantity: 1, by: '小王', sameStaff: false, minutesAgo: 0, ...over });

describe('怎么算同样的', () => {
  it('同一个项目、同一档规格；价格改了也算', () => {
    expect(isRepeatOf(line(), { itemId: 7, tier: 'standard', name: '搓澡', unitPrice: 5000 })).toBe(true);
    expect(isRepeatOf(line(), { itemId: 7, tier: 'premium', name: '搓澡', unitPrice: 6800 })).toBe(false);
    expect(isRepeatOf(line(), { itemId: 8, tier: 'standard', name: '搓澡', unitPrice: 6800 })).toBe(false);
  });
  it('要技师的项目规格跟着技师走，只比项目', () => {
    expect(isRepeatOf(line({ source: 'therapist' }), { itemId: 7, tier: 'premium', name: '搓澡', unitPrice: 9800 })).toBe(true);
  });
  it('临时项目比名称与单价，不和价目里的同名项目混；加料跟着主菜，不单独比', () => {
    const custom = line({ itemId: null, tier: null, name: '赔毛巾', unitPrice: 2000 });
    expect(isRepeatOf(custom, { itemId: null, tier: null, name: '赔毛巾', unitPrice: 2000 })).toBe(true);
    expect(isRepeatOf(custom, { itemId: null, tier: null, name: '赔毛巾', unitPrice: 3000 })).toBe(false);
    expect(isRepeatOf(custom, { itemId: 7, tier: null, name: '赔毛巾', unitPrice: 2000 })).toBe(false);
    expect(isRepeatOf(line({ addonOf: 3 }), { itemId: 7, tier: 'standard', name: '搓澡', unitPrice: 6800 })).toBe(false);
  });
});

describe('请求头与拒绝内容', () => {
  it('没带请求头 = 不检查；第一次提交带 0 = 检查、还没看过；写坏的编号不算', () => {
    expect(parseRepeatSeen(undefined)).toBeUndefined();
    expect(parseRepeatSeen(seenHeaderValue([]))).toEqual([]);
    expect(parseRepeatSeen(seenHeaderValue([3, 5]))).toEqual([3, 5]);
    expect(parseRepeatSeen('3,x,-1,1.5,')).toEqual([3]);
  });
  it('拒绝里没有明细（别的拒绝）当作没有', () => {
    expect(repeatsOf(undefined)).toEqual([]);
    expect(repeatsOf({ repeats: 'x' })).toEqual([]);
    expect(repeatsOf({ repeats: [shown(), null, { lineId: 'a' }] })).toEqual([shown()]);
  });
  it('写谁、多久以前、点过什么几份；同一个账号的写明是另一处登录', () => {
    expect(repeatLineText(shown())).toBe('小王 刚刚点过搓澡 ×1');
    expect(repeatLineText(shown({ sameStaff: true, minutesAgo: 2, quantity: 2 }))).toBe('小王（另一处登录） 2 分钟前点过搓澡 ×2');
  });
});

describe('一次只问一件', () => {
  it('答了就回话；又来一件时，前一件按先不加收掉', async () => {
    const first = askRepeat([shown()]);
    const second = askRepeat([shown({ lineId: 2 })]);
    expect(await first).toBe(false);
    answerRepeat(true);
    expect(await second).toBe(true);
    answerRepeat(true); // 没有在问的：什么都不做
    const third = askRepeat([shown({ lineId: 3 })]);
    answerRepeat(false);
    expect(await third).toBe(false);
  });
});
