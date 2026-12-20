// USB 打印中转（服务器直连，docs/HARDWARE.md 第 11.2 节）：外壳替人开着主线的 usb-print-relay.ps1（随安装包带着，与网页上下载的同一份），
// 掉了 5 秒后按当前设置重开（start() 换掉或 stop() 停掉的旧进程退出时不管，PR #903 审查 P1）。约定（心跳只回状态、交给打印队列成功才算打出、交不出复位连接）都在脚本里，这里不另写一份。
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { listPrintersCommand, relayCommand } from './core/relay-command';

const RESTART_MS = 5000;
const MAX_LINES = 40;

export class PrintRelaySupervisor {
  private child: ChildProcess | null = null;
  private stopped = true;
  private lines: string[] = [];
  private restart: NodeJS.Timeout | null = null;
  private map = '';
  private allow = '';

  constructor(private resourcesPath: string) {}

  script(): string {
    return join(this.resourcesPath, 'usb-print-relay.ps1');
  }

  start(map: string, allow: string): void {
    this.stop();
    if (!map.trim()) return;
    if (process.platform !== 'win32') {
      this.note('打印中转只在 Windows 上开（macOS / Linux 用 device-usb-relay）');
      return;
    }
    if (!existsSync(this.script())) {
      this.note(`安装包里没有 ${this.script()}`);
      return;
    }
    this.map = map;
    this.allow = allow;
    this.stopped = false;
    this.spawn();
  }

  /** 总按当前的映射与允许来源开 */
  private spawn(): void {
    const child = spawn('powershell.exe', relayCommand(this.script(), this.map, this.allow), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    const onData = (buf: Buffer) => {
      for (const line of buf.toString('utf8').split(/\r?\n/)) if (line.trim()) this.note(line.trim());
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.on('exit', (code) => {
      // 已被 start() 换掉或 stop() 停掉的旧进程：不碰现在的进程，也不安排重开
      if (this.child !== child) return;
      this.child = null;
      if (this.stopped) return;
      this.note(`中转退出了（${code ?? '?'}），${RESTART_MS / 1000} 秒后重开`);
      if (this.restart) clearTimeout(this.restart);
      this.restart = setTimeout(() => {
        this.restart = null;
        if (!this.stopped && this.child === null) this.spawn();
      }, RESTART_MS);
    });
    child.on('error', (e) => this.note(`开不了 PowerShell：${e.message}`));
  }

  stop(): void {
    this.stopped = true;
    if (this.restart) clearTimeout(this.restart);
    this.restart = null;
    this.child?.kill();
    this.child = null;
  }

  running(): boolean {
    return this.child !== null;
  }

  /** 这台电脑上的打印机名（填映射用） */
  listPrinters(): Promise<string[]> {
    if (process.platform !== 'win32') return Promise.resolve([]);
    return new Promise((resolve) => {
      execFile('powershell.exe', listPrintersCommand(), { windowsHide: true, timeout: 15_000 }, (err, stdout) => {
        if (err) {
          this.note(`列打印机失败：${err.message}`);
          resolve([]);
          return;
        }
        resolve(
          String(stdout)
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter(Boolean),
        );
      });
    });
  }

  private note(line: string): void {
    this.lines.push(`${new Date().toLocaleTimeString('zh-CN', { hour12: false })} ${line}`);
    if (this.lines.length > MAX_LINES) this.lines.shift();
  }

  log(): string[] {
    return [...this.lines];
  }
}
