import { useEffect } from 'react';

// 先占住的打印窗口（收银台 F9 打单并锁单，frontdesk/hotkeys.tsx 的 reservePrintWindow）：按键当下开这一页占住窗口，
// 锁好账以后收银台再让它去读预结单、打印；没锁成的收银台直接关掉。这一页不读数据、不调打印。
// 原来占的是空白窗口（about:blank），Windows 外壳「柚子门店」只放门店系统同源的新窗口，空白的被拦下（店主 2026-12-21 现场）。

export function PrintWaitPage() {
  useEffect(() => {
    document.title = '预结单';
  }, []);
  return (
    <p className="p-6 text-[14px] text-ink-2" data-testid="print-wait">
      正在锁单，锁好后自动打印…
    </p>
  );
}
