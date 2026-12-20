// 收银台快捷键速查卡（CX59 G5，A4 汤崎极简高定实体键帽风）：贴在收银机旁，一页双栏清晰速查。
import { CASHIER_KEY_GROUPS } from '../frontline/cashierDeskKeys';
import { PrintFrame } from './PrintFrame';
import { TouchillA4Head } from './TouchillSlip';

const EXACT = '[print-color-adjust:exact] [-webkit-print-color-adjust:exact]';

export function CashierKeysPrintPage() {
  return (
    <PrintFrame title="收银台快捷键" ready error={null} paper="a4">
      <div data-testid="print-cashier-keys">
        <TouchillA4Head title="收银台快捷键" pill="速查卡" subtitle="贴于收银台旁 · 全键盘极速操作对照（按 ? 可随时在收银页打开）" rightMeta="A4 桌面速查" />
        <div className="grid grid-cols-2 gap-x-6 gap-y-4">
          {CASHIER_KEY_GROUPS.map((g) => (
            <section key={g.title} className="break-inside-avoid">
              <h2 className="mb-1.5 border-b-[1.5px] border-black pb-1 text-[13px] font-extrabold tracking-[0.04em]">{g.title}</h2>
              <div className="divide-y divide-dotted divide-black/45">
                {g.rows.map((r) => (
                  <div key={r.keys} className="flex items-center justify-between gap-3 py-1.5 text-[12.5px]">
                    <span className={`shrink-0 rounded-[4px] border border-b-2 border-black px-2 py-0.5 font-mono text-[11px] leading-tight font-extrabold ${EXACT}`}>{r.keys}</span>
                    <span className="min-w-0 flex-1 text-right font-medium">{r.does}</span>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </PrintFrame>
  );
}
