// 技师手机端本机标识与早/晚班屏幕亮度调节（docs/TECH_MOBILE.md）：
//   · 本机持久 deviceKey 存放在微信本地存储（首次生成并长期复用，不上传多余隐私信息）；
//   · 与 WCP 员工账号形成一人一机绑定，请求 /api/staffmp/tech-mobile/* 时通过请求头携带；
//   · 保留 Demo 的早/晚班护眼屏幕亮度策略，并调用 wx.setScreenBrightness 实时生效。

import { uuid } from './uuid';

const DEVICE_KEY_STORAGE = 'wcp_tech_mobile_device_key';
const BRIGHTNESS_STORAGE = 'wcp_tech_mobile_brightness_mode';

export const HEADER_DEVICE_KEY = 'x-device-key';
export const HEADER_DEVICE_MODEL = 'x-device-model';
export const HEADER_DEVICE_OS = 'x-device-os';

export interface DeviceIdentity {
  deviceKey: string;
  deviceModel: string;
  deviceOs: string;
}

let cachedKey: string | null = null;

/** 生成并持久保存本机唯一标识（8–128 字符，符合服务端约束） */
export function ensureDeviceKey(): string {
  if (cachedKey) return cachedKey;
  try {
    const saved = wx.getStorageSync(DEVICE_KEY_STORAGE) as string;
    if (typeof saved === 'string' && saved.trim().length >= 8) {
      cachedKey = saved.trim();
      return cachedKey;
    }
  } catch {
    // 忽略存储读取异常，回落到新生成
  }
  const next = `tm-${uuid()}`;
  cachedKey = next;
  try {
    wx.setStorageSync(DEVICE_KEY_STORAGE, next);
  } catch {
    // 存储写失败时本次会话仍用内存值
  }
  return next;
}

/** 仅测试用：清理内存缓存 */
export function resetDeviceKeyCacheForTest(): void {
  cachedKey = null;
}

/** 读取设备机型与系统版本（优先新接口 wx.getDeviceInfo，兼容旧基础库回落 getSystemInfoSync） */
export function getDeviceIdentity(): DeviceIdentity {
  const deviceKey = ensureDeviceKey();
  let brand = '';
  let model = '';
  let system = '';
  try {
    const wxAny = wx as unknown as {
      getDeviceInfo?: () => { brand?: string; model?: string; system?: string };
      getSystemInfoSync?: () => { brand?: string; model?: string; system?: string };
    };
    const info = typeof wxAny.getDeviceInfo === 'function' ? wxAny.getDeviceInfo() : typeof wxAny.getSystemInfoSync === 'function' ? wxAny.getSystemInfoSync() : {};
    brand = (info.brand || '').trim();
    model = (info.model || '').trim();
    system = (info.system || '').trim();
  } catch {
    // 忽略设备信息读取异常
  }
  const rawModel = model && brand && !model.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${model}` : model || brand || '微信终端';
  return {
    deviceKey,
    deviceModel: rawModel.slice(0, 80),
    deviceOs: (system || 'WeChat').slice(0, 80),
  };
}

/** 请求技师手机端接口时携带的设备头 */
export function deviceHeaders(): Record<string, string> {
  const id = getDeviceIdentity();
  return {
    [HEADER_DEVICE_KEY]: id.deviceKey,
    [HEADER_DEVICE_MODEL]: id.deviceModel,
    [HEADER_DEVICE_OS]: id.deviceOs,
  };
}

/** 设备标识脱敏展示（与服务端 maskDeviceKey 一致） */
export function maskDeviceKey(key: string): string {
  const s = key.trim();
  if (!s) return '';
  if (s.length <= 10) return `${s.slice(0, 2)}***${s.slice(-2)}`;
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

// ── 早/晚班屏幕亮度调节（护眼模式） ──

export type BrightnessMode = 'auto' | 'day' | 'night';

export const BRIGHTNESS_LABELS: Record<BrightnessMode, string> = {
  auto: '按早晚班自动',
  day: '早班高亮（85%）',
  night: '晚班护眼（45%）',
};

export function loadBrightnessMode(): BrightnessMode {
  try {
    const v = wx.getStorageSync(BRIGHTNESS_STORAGE) as string;
    if (v === 'auto' || v === 'day' || v === 'night') return v;
  } catch {
    // 忽略读取失败
  }
  return 'auto';
}

export function saveBrightnessMode(mode: BrightnessMode): void {
  try {
    wx.setStorageSync(BRIGHTNESS_STORAGE, mode);
  } catch {
    // 忽略存储异常
  }
}

/** 计算目标亮度值（0–1）；晚班时段 19:00–07:00 自动降至护眼亮度 */
export function resolveBrightness(mode: BrightnessMode, hour = new Date().getHours()): { value: number; label: string } {
  if (mode === 'day') return { value: 0.85, label: '早班高亮 85%' };
  if (mode === 'night') return { value: 0.45, label: '晚班护眼 45%' };
  const isNight = hour >= 19 || hour < 7;
  return isNight ? { value: 0.45, label: '当前晚班护眼 45%' } : { value: 0.85, label: '当前早班高亮 85%' };
}

export function applyBrightness(mode: BrightnessMode): { value: number; label: string } {
  const resolved = resolveBrightness(mode);
  try {
    wx.setScreenBrightness({ value: resolved.value });
  } catch {
    // 开发者工具或不支持调节亮度时静默忽略
  }
  return resolved;
}
