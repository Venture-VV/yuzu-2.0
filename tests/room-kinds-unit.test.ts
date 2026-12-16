// 店主 2026-12-15 第 2 批 2d（docs/ROOM_BILLING_1215.md 第 3.1 节、FJ3、FJ21）：房型种类加「虫洞」，不要数据库。
//   · 种类五种：技师服务房、开房计时房、客房、休息大厅、虫洞；虫洞房型管的业态不能是技师服务类、客房；
//   · 虫洞位 = 「虫洞位的业态」清单里的，或种类是虫洞的房型管的（读规则时带上、不存进规则）；
//   · 虫洞房型的收费只能不收房费（虫洞费照旧按规则收），换算时写明虫洞费照旧。

import { describe, expect, it } from 'vitest';
import { categoryProblem, ROOM_SOURCE_LABELS, ROOM_SOURCES, type RoomCategoriesAdmin } from '../src/shared/room-center';
import { DEFAULT_ROOM_CENTER_RULES, isWormholeType, MAX_NEW_ROOM_FEE_PERIODS, newRoomFeeApplies, newRoomFeeUsed, normalizeRoomCenterRules, toggleNewRoomFee } from '../src/shared/room-center-rules';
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
  const at = (iso: string, minutes: number) => new Date(Date.parse(iso) + minutes * 60_000);
  const sw = (enabled: boolean, s: string | null, periods: { from: string; to: string }[] = []) => ({ newRoomFee: { enabled, since: s, periods } });

  it('开着要有打开的时刻，没有的当没开；关着的留着上次打开的时刻；以前的几段去掉不成样的、排好序', () => {
    expect(norm({ enabled: true, since })).toEqual({ enabled: true, since, periods: [] });
    expect(norm({ enabled: true, since: null })).toEqual({ enabled: false, since: null, periods: [] });
    expect(norm({ enabled: true, since: '不是时刻' })).toEqual({ enabled: false, since: null, periods: [] });
    expect(norm({ enabled: false, since })).toEqual({ enabled: false, since, periods: [] });
    expect(norm(undefined)).toEqual({ enabled: false, since: null, periods: [] });
    const p1 = { from: since, to: at(since, 60).toISOString() };
    const p0 = { from: at(since, -600).toISOString(), to: at(since, -300).toISOString() };
    expect(norm({ enabled: false, since, periods: [p1, { from: since, to: since }, { from: 'x', to: since }, 3, p0] }).periods).toEqual([p0, p1]);
    const many = Array.from({ length: MAX_NEW_ROOM_FEE_PERIODS + 5 }, (_, i) => ({ from: at(since, i * 10).toISOString(), to: at(since, i * 10 + 5).toISOString() }));
    const kept = norm({ enabled: false, since, periods: many }).periods;
    expect(kept).toHaveLength(MAX_NEW_ROOM_FEE_PERIODS);
    expect(kept.at(-1)).toEqual(many.at(-1));
  });

  it('打开过的店（开着或关了）结账要查计费单，没打开过的不查；新规矩只管开着时、打开以后开的房', () => {
    expect(newRoomFeeUsed(sw(true, since))).toBe(true);
    expect(newRoomFeeUsed(sw(false, since))).toBe(true);
    expect(newRoomFeeUsed(sw(false, null))).toBe(false);
    const later = at(since, 1);
    expect(newRoomFeeApplies(sw(true, since), later)).toBe(true);
    expect(newRoomFeeApplies(sw(true, since), at(since, -1))).toBe(false);
    expect(newRoomFeeApplies(sw(false, since), later)).toBe(false);
  });

  // 拦的缺陷：关掉开关以后，打开着的时候开的、没开始计费的房退回旧规矩把整段补收（Codex 审查 #686）
  it('关掉时记下打开着的那一段：那一段里开的房照新规矩收完，关掉以后、再打开以前开的照旧（不中途变价）', () => {
    const off = toggleNewRoomFee({ enabled: true, since, periods: [] }, false, at(since, 120));
    expect(off).toEqual({ enabled: false, since, periods: [{ from: since, to: at(since, 120).toISOString() }] });
    expect(newRoomFeeUsed({ newRoomFee: off })).toBe(true);
    expect(newRoomFeeApplies({ newRoomFee: off }, at(since, 30))).toBe(true);
    expect(newRoomFeeApplies({ newRoomFee: off }, at(since, 120))).toBe(false);
    expect(newRoomFeeApplies({ newRoomFee: off }, at(since, -30))).toBe(false);
    // 再打开：新的时刻；中间关着时开的房照旧，第一段里开的还按新规矩
    const on = toggleNewRoomFee(off, true, at(since, 240));
    expect(on).toEqual({ enabled: true, since: at(since, 240).toISOString(), periods: off.periods });
    expect(newRoomFeeApplies({ newRoomFee: on }, at(since, 30))).toBe(true);
    expect(newRoomFeeApplies({ newRoomFee: on }, at(since, 180))).toBe(false);
    expect(newRoomFeeApplies({ newRoomFee: on }, at(since, 300))).toBe(true);
    // 没变的原样；关着再关不加段
    expect(toggleNewRoomFee(on, true, at(since, 500))).toBe(on);
    expect(toggleNewRoomFee(off, false, at(since, 500))).toBe(off);
    // 最多留最近几段
    let r = { enabled: false, since: null as string | null, periods: [] as { from: string; to: string }[] };
    for (let i = 0; i < MAX_NEW_ROOM_FEE_PERIODS + 3; i++) {
      r = toggleNewRoomFee(toggleNewRoomFee(r, true, at(since, i * 10)), false, at(since, i * 10 + 5));
    }
    expect(r.periods).toHaveLength(MAX_NEW_ROOM_FEE_PERIODS);
    expect(r.periods.at(-1)!.to).toBe(at(since, (MAX_NEW_ROOM_FEE_PERIODS + 2) * 10 + 5).toISOString());
  });
});
