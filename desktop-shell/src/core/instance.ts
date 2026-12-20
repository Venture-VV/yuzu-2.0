// 门店系统的实例核对（AGENTS.md「每套实例核对 YUZU_INSTANCE」；docs/STORE_APPS.md 第 4 节）：
// 第一次填地址时读 /api/ping，把实例（正式服、测试服·不作数……）与版本给人看、确认后记下；之后每次打开都再读一次，实例不符就拦住不进。
// 安卓外壳（android-store-app 的 Engine.java、MainActivity.java）是同一套规矩。
import { INSTANCE_LABELS, versionText, type InstanceKind } from '@shared/instance';
import type { PingReply } from '@shared/resilience';

export type PingInfo = Pick<PingReply, 'instance' | 'version' | 'commit' | 'timezone'>;

/** 实例的中文名；不认识的原样显示 */
export function instanceLabel(instance: string): string {
  return Object.hasOwn(INSTANCE_LABELS, instance) ? INSTANCE_LABELS[instance as InstanceKind] : instance || INSTANCE_LABELS.unset;
}

/** 不作数的实例（不是正式服）：设置页与拦截页上醒目提示 */
export const isCountedInstance = (instance: string) => instance === 'prod';

/** 解析 /api/ping 的回包；不是柚子门店系统的返回原因 */
export function parsePing(status: number, body: unknown): { ok: true; ping: PingInfo } | { ok: false; reason: string } {
  if (status !== 200) return { ok: false, reason: `门店系统回了 ${status}（地址对吗？）` };
  if (typeof body !== 'object' || body === null) return { ok: false, reason: '回的不是柚子门店系统的 /api/ping' };
  const b = body as Record<string, unknown>;
  if (b.ok !== true || typeof b.instance !== 'string' || !b.instance) return { ok: false, reason: '不是柚子门店系统（/api/ping 没有实例标识）' };
  return {
    ok: true,
    ping: {
      instance: b.instance,
      version: typeof b.version === 'string' ? b.version : '',
      commit: typeof b.commit === 'string' ? b.commit : '',
      timezone: typeof b.timezone === 'string' ? b.timezone : '',
    },
  };
}

/** 第一次填地址时给人看的确认内容 */
export function describePing(origin: string, ping: PingInfo): { label: string; version: string; warn: string; lines: string[] } {
  const label = instanceLabel(ping.instance);
  const version = ping.version ? versionText(ping.version, ping.commit) : '（没报版本）';
  const warn = isCountedInstance(ping.instance) ? '' : '注意：这不是正式服，这里的数据不作数。';
  return { label, version, warn, lines: [origin, `实例：${label}（${ping.instance}）`, `版本：${version}`, ...(warn ? [warn] : [])] };
}

export type InstanceVerdict = { kind: 'ok' } | { kind: 'mismatch'; expected: string; actual: string; message: string } | { kind: 'unconfirmed' };

/** 打开前的核对：没确认过 → 先去设置；对得上 → 进；对不上 → 拦住 */
export function checkInstance(origin: string, expected: string, ping: PingInfo): InstanceVerdict {
  if (!expected) return { kind: 'unconfirmed' };
  if (ping.instance === expected) return { kind: 'ok' };
  return {
    kind: 'mismatch',
    expected,
    actual: ping.instance,
    message:
      `这台电脑设的是「${instanceLabel(expected)}」（${expected}），${origin} 现在回的是「${instanceLabel(ping.instance)}」（${ping.instance}）。` +
      '可能是地址填错、服务器换了库或切了服。确认无误后到设置里重新核对地址。',
  };
}
