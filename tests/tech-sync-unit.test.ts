// 技师需求同步纯单元测试（不依赖数据库，npm run test:unit 可直接运行）：
//   · 需求 1：两档（专业/资深）固定金额提成、按分钟 × 板块单价 + 扩钟固定提成计算与计算式展示
//   · 需求 2：单双钟分区（≤70 分钟单钟 / >70 分钟双钟）、加单钟半价半时长与加双钟原价全时长、可选项生成
//   · 需求 3：包房终端加钟 pending 描述（兼容带/不带 extendMode）、接单 10 分钟未起钟告警聚合

import { describe, expect } from 'vitest';
import { test } from './steps';
import {
  DEFAULT_CLOCKROOM_RULES,
  DEFAULT_COMMISSION_RULES,
  describePerMinute,
  clockCategoryText,
  extensionOptionsFor,
  extensionTier,
  itemClockCategory,
  lineCommission,
  quoteExtension,
  startOverdueAlertsOf,
  TANGQI_MINUTE_BOARDS,
  TECH_COMMISSION_TIERS,
  type CommissionRules,
} from '@shared/clockroom';
import { DEFAULT_TECH_MOBILE_SETTINGS, distributeUnsettledMinutes, MOBILE_DISPATCH_ACCEPT_MINUTES, MOBILE_DISPATCH_START_MINUTES, normalizeTechMobileSettings } from '@shared/tech-mobile';
import { extendOp, terminalOpLabel } from '../src/client/features/room-terminal/terminalOps';

describe('需求 1：两档提成与按分钟 + 扩钟固定提成纯函数', () => {
  const perMinuteRules: CommissionRules = {
    ...DEFAULT_COMMISSION_RULES,
    calcVersion: 2,
    base: { kind: 'fixed', perClock: { professional: 8000, premium: 10000 } },
    designatedBonus: 0,
    callBonus: 3000,
    stars: {},
    items: { '99': { kind: 'fixed', perClock: { professional: 9500, premium: 12000 } } },
    perMinute: {
      boards: TANGQI_MINUTE_BOARDS,
      categories: { SPA身体: 'spa', 足部疗愈: 'care', 助浴: 'bath' },
      items: {},
    },
  };

  test('档位、扩钟、历史规则与分钟分配', async ({ step }) => {
    await step('技师提成固定两档为专业与资深', () => expect(TECH_COMMISSION_TIERS).toEqual(['professional', 'premium']));

    await step('按分钟模式下：普通轮钟/点钟 = 实际分钟 × 板块单价；扩钟额外加上扩钟提成固定金额', () => {
      const rot = lineCommission(perMinuteRules, {
        itemId: 1,
        tier: 'professional',
        quantity: 1,
        amount: 39800,
        callType: 'rotation',
        category: 'SPA身体',
        minutes: 70,
      });
      expect(rot.base).toBe(13300);
      expect(rot.bonus).toBe(0);
      expect(rot.formula).toBe('70 分钟 × ¥1.90（SPA·采耳·中医 · 专业）= ¥133.00');

      const call = lineCommission(perMinuteRules, {
        itemId: 1,
        tier: 'premium',
        quantity: 1,
        amount: 45800,
        callType: 'call',
        category: 'SPA身体',
        minutes: 70,
      });
      expect(call.base).toBe(14700);
      expect(call.bonus).toBe(3000);
      expect(call.base + call.bonus).toBe(17700);
      expect(call.formula).toContain('+ 扩钟提成 1 × ¥30.00 = ¥177.00');
    });
    await step('未归板块与单独设置的项目按两档（专业/资深）固定金额计算，扩钟同样叠加扩钟提成', () => {
      const singleTierItem = lineCommission(perMinuteRules, {
        itemId: 99,
        tier: 'standard',
        quantity: 1,
        amount: 29800,
        callType: 'rotation',
        category: '其他',
        minutes: 60,
      });
      expect(singleTierItem.base).toBe(9500);
      expect(singleTierItem.bonus).toBe(0);

      const seniorCall = lineCommission(perMinuteRules, {
        itemId: 99,
        tier: 'premium',
        quantity: 2,
        amount: 59600,
        callType: 'call',
        category: '其他',
        minutes: 120,
      });
      expect(seniorCall.base).toBe(24000);
      expect(seniorCall.bonus).toBe(6000);
      expect(seniorCall.formula).toContain('扩钟提成 2 × ¥30.00');
    });
    await step('describePerMinute 在配置了扩钟提成时带出扩钟金额摘要', () => {
      expect(describePerMinute(perMinuteRules.perMinute!, 3000)).toContain('扩钟提成另加 ¥30.00/钟');
      expect(describePerMinute(perMinuteRules.perMinute!, 0)).not.toContain('扩钟提成');
    });
    await step('历史规则版本（未带 calcVersion: 2）保持旧计算语义，不回溯改写已结历史扩钟单与旧档位兜底', () => {
      const legacyPerMinute: CommissionRules = {
        ...perMinuteRules,
        calcVersion: undefined,
        base: { kind: 'fixed', perClock: { standard: 5000, professional: 6000 } },
      };
      // 历史按分钟版本虽带正 callBonus，但仍按旧语义不叠加 callBonus
      const legacyCall = lineCommission(legacyPerMinute, {
        itemId: 1,
        tier: 'professional',
        quantity: 1,
        amount: 39800,
        callType: 'call',
        category: 'SPA身体',
        minutes: 60,
      });
      expect(legacyCall.base).toBe(11400);
      expect(legacyCall.bonus).toBe(0);

      // 历史固定金额版本保留原 standard 档位优先序
      const legacyFixed: CommissionRules = {
        base: { kind: 'fixed', perClock: { standard: 5000, professional: 6000 } },
        designatedBonus: 0,
        callBonus: 0,
        items: {},
        perMinute: null,
      };
      expect(
        lineCommission(legacyFixed, {
          itemId: 2,
          tier: 'standard',
          quantity: 1,
          amount: 20000,
          callType: 'rotation',
        }).base,
      ).toBe(5000);
    });
    await step('distributeUnsettledMinutes 对同一张未结账钟单的多条明细按计划分钟分摊，绝不重复计入整单耗时', () => {
      const startedAt = '2026-12-15T06:00:00.000Z';
      const endedAt = '2026-12-15T08:00:00.000Z'; // 120 分钟
      const two60 = distributeUnsettledMinutes(
        [
          { sessionId: 50, quantity: 1, duration: 60, plannedMinutes: 60, startedAt, endedAt, pausedSeconds: 0 },
          { sessionId: 50, quantity: 1, duration: 60, plannedMinutes: 60, startedAt, endedAt, pausedSeconds: 0 },
        ],
        endedAt,
      );
      expect(two60).toEqual([60, 60]);

      const doublePlusSingle = distributeUnsettledMinutes(
        [
          { sessionId: 51, quantity: 1, duration: 90, plannedMinutes: 90, startedAt, endedAt: '2026-12-15T08:15:00.000Z', pausedSeconds: 0 },
          { sessionId: 51, quantity: 1, duration: 90, plannedMinutes: 45, startedAt, endedAt: '2026-12-15T08:15:00.000Z', pausedSeconds: 0 },
        ],
        '2026-12-15T08:15:00.000Z',
      );
      expect(doublePlusSingle).toEqual([90, 45]);

      const waiting = distributeUnsettledMinutes([{ sessionId: 52, quantity: 1, duration: 60, plannedMinutes: null, startedAt: null, endedAt: null, pausedSeconds: 0 }], endedAt);
      expect(waiting).toEqual([60]);
    });
  });
});

