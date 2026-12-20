// USB 打印中转的 PowerShell 命令（docs/HARDWARE.md 第 11.2 节）：外壳替人开着随安装包带的 usb-print-relay.ps1（与网页上下载的同一份）。

/** PowerShell 单引号字符串：里面的单引号写两个 */
export const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** -EncodedCommand：先把输出编码设成 UTF-8，免得中文 Windows 上日志乱码；打印机名带空格、引号都不用另转义 */
function encoded(cmd: string): string[] {
  return [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-EncodedCommand',
    Buffer.from(`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${cmd}`, 'utf16le').toString('base64'),
  ];
}

/** 开中转：& 'usb-print-relay.ps1' -Map '9101=…' [-AllowFrom '…'] */
export function relayCommand(script: string, map: string, allow: string): string[] {
  return encoded(`& ${psQuote(script)} -Map ${psQuote(map.trim())}${allow.trim() ? ` -AllowFrom ${psQuote(allow.trim())}` : ''}`);
}

/** 列这台电脑上的打印机名（设置页「列出打印机」）：一行一个；没有 Get-Printer 的老系统用 WMI */
export function listPrintersCommand(): string[] {
  return encoded('if (Get-Command Get-Printer -ErrorAction SilentlyContinue) { Get-Printer | ForEach-Object { $_.Name } } else { Get-WmiObject Win32_Printer | ForEach-Object { $_.Name } }');
}

/** 解出 -EncodedCommand 里的脚本（用例与排障用） */
export function decodeCommand(args: string[]): string {
  const i = args.indexOf('-EncodedCommand');
  return i < 0 ? '' : Buffer.from(args[i + 1] ?? '', 'base64').toString('utf16le');
}
