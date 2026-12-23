// 防并发第二期 BK16、BK17（docs/PENDING_DECISIONS.md「防并发」）：「没加上的单」本机记哪些、什么时候自己去掉、去处理回哪一页；
// 房里点单被拒绝的那一单放回来。秒级，不连数据库。
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cartAgain } from '../src/client/features/frontline/roomCartPicker';

let storage: Map<string, string>;
let unplaced: typeof import('../src/client/features/frontdesk/unplaced');
const STORE = 'yuzu.frontdeskUnplaced.v1';
const stored = () => JSON.parse(storage.get(STORE) ?? '[]') as { key: string; summary: string; message: string; href: string }[];

beforeEach(async () => {
  storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { pathname: '/crm/cashier' } }));
  vi.resetModules();
  unplaced = await import('../src/client/features/frontdesk/unplaced');
});

let n = 0;
const op = (url: string, body: unknown, more: object = {}) => ({
  key: `k${++n}`,
  type: 'bill_post' as const,
  url,
  body,
  visitId: null,
  tagCodes: ['A12'],
  summary: '单',
  amount: 100,
  staffName: '小王',
  ...more,
});
const charge = (itemId: number, quantity = 1, visitId = 7) => op(`/api/frontdesk/visits/${visitId}/charges`, { lines: [{ itemId, quantity }] }, { visitId });

describe('哪些算没加上的单', () => {
  it('加项目、点单、加钟、派钟、乐园门票算；补派、换技师、换项目、整批安排不算', () => {
    const { wantsOf } = unplaced;
    expect(
      wantsOf('/api/frontdesk/visits/7/charges', {
        lines: [
          { itemId: 3, quantity: 2 },
          { itemId: 3, quantity: 1 },
        ],
        customLines: [{ name: '清洁费' }],
      }),
    ).toEqual({ i3: 3, 'c:清洁费': 1 });
    expect(wantsOf('/api/dining/orders', { visitId: 7, lines: [{ itemId: 4, quantity: 1 }] })).toEqual({ i4: 1 });
    expect(wantsOf('/api/dining/tables/sessions/5/orders', { lines: [{ itemId: 4, quantity: 1 }] })).toEqual({ i4: 1 });
    expect(wantsOf('/api/room-center/rooms/s12/orders', { lines: [{ itemId: 4, quantity: 1 }] })).toEqual({ i4: 1 });
    expect(wantsOf('/api/room-center/rooms/12/add-item', { visitId: 7, itemId: 9, quantity: 1 })).toEqual({ i9: 1 });
    expect(wantsOf('/api/room-center/rooms/12/extend', { sessionId: 55, quantity: 1 })).toEqual({ s55: 1 });
    expect(wantsOf('/api/clockroom/dispatch', { visitId: 7, itemId: 9, quantity: 1 })).toEqual({ i9: 1 });
    expect(wantsOf('/api/leisure/park-tickets', { tagCode: 'A12' })).toEqual({ park: 1 });
    for (const url of ['/api/clockroom/lines/3/assign', '/api/room-center/rooms/12/swap-tech', '/api/clockroom/sessions/5/change', '/api/room-center/arrange-batch', '/api/frontdesk/checkouts'])
      expect(wantsOf(url, { itemId: 9, lines: [{ itemId: 9, quantity: 1 }] }), url).toBeNull();
  });

  it('去处理：回到加的那一页，带上手牌、桌、房间', () => {
    const { hrefOf } = unplaced;
    expect(hrefOf(charge(3), '/crm/cashier')).toBe('/crm/cashier?v=7');
    expect(hrefOf(op('/api/dining/orders', { visitId: 7 }, { tagCodes: ['A12 · 客房 803'] }), '/crm/dining/order')).toBe('/crm/dining/order?tag=A12');
    expect(hrefOf(op('/api/dining/tables/sessions/5/orders', {}), '/crm/dining/order')).toBe('/crm/dining/order?table=5');
    expect(hrefOf(op('/api/dining/orders', { visitId: 7 }), '/crm/dining/bar')).toBe('/crm/dining/bar');
    expect(hrefOf(op('/api/room-center/rooms/s12/orders', {}), '/crm/dining/order')).toBe('/crm/room-center?rk=s12');
    expect(hrefOf(op('/api/room-center/rooms/12/goods', {}), '/crm/room-center')).toBe('/crm/room-center?rk=s12');
    expect(hrefOf(op('/api/room-center/rooms/s12/orders', {}), '/crm/leisure/rooms')).toBe('/crm/leisure/rooms?rk=s12');
  });
});