test('需求 2：单双钟分区规则与加钟价格/时长计算', async ({ step }) => {
  await step('默认 70 分钟为界：≤70 分钟为单钟，>70 分钟为双钟', () => {
    expect(DEFAULT_CLOCKROOM_RULES.singleClockMaxMinutes).toBe(70);
    expect(itemClockCategory(60)).toBe('single');
    expect(itemClockCategory(70)).toBe('single');
    expect(itemClockCategory(71)).toBe('double');
    expect(itemClockCategory(90)).toBe('double');
    expect(itemClockCategory(120)).toBe('double');
  });
  await step('单钟项目加钟只有一种选择：原价、原时长', () => {
    const opts = extensionOptionsFor(70, 29800, 70);
    expect(opts).toHaveLength(1);
    expect(opts[0]).toMatchObject({ category: 'single', mode: 'single', unitPrice: 29800, minutes: 70 });
    expect(quoteExtension(60, 19800, 'single', 70)).toEqual({ category: 'single', mode: 'single', unitPrice: 19800, minutes: 60 });
  });
  await step('双钟项目加钟区分加单钟（原价一半、时长一半）与加双钟（原价、完整时长）', () => {
    const opts = extensionOptionsFor(90, 39800, 70);
    expect(opts).toHaveLength(2);
    expect(opts[0]).toMatchObject({ category: 'double', mode: 'single', unitPrice: 19900, minutes: 45 });
    expect(opts[1]).toMatchObject({ category: 'double', mode: 'double', unitPrice: 39800, minutes: 90 });

    // 奇数分/奇数分钟做整数四舍五入
    const odd = quoteExtension(75, 29901, 'single', 70);
    expect(odd).toEqual({ category: 'double', mode: 'single', unitPrice: 14951, minutes: 38 });
  });
  await step('店主 2026-12-15：项目标了钟型的按标的——标单钟的只能整个加，标双钟的可以半个半个加；没标的按时长分界', () => {
    // 标了双钟的 60 分钟项目：可以加半个（专业价 49900 → 半个 24950、30 分钟）
    expect(itemClockCategory(60, 70, 'double')).toBe('double');
    const marked = extensionOptionsFor(60, 49900, 70, 'double');
    expect(marked.map((o) => [o.mode, o.unitPrice, o.minutes])).toEqual([
      ['single', 24950, 30],
      ['double', 49900, 60],
    ]);
    // 标了单钟的 90 分钟项目：只能整个加，带 double 也只按整个算
    expect(itemClockCategory(90, 70, 'single')).toBe('single');
    expect(extensionOptionsFor(90, 69900, 70, 'single')).toHaveLength(1);
    expect(quoteExtension(90, 69900, 'double', 70, 'single')).toEqual({ category: 'single', mode: 'single', unitPrice: 69900, minutes: 90 });
    // 没标的照旧按分界
    expect(itemClockCategory(90, 70, null)).toBe('double');
    expect(clockCategoryText(90, 70, 'single')).toBe('标了单钟');
    expect(clockCategoryText(90, 70, null)).toBe('90 分钟，没标钟型按时长算双钟（> 70 分钟）');
  });
  await step('加钟跟原钟单的档位：专业的按专业价加、资深的按资深价加；项目没有这一档的加不了（旧「标准」档认作专业，PC28）', () => {
    expect(extensionTier('professional', ['professional', 'premium'])).toBe('professional');
    expect(extensionTier('premium', ['professional', 'premium'])).toBe('premium');
    expect(extensionTier('premium', ['professional'])).toBeNull();
    expect(extensionTier('standard', ['professional', 'premium'])).toBe('professional');
    expect(extensionTier('standard', ['standard'])).toBe('standard');
    // 半价按客人这一档：专业 69900 半个 34950，资深 79900 半个 39950
    expect(quoteExtension(90, 69900, 'single', 70, 'double').unitPrice).toBe(34950);
    expect(quoteExtension(90, 79900, 'single', 70, 'double').unitPrice).toBe(39950);
  });
  await step('包房终端结果待确认兼容带与不带 extendMode 的加钟请求', () => {
    const opSingle = extendOp(12, 19900, 1, 'single');
    expect(opSingle.body).toMatchObject({ expectedTotal: 19900, extendMode: 'single' });
    expect(terminalOpLabel(opSingle)).toContain('加单钟');

    const opLegacy = extendOp(12, 39800, 1);
    expect(opLegacy.body).not.toHaveProperty('extendMode');
    expect(terminalOpLabel(opLegacy)).toContain('加钟');
  });
});

