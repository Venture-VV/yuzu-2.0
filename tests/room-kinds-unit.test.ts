// 店主 2026-12-15 第 2 批 2d（docs/ROOM_BILLING_1215.md 第 3.1 节、FJ3、FJ21）：房型种类加「虫洞」，不要数据库。
//   · 种类五种：技师服务房、开房计时房、客房、休息大厅、虫洞；虫洞房型管的业态不能是技师服务类、客房；
//   · 虫洞位 = 「虫洞位的业态」清单里的，或种类是虫洞的房型管的（读规则时带上、不存进规则）；
//   · 虫洞房型的收费只能不收房费（虫洞费照旧按规则收），换算时写明虫洞费照旧。

import { describe, expect, it } from 'vitest';
import { categoryProblem, ROOM_SOURCE_LABELS, ROOM_SOURCES, type RoomCategoriesAdmin } from '../src/shared/room-center';
import { DEFAULT_ROOM_CENTER_RULES, isWormholeType, newRoomFeeApplies, newRoomFeeUsed, normalizeRoomCenterRules } from '../src/shared/room-center-rules';
import { convertOldPrices, oldPriceText } from '../src/shared/room-fee-convert';
import { categoriesFor, type TreeSpace } from '../src/shared/room-tree';
import { defaultFeePlan, feePlanProblem, FEE_MODES_BY_SOURCE } from '../src/shared/room-fees';

describe('房型种类', () => {
  it('五种，名字照设计稿', () => {
    expect(ROOM_SOURCES.map((s) => ROOM_SOURCE_LABELS[s])).toEqual(['技师服务房', '开房计时房', '客房', '休息大厅', '虫洞']);
  });

  it('虫洞房型管的业态：技师服务类、客房不行，自编的业态可以', () => {
    expect(categoryProblem('wormhole', ['虫洞'])).toBeNull();
    expect(categoryProblem('wormhole', ['合成胶囊位'])).toBeNull();
    expect(categoryProblem('wormhole', ['足浴'])).toContain('「足浴」是技师服务类的业态，要放在种类是「技师服务房」的房型里');
    expect(categoryProblem('wormhole', ['客房'])).toContain('只能放在来源是「客房」的房型里');
    expect(categoryProblem('wormhole', [])).toBe('请至少选一种业态');
    expect(categoryProblem('service', ['茶室'])).toBe('「茶室」不是技师服务类的业态，不能放在「技师服务房」里');
  });
});

describe('房间改归房型', () => {
  it('虫洞房型只列管着这种业态的', () => {
    const d = {
      categories: [
        { id: 1, name: '合成虫洞', source: 'wormhole', active: true, businessTypes: ['虫洞'] },
        { id: 2, name: '合成大厅', source: 'hall', active: true, businessTypes: ['休息大厅'] },
      ],
    } as unknown as RoomCategoriesAdmin;
    const names = (businessType: string) => categoriesFor(d, { businessType } as TreeSpace).map((c) => c.name);
    expect(names('虫洞')).toEqual(['合成虫洞', '合成大厅']);
    expect(names('合成茶位')).toEqual(['合成大厅']);
  });
});

describe('虫洞位', () => {
  it('清单里的，或种类是虫洞的房型管的', () => {
    const rules = { wormhole: { ...DEFAULT_ROOM_CENTER_RULES.wormhole, kindTypes: ['合成胶囊位'] } };
    expect(isWormholeType(rules, '虫洞')).toBe(true);
    expect(isWormholeType(rules, '合成胶囊位')).toBe(true);
    expect(isWormholeType(rules, '休息大厅')).toBe(false);
    expect(isWormholeType(DEFAULT_ROOM_CENTER_RULES, '合成胶囊位')).toBe(false);
  });

  it('从房型带上的那几样不存进规则：整理规则时去掉', () => {
    const loaded = { ...DEFAULT_ROOM_CENTER_RULES, wormhole: { ...DEFAULT_ROOM_CENTER_RULES.wormhole, kindTypes: ['合成胶囊位'] } };
    expect(normalizeRoomCenterRules(loaded).wormhole).toEqual({ businessTypes: ['虫洞'], cleanWindows: [], feeItemId: null });
  });
});

describe('虫洞房型的收费', () => {
  it('只能不收房费', () => {
    expect(FEE_MODES_BY_SOURCE.wormhole).toEqual(['none']);
    expect(defaultFeePlan('wormhole').mode).toBe('none');
    expect(feePlanProblem(defaultFeePlan('wormhole'), 'wormhole')).toBeNull();
    expect(feePlanProblem({ ...defaultFeePlan('service'), mode: 'hourly', hourPrice: 3800, minHours: 1 }, 'wormhole')).toBe('这类房间的收费只能选「不收房费」');
  });

  it('换算：有虫洞费的写明照旧按规则收，房型上不收房费', () => {
    const old = { kind: 'wormhole', itemName: '合成虫洞费', price: 3800 } as const;
    expect(oldPriceText(old)).toBe('虫洞费「合成虫洞费」每次 ¥38');
    expect(
      convertOldPrices(
        'wormhole',
        [
          { code: 'W201', old },
          { code: 'W202', old },
        ],
        null,
      ),
    ).toMatchObject({
      status: 'diff',
      plan: { mode: 'none' },
      olds: ['虫洞费「合成虫洞费」每次 ¥38：W201、W202'],
      notes: ['虫洞费「合成虫洞费」每次 ¥38 照旧在「房间 → 规则」里收，房型上写不收房费'],
    });
    expect(convertOldPrices('wormhole', [{ code: 'W201', old: { kind: 'none' } }], null)).toMatchObject({ status: 'ok', plan: { mode: 'none' }, notes: [] });
  });
});

describe('门店开关「新房费计价」（第 3 批 3b，FJ47）', () => {
  const since = '2026-12-16T02:00:00.000Z';
  const norm = (newRoomFee: unknown) => normalizeRoomCenterRules({ ...DEFAULT_ROOM_CENTER_RULES, newRoomFee }).newRoomFee;

  it('开着要有打开的时刻，没有的当没开；关着的留着上次打开的时刻', () => {
    expect(norm({ enabled: true, since })).toEqual({ enabled: true, since });
    expect(norm({ enabled: true, since: null })).toEqual({ enabled: false, since: null });
    expect(norm({ enabled: true, since: '不是时刻' })).toEqual({ enabled: false, since: null });
    expect(norm({ enabled: false, since })).toEqual({ enabled: false, since });
    expect(norm(undefined)).toEqual({ enabled: false, since: null });
  });

  it('打开过的店（开着或关了）结账要查计费单，没打开过的不查；新规矩只管开着时、打开以后开的房', () => {
    expect(newRoomFeeUsed({ newRoomFee: { enabled: true, since } })).toBe(true);
    expect(newRoomFeeUsed({ newRoomFee: { enabled: false, since } })).toBe(true);
    expect(newRoomFeeUsed({ newRoomFee: { enabled: false, since: null } })).toBe(false);
    const later = new Date(Date.parse(since) + 60_000);
    expect(newRoomFeeApplies({ newRoomFee: { enabled: true, since } }, later)).toBe(true);
    expect(newRoomFeeApplies({ newRoomFee: { enabled: true, since } }, new Date(Date.parse(since) - 60_000))).toBe(false);
    expect(newRoomFeeApplies({ newRoomFee: { enabled: false, since } }, later)).toBe(false);
  });
});
