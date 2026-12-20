// 合同打印页（汤崎极简高定风 A4）：极细双线页眉（编号与版本徽章）、瑞士三线表、对称甲乙方签章栏。
// 浏览器「打印 → 存为 PDF」即标准合同 PDF，导出后照旧走法务审查、签署与用印。

import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { api, errorMessage } from '../../lib/api';
import { LoadFailed } from '../../components/LoadFailed';

interface Doc {
  contractNo: string;
  title: string;
  versionLabel: string;
  headerText: string;
  templateName: string | null;
  blocks: ({ kind: 'heading'; text: string } | { kind: 'para'; text: string } | { kind: 'table'; header: string[]; rows: string[][] })[];
}

const EXACT = '[print-color-adjust:exact] [-webkit-print-color-adjust:exact]';

export function ContractPrintPage() {
  const id = Number(useParams().id);
  const q = useQuery({ queryKey: ['print', 'contract', id], queryFn: () => api.get<Doc>(`/api/erp/contracts/${id}/document`), enabled: Number.isInteger(id) && id > 0, refetchOnWindowFocus: false });
  const d = q.data;
  return (
    <div className="min-h-screen bg-paper-2 py-6 print:bg-white print:py-0">
      <style>{'@page { size: A4; margin: 18mm 16mm; } @media print { .no-print { display: none !important; } }'}</style>
      <div className="no-print mx-auto mb-4 flex w-[210mm] max-w-full items-center gap-3 px-2">
        <button
          type="button"
          onClick={() => window.print()}
          disabled={!d}
          className="h-10 rounded-md bg-pine px-4 text-[14px] font-semibold text-paper disabled:opacity-50"
          data-testid="contract-print-go"
        >
          打印 / 存为 PDF
        </button>
        <span className="text-[13px] text-ink-3">{d?.templateName ? `按模板「${d.templateName}」排版` : d ? '没用模板：合同要素与两张表' : ''}</span>
      </div>
      <article
        className="mx-auto w-[210mm] max-w-full bg-white px-[16mm] py-[14mm] text-[12pt] leading-[1.75] text-black shadow-card print:w-auto print:p-0 print:shadow-none"
        data-testid="print-contract"
      >
        {q.error && !d ? (
          <LoadFailed title={`合同取不回来：${errorMessage(q.error)}`} onRetry={() => void q.refetch()} retrying={q.isFetching} className="no-print" testId="contract-print-error" />
        ) : !d ? (
          <p className="text-ink-3">正在准备……</p>
        ) : (
          <>
            <header className="mb-6 border-b-2 border-black pb-2">
              <div className="flex items-center justify-between gap-3">
                <p className="text-[9pt] font-semibold tracking-[0.04em] text-black/80">{d.headerText}</p>
                {d.versionLabel && <span className={`shrink-0 rounded-[4px] border border-black px-2 py-0.5 text-[8.5pt] font-bold tracking-[0.08em] ${EXACT}`}>{d.versionLabel}</span>}
              </div>
              <div className="mt-1 border-t border-black/40" />
            </header>

            {d.blocks.map((b, i) =>
              b.kind === 'heading' ? (
                i === 0 ? (
                  <h1 key={i} className="mb-6 text-center text-[18pt] font-extrabold tracking-[0.08em]">
                    {b.text}
                  </h1>
                ) : (
                  <h2 key={i} className="mt-5 mb-1.5 border-l-[3px] border-black pl-2.5 text-[12.5pt] font-bold">
                    {b.text}
                  </h2>
                )
              ) : b.kind === 'para' ? (
                <p key={i} className="mb-2 indent-[2em] text-justify whitespace-pre-wrap">
                  {b.text}
                </p>
              ) : (
                <table key={i} className="mb-4 w-full border-collapse border-y-[1.5px] border-black text-[10.5pt]">
                  <thead>
                    <tr className="border-b border-black">
                      {b.header.map((h) => (
                        <th key={h} className="px-2.5 py-1.5 text-left font-bold">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, j) => (
                      <tr key={j} className="border-b border-black/25 last:border-b-0">
                        {r.map((c, k) => (
                          <td key={k} className="px-2.5 py-1.5 align-top">
                            {c}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ),
            )}

            <div className="mt-12 grid grid-cols-2 gap-10 border-t-[1.5px] border-black pt-5 text-[11pt] break-inside-avoid">
              <div className="space-y-3">
                <p className="font-bold">甲方（盖章）：</p>
                <p className="border-b border-black/60 pb-1">代表签字：</p>
                <p className="border-b border-black/60 pb-1">签署日期：</p>
              </div>
              <div className="space-y-3">
                <p className="font-bold">乙方（盖章）：</p>
                <p className="border-b border-black/60 pb-1">代表签字：</p>
                <p className="border-b border-black/60 pb-1">签署日期：</p>
              </div>
            </div>
          </>
        )}
      </article>
    </div>
  );
}
