// 技师手机端小程序单元测试（不连真机与后端）：
//   · 工作台「功能模块」分组注册与搜索（技师手机端、钟单、提成、换机）
//   · 一人一机本机标识持久生成与脱敏、早/晚班护眼屏幕亮度策略
//   · 提成规则摘要、金额展示与日期偏移纯函数

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { entryGroups } from '../src/utils/entries';
import {
  ensureDeviceKey,
  maskDeviceKey,
  resetDeviceKeyCacheForTest,
  resolveBrightness,
} from '../src/utils/device';
import { shiftIsoDate, summarizeCommissionRules, techMobileEntryOpen, yuanText } from '../src/utils/tech-mobile';

const storage = new Map<string, unknown>();

beforeEach(() => {
  storage.clear();
  resetDeviceKeyCacheForTest();
  (globalThis as Record<string, unknown>).wx = {
    getStorageSync: vi.fn((k: string) => storage.get(k) ?? ''),
    setStorageSync: vi.fn((k: string, v: unknown) => storage.set(k, v)),
    getDeviceInfo: vi.fn(() => ({ brand: 'Apple', model: 'iPhone 15', system: 'iOS 18.2' })),
    setScreenBrightness: vi.fn(),
  };
});

describe('工作台功能模块：技师手机端入口', () => {
  it('在「功能模块」组下展示，开放与锁定状态均保留格子且可按关键词搜索', () => {
    const openGroups = entryGroups(['canteenHub', 'patrolHub', 'techMobileHub']);
    const mod = openGroups.find((g) => g.group === 'modules')!;
    expect(mod.label).toBe('功能模块');
    expect(mod.entries.map((e) => e.key)).toEqual(['canteenHub', 'patrolHub', 'techMobileHub']);
    expect(mod.entries[2]).toMatchObject({ label: '技师手机端', icon: 'techMobile', page: '/pages/tech-mobile/index' });
    expect(techMobileEntryOpen(['techMobileHub'])).toBe(true);
    expect(techMobileEntryOpen(['techMobileHubLocked'])).toBe(false);

    const lockedGroups = entryGroups(['techMobileHubLocked'], '换机');
    expect(lockedGroups.flatMap((g) => g.entries.map((e) => e.key))).toEqual(['techMobileHubLocked']);
    expect(entryGroups(['techMobileHub'], '提成').flatMap((g) => g.entries.map((e) => e.key))).toEqual(['techMobileHub']);
  });
});

describe('一人一机标识与早/晚班亮度策略', () => {
  it('首次生成合法设备标识并持久复用，脱敏规则与服务端一致', () => {
    const k1 = ensureDeviceKey();
    expect(k1.startsWith('tm-')).toBe(true);
    expect(k1.length).toBeGreaterThanOrEqual(30);
    resetDeviceKeyCacheForTest();
    expect(ensureDeviceKey()).toBe(k1);
    expect(maskDeviceKey('tm-device-abcdef123456')).toBe('tm-d…3456');
    expect(maskDeviceKey('12345678')).toBe('12***78');
  });

  it('早/晚班亮度：白天 0.85、晚间（19:00–07:00）护眼 0.45，可手动锁定', () => {
    expect(resolveBrightness('auto', 10).value).toBe(0.85);
    expect(resolveBrightness('auto', 21).value).toBe(0.45);
    expect(resolveBrightness('auto', 3).value).toBe(0.45);
    expect(resolveBrightness('day', 23).value).toBe(0.85);
    expect(resolveBrightness('night', 11).value).toBe(0.45);
  });
});

describe('技师手机端纯函数展示辅助', () => {
  it('金额展示（分→元）、日期偏移与提成规则概括', () => {
    expect(yuanText(17920)).toBe('¥179.20');
    expect(yuanText(null)).toBe('—');
    expect(shiftIsoDate('2026-12-14', -1)).toBe('2026-12-13');
    expect(shiftIsoDate('2026-12-01', -1)).toBe('2026-11-30');
    const lines = summarizeCommissionRules({
      base: { kind: 'percent', rateBp: 4000 },
      designatedBonus: 2000,
      items: { '1': { kind: 'fixed', perClock: { professional: 12000 } } },
    });
    expect(lines[0]).toContain('40%');
    expect(lines[1]).toContain('¥20.00');
    expect(lines.some((l) => l.includes('1 项单项目专项提成规则'))).toBe(true);
  });
});