test('需求 3：派单 5 分钟接钟与 10 分钟未起钟告警聚合', async ({ step }) => {
  await step('默认常量分别为 5 分钟接钟、10 分钟起钟，且灰度开关默认关闭避免误罚旧版客户端', () => {
    expect(MOBILE_DISPATCH_ACCEPT_MINUTES).toBe(5);
    expect(MOBILE_DISPATCH_START_MINUTES).toBe(10);
    expect(DEFAULT_TECH_MOBILE_SETTINGS.dispatchAcceptEnabled).toBe(false);
    expect(normalizeTechMobileSettings({}).dispatchAcceptEnabled).toBe(false);
    expect(normalizeTechMobileSettings({ dispatchAcceptEnabled: true }).dispatchAcceptEnabled).toBe(true);
  });
  await step('仅筛选 status=waiting 且已触发 mobileStartOverdueAt 的钟单用于钟房标红和右上角弹窗', () => {
    const { alerts, byTech } = startOverdueAlertsOf([
      {
        id: 101,
        sessionNo: 'ZD-101',
        technicianId: 11,
        techNo: '08',
        techName: '林晚晴',
        itemName: '泰式舒压',
        tagCode: 'A001',
        status: 'waiting',
        spaceCode: 'F301',
        spaceName: '足浴一号',
        mobileAcceptedAt: '2026-12-15T06:00:00.000Z',
        mobileStartOverdueAt: '2026-12-15T06:10:00.000Z',
      },
      {
        id: 102,
        sessionNo: 'ZD-102',
        technicianId: 12,
        techNo: '09',
        techName: '沈知夏',
        itemName: '中式推拿',
        tagCode: 'A002',
        status: 'serving',
        spaceCode: 'F302',
        spaceName: '足浴二号',
        mobileAcceptedAt: '2026-12-15T06:00:00.000Z',
        mobileStartOverdueAt: '2026-12-15T06:10:00.000Z',
      },
    ]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.sessionId).toBe(101);
    expect(byTech.has(11)).toBe(true);
    expect(byTech.has(12)).toBe(false);
  });
});
