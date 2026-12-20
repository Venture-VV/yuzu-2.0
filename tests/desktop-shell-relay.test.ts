// Windows 外壳的 USB 打印中转看护（desktop-shell/src/relay.ts，docs/STORE_APPS.md 第 4.4 节）：PowerShell 换成假进程，
// 核对改了设置重开以后，旧进程晚到的退出不会按旧映射 / 旧允许来源再开一个、也不顶掉新进程（PR #903 审查 P1）。
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeChild extends EventEmitter {
  args: string[];
  killed: boolean;
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: () => boolean;
}

const spawned: FakeChild[] = [];

vi.mock('node:child_process', () => ({
  execFile: vi.fn(),
  spawn: vi.fn((_cmd: string, args: string[]) => {
    const child = Object.assign(new EventEmitter(), { args, killed: false, stdout: new EventEmitter(), stderr: new EventEmitter() }) as FakeChild;
    child.kill = () => {
      child.killed = true;
      return true;
    };
    spawned.push(child);
    return child;
  }),
}));
vi.mock('node:fs', async (orig) => ({ ...(await orig<typeof import('node:fs')>()), existsSync: () => true }));

const { PrintRelaySupervisor } = await import('../desktop-shell/src/relay');
const { decodeCommand } = await import('../desktop-shell/src/core/relay-command');

/** 第 i 个开出来的假进程 */
function nth(i: number): FakeChild {
  const c = spawned[i];
  if (!c) throw new Error(`没有开出第 ${i + 1} 个进程`);
  return c;
}

/** 假进程拿到的映射（-EncodedCommand 解开看） */
const mapOf = (c: FakeChild) => decodeCommand(c.args);

describe('打印中转看护', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;

  beforeEach(() => {
    spawned.length = 0;
    vi.useFakeTimers();
    Object.defineProperty(process, 'platform', { value: 'win32' });
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(process, 'platform', platform);
  });

  it('改了设置重开后，旧进程晚到的退出不按旧映射复活、不顶掉新进程', () => {
    const relay = new PrintRelaySupervisor('C:\\app\\resources');
    relay.start('9101=OLD', '10.0.0.1');
    const old = nth(0);
    relay.start('9102=NEW', '10.0.0.2');
    const fresh = nth(1);
    expect(old.killed).toBe(true);
    expect(mapOf(fresh)).toContain('9102=NEW');
    old.emit('exit', 1);
    vi.advanceTimersByTime(10_000);
    expect(spawned).toHaveLength(2);
    expect(relay.running()).toBe(true);
    // 新进程自己掉了：5 秒后按当前设置重开
    fresh.emit('exit', 1);
    expect(relay.running()).toBe(false);
    vi.advanceTimersByTime(5_000);
    expect(spawned).toHaveLength(3);
    expect(mapOf(nth(2))).toContain('9102=NEW');
    expect(mapOf(nth(2))).not.toContain('9101=OLD');
    relay.stop();
  });

  it('等重开的那 5 秒里改了设置：旧的重开计时作废，只按新设置开一个', () => {
    const relay = new PrintRelaySupervisor('C:\\app\\resources');
    relay.start('9101=OLD', '');
    nth(0).emit('exit', 1);
    relay.start('9102=NEW', '');
    vi.advanceTimersByTime(10_000);
    expect(spawned).toHaveLength(2);
    expect(mapOf(nth(1))).toContain('9102=NEW');
    relay.stop();
  });

  it('停了以后进程退出不重开', () => {
    const relay = new PrintRelaySupervisor('C:\\app\\resources');
    relay.start('9101=A', '');
    relay.stop();
    nth(0).emit('exit', 0);
    vi.advanceTimersByTime(10_000);
    expect(spawned).toHaveLength(1);
    expect(relay.running()).toBe(false);
  });
});
