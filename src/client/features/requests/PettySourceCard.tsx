import type { PettySource } from '@shared/requests';
import { formatAmount } from '@shared/money';

export function PettySourceCard({ source }: { source?: PettySource | null }) {
  if (!source) return null;
  return (
    <details className="rounded-lg bg-paper-2 p-3 text-[13px]" data-testid="rq-petty-source">
      <summary className="cursor-pointer font-medium">
        零采转入 · {source.supplier}
        {typeof source.amountCents === 'number' && <> · 原含税总额 ¥{formatAmount(source.amountCents)}</>}
      </summary>
      <div className="mt-2 space-y-1 break-words text-ink-2">
        <p>
          {source.items} · {source.qty} 件{source.urgent ? ' · 原申请紧急' : ''}
        </p>
        {source.quoteNote && <p>价格依据　{source.quoteNote}</p>}
        {source.necessityNote && <p>采购必要性　{source.necessityNote}</p>}
        {source.splitNote && <p>拆单说明　{source.splitNote}</p>}
        <p>审批按正式需求单重新核对。总额无法按件整分均摊时，请核实报价后填写单价。</p>
      </div>
    </details>
  );
}
