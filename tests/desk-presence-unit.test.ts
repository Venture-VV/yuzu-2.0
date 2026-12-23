// 防并发第二期 BK12、BK13（docs/PENDING_DECISIONS.md「防并发」）：正在操作标签只在进程里记，这里测它自己的规矩——
//   别处看得到、自己这处登录的不算、45 秒没报到就消失、晚到的旧报到不认、同一件事接着做编号不变。
import { beforeEach, describe, expect, it } from 'vitest';
import { PRESENCE_EXPIRE_MS, presenceShort, presenceText, settlingOf } from '../src/shared/desk-presence';
import { clearPresence, presenceOthers, reportPresence, type PresenceItem } from '../src/server/modules/frontdesk/desk-presence';

const STORE = 990_001;
const wang = { login: 'wang-a', staffId: 1, by: '小王' };
const wangElsewhere = { ...wang, login: 'wang-b' };
const li = { login: 'li-a', staffId: 2, by: '小李' };
const settle = (...visitIds: number[]): PresenceItem => ({ action: 'settle', visitIds, sessionIds: [] });
const add = (...visitIds: number[]): PresenceItem => ({ action: 'add', visitIds, sessionIds: [] });
const T0 = 1_000_000;
const say = (who: typeof wang, seq: number, items: PresenceItem[], at = T0, page = 'p1', device = '') => reportPresence(STORE, who, { page, seq, device, items }, at);
const seenBy = (who: typeof wang, at = T0) => presenceOthers(STORE, who, at);

beforeEach(() => clearPresence(STORE));

describe('谁看得到', () => {
  it('别人看得到是谁、在哪台、做什么；自己这处登录的不管开几个页面都看不到自己', () => {
    say(wang, 1, [settle(11, 12)], T0, 'p1', '收银台1');
    expect(seenBy(li)).toMatchObject([{ by: '小王', device: '收银台1', sameStaff: false, action: 'settle', visitIds: [11, 12] }]);
    expect(seenBy(wang)).toEqual([]);
    say(wang, 1, [add(11)], T0, 'p2');
    expect(seenBy(wang)).toEqual([]);
    expect(seenBy(li)).toHaveLength(2);
  });

  it('同一个账号在另一处登录算两处，写明是另一处登录；起了机器名的写机器名', () => {
    say(wang, 1, [settle(11)]);
    const [p] = seenBy(wangElsewhere);
    expect(p).toMatchObject({ by: '小王', sameStaff: true });
    expect(presenceText(p!)).toBe('小王（另一处登录） 正在结账');
    expect(presenceText({ ...p!, device: '收银台1' }, ' A12 ')).toBe('小王 · 收银台1 正在给 A12 结账');
  });

  it('只是打开着账单（第三期 BK28）写「已打开」，不写「正在」；安排项目写「正在安排项目」', () => {
    const at = { by: '小王', device: '收银台1', sameStaff: false };
    expect(presenceText({ ...at, action: 'view' })).toBe('小王 · 收银台1 已打开');
    expect(presenceText({ ...at, action: 'view' }, ' A12 ')).toBe('小王 · 收银台1 已打开 A12');
    expect(presenceShort({ ...at, action: 'view' })).toBe('小王 · 收银台1 已打开');
    expect(presenceText({ ...at, action: 'plan' })).toBe('小王 · 收银台1 正在安排项目');
    expect(presenceShort({ ...at, action: 'settle' })).toBe('小王 · 收银台1 结账中');
  });

  it('只是查看（没有手牌也没有桌）不留标签；别的店看不到', () => {
    say(wang, 1, [settle(), { action: 'add', visitIds: [], sessionIds: [] }]);
    expect(seenBy(li)).toEqual([]);
    say(wang, 2, [settle(11)]);
    expect(presenceOthers(STORE + 1, li, T0)).toEqual([]);
  });
});

describe('什么时候消失', () => {
  it('做完报一次空的就消失', () => {
    say(wang, 1, [settle(11)]);
    say(wang, 2, []);
    expect(seenBy(li)).toEqual([]);
  });

  it('断网、关机：45 秒没报到就不算，差一点还在', () => {
    say(wang, 1, [settle(11)]);
    expect(seenBy(li, T0 + PRESENCE_EXPIRE_MS - 1)).toHaveLength(1);
    expect(seenBy(li, T0 + PRESENCE_EXPIRE_MS)).toEqual([]);
  });

  it('晚到的旧报到不认：关页面以后不会被前一次盖回来', () => {
    say(wang, 3, []);
    say(wang, 2, [settle(11)]);
    expect(seenBy(li)).toEqual([]);
  });

  it('一处登录开很多页面：只留最近几个，不会越积越多', () => {
    for (let i = 0; i < 30; i++) say(wang, 1, [settle(100 + i)], T0, `page-${i}`);
    const left = seenBy(li).flatMap((p) => p.visitIds);
    expect(left).toEqual([122, 123, 124, 125, 126, 127, 128, 129]);
  });
});

describe('同一件事的编号', () => {
  it('接着做、多勾少勾几张编号不变；做完再来是新的一件', () => {
    say(wang, 1, [settle(11)]);
    const [a] = seenBy(li);
    say(wang, 2, [settle(11, 12)]);
    const [b] = seenBy(li);
    expect(b).toMatchObject({ id: a!.id, visitIds: [11, 12] });
    say(wang, 3, []);
    say(wang, 4, [settle(11)]);
    expect(seenBy(li)[0]!.id).not.toBe(a!.id);
  });

  it('同一张手牌从加单换成结账是另一件', () => {
    say(wang, 1, [add(11)]);
    const [a] = seenBy(li);
    say(wang, 2, [settle(11)]);
    expect(seenBy(li)[0]!.id).not.toBe(a!.id);
  });
});

it('拒绝里带的内容对不上样子：当作没有，不弹空的提问', () => {
  expect(settlingOf(undefined)).toEqual([]);
  expect(settlingOf({ settling: 'x' })).toEqual([]);
  expect(settlingOf({ settling: [null, { id: 'a' }] })).toEqual([]);
});