describe('什么时候去掉', () => {
  it('同一位客人同样的东西加上了才去掉：别的客人、别的东西、份数不够都留着；换了入口也认', () => {
    const { noteUnplaced, settleUnplaced } = unplaced;
    noteUnplaced(charge(3, 2), '小李刚给手牌 A12 结了账', 1);
    expect(stored()).toMatchObject([{ message: '小李刚给手牌 A12 结了账', href: '/crm/cashier?v=7' }]);
    settleUnplaced(charge(3, 2, 8));
    settleUnplaced(charge(4, 2));
    settleUnplaced(charge(3, 1));
    expect(stored()).toHaveLength(1);
    settleUnplaced(op('/api/dining/orders', { visitId: 7, lines: [{ itemId: 3, quantity: 2 }] }));
    expect(stored()).toEqual([]);
  });

  it('同一处接着改了再加：刚被拒绝的那一条跟着去掉，哪怕少点了一样', () => {
    const { noteUnplaced, settleUnplaced } = unplaced;
    const both = op('/api/dining/orders', {
      visitId: 7,
      lines: [
        { itemId: 3, quantity: 1 },
        { itemId: 4, quantity: 1 },
      ],
    });
    noteUnplaced(both, '「柠檬茶」刚刚卖完', 1);
    const fewer = op('/api/dining/orders', { visitId: 7, lines: [{ itemId: 4, quantity: 1 }] });
    settleUnplaced(fewer);
    expect(stored()).toHaveLength(1);
    settleUnplaced(fewer, new Set([both.key]));
    expect(stored()).toEqual([]);
  });

  it('同样的又被拒绝：只留最新的那一条；不同的都留着，最多三十条', () => {
    const { noteUnplaced } = unplaced;
    noteUnplaced(charge(3), '第一次', 1);
    noteUnplaced(charge(3), '第二次', 1);
    expect(stored().map((u) => u.message)).toEqual(['第二次']);
    for (let i = 0; i < 40; i++) noteUnplaced(charge(100 + i), `${i}`, 1);
    expect(stored()).toHaveLength(30);
    expect(stored().at(-1)!.message).toBe('39');
  });

  it('本机那一份被改坏了：认不出的不列；去处理只回门店自己的页面', async () => {
    const { noteUnplaced } = unplaced;
    noteUnplaced(charge(3), '价格变了', 1);
    const [good] = stored();
    const bad = [{ ...good, href: 'https://example.com' }, { ...good, href: '//example.com' }, { ...good, amount: '1' }, { ...good, tagCodes: [{}] }, { ...good, detail: {} }, null, 3];
    storage.set(STORE, JSON.stringify([...bad, good]));
    noteUnplaced(charge(4), '价格变了', 1);
    expect(stored().map((u) => u.href)).toEqual(['/crm/cashier?v=7', '/crm/cashier?v=7']);
    storage.set(STORE, '{坏的');
    noteUnplaced(charge(5), '价格变了', 1);
    expect(stored()).toHaveLength(1);
  });

  it('加上了、点了「不用加了」的，房里记着的那一单不再放回来；后台关掉提醒只是不列', () => {
    const { noteUnplaced, settleUnplaced, dropUnplaced, clearUnplaced, stillUnplaced } = unplaced;
    const [a, b, c, d] = [charge(3), charge(4), charge(5), charge(6)];
    for (const x of [a, b, c]) noteUnplaced(x, '价格变了', 1);
    noteUnplaced(d, '价格变了', 2);
    settleUnplaced(charge(3));
    dropUnplaced([b.key]);
    clearUnplaced(1);
    expect([a, b, c, d].map((x) => stillUnplaced(x.key))).toEqual([false, false, true, true]);
    expect(stored().map((u) => u.key)).toEqual([d.key]); // 别的店的不动
  });

  it('不算单的不记；本机存不了（满了、被静默丢弃）只记在这一页，不报错', () => {
    const { noteUnplaced, settleUnplaced } = unplaced;
    expect(noteUnplaced(op('/api/clockroom/lines/3/assign', { technicianId: 1 }), '在忙', 1)).toBeNull();
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
    const a = charge(3);
    expect(noteUnplaced(a, '价格变了', 1)).toBe(a.key);
    settleUnplaced(charge(3));
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceeded');
      },
      removeItem: () => undefined,
    });
    expect(() => noteUnplaced(charge(4), '价格变了', 1)).not.toThrow();
  });
});

describe('房里点单被拒绝：再点的时候放回来', () => {
  const pool = [
    { id: 1, name: '可乐', price: 900 },
    { id: 2, name: '果盘', price: 5800, remaining: 1 },
    { id: 3, name: '雪碧', price: 800, remaining: 0 },
  ];
  it('照现在的价格与余量放；停用、卖完的不放，备注留着', () => {
    const line = (id: number, qty: number, note = '') => ({ id, name: `旧${id}`, price: 1, qty, note });
    expect(cartAgain({ lines: [line(1, 2, '少冰'), line(2, 3), line(3, 1), line(9, 1)], extra: false, orderNote: '' }, pool)).toEqual([
      { id: 1, name: '可乐', price: 900, qty: 2, note: '少冰' },
      { id: 2, name: '果盘', price: 5800, qty: 1, note: '' },
    ]);
    expect(cartAgain(undefined, pool)).toEqual([]);
  });
});
