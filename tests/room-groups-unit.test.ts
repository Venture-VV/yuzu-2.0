// 房间价格表 5d-1（docs/ROOM_PRICE_TABLE.md 第 3、6.3 节，JG27）：组头的默认、核对与收法 → 房间种类。
import { describe, expect, it } from 'vitest';
import { defaultGroupHead, defaultProductCategory, planText, roomGroupProblem, roomRowProblem, sourceOfMode } from '../src/shared/room-groups';

describe('商品类目的默认（第 6.3 节）', () => {
  it.each([
    ['按摩房', 'FX-01'],
    ['泰式房', 'FX-01'],
    ['中医理疗房', 'FX-01'],
    ['SPA房', 'FX-01'],
    ['头疗房', 'FX-01'],
    ['足浴包房', 'FX-01'],
    ['客房', 'FX-02'],
    ['轰趴房', 'FX-03'],
    ['棋牌房', 'FX-99'],
    ['电竞房', 'FX-99'],
    ['拼豆房', 'FX-99'],
    ['台球', 'YL-02'],
    ['斯诺克', 'YL-02'],
    ['乒乓球', 'YL-02'],
    ['休息大厅', ''],
  ])('%s → %s', (name, code) => {
    expect(defaultProductCategory(name)).toBe(code);
  });
  it('认不出名字的看收法：都不收的不进商品库，客房、套餐各归各的', () => {
    expect(defaultProductCategory('虫洞', ['free'])).toBe('');
    expect(defaultProductCategory('VIP区', ['hotel'])).toBe('FX-02');
    expect(defaultProductCategory('派对区', ['package'])).toBe('FX-03');
    expect(defaultProductCategory('不知道')).toBe('FX-99');
  });
});

describe('组头与行的核对', () => {
  it('默认组头：按摩类派技师、归康美；台位归休闲', () => {
    expect(defaultGroupHead('泰式房')).toMatchObject({ department: 'kangmei', dispatchTechnician: true });
    expect(defaultGroupHead('足浴包房')).toMatchObject({ department: 'kangmei', dispatchTechnician: false });
    expect(defaultGroupHead('台球')).toMatchObject({ department: 'leisure', dispatchTechnician: false });
  });
  it('类目只能在 FX / YL 下；名字长度', () => {
    const g = { ...defaultGroupHead('台球'), productCategoryCode: 'YL-02' };
    expect(roomGroupProblem(g)).toBeNull();
    expect(roomGroupProblem({ ...g, productCategoryCode: 'CP-01' })).toMatch(/FX|YL/);
    expect(roomGroupProblem({ ...g, productCategoryCode: 'yl02' })).toMatch(/类目编码/);
    expect(roomGroupProblem({ ...g, name: '一二三四五六七八九十一二三' })).toMatch(/12/);
    expect(roomRowProblem({ name: '豪华大床房 · 双人', capacity: 2, remark: '', more: { revenueItem: '' } })).toBeNull();
    expect(roomRowProblem({ name: '房', capacity: 0, remark: '', more: { revenueItem: '' } })).toMatch(/人数/);
  });
  it('收法 → 房间种类；一句话', () => {
    expect(['massage', 'hourly', 'package', 'hotel', 'person', 'free'].map((m) => sourceOfMode(m as never))).toEqual(['service', 'party', 'party', 'hotel', 'party', 'hall']);
    expect(planText({ mode: 'hourly', startPrice: 18800, startHours: 2, hourPrice: 8800, capPrice: 79900, capHours: 12 })).toBe('按小时，起开 ¥188/2 小时，之后每小时 ¥88，封顶 ¥799/12 小时');
    expect(planText({ mode: 'person', startPrice: 1900, startHours: 1, hourPrice: 1990 })).toBe('按人按小时，起开 ¥19/1 小时/人，之后每小时 ¥19.9/人');
  });
});
