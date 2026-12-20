// 资产标签（汤崎极简高定风）：二维码载荷严格保持 c.assetNo 不变，现场已贴旧标签照常扫码盘点；
// 支持标签机一张一个（40×30 / 50×30 等本机设置尺寸）与 A4 一页三列裁切版，统一采用黑底资产编号胶囊。

import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { ASSET_CATEGORY_LABELS, type AssetCard } from '@shared/assets';
import { labelQrSizeMm, labelTextScale } from '@shared/label-paper';
import { api, errorMessage } from '../../lib/api';
import { useSession } from '../../lib/session';
import { QrCode } from '../../canteen-kit/QrCode';
import { LabelBox, PrintFrame } from '../print/PrintFrame';
import { useLocalPrint } from '../print/localPrint';

const LABEL_BATCH = 300;
const EXACT = '[print-color-adjust:exact] [-webkit-print-color-adjust:exact]';

export function AssetLabelsPrintPage() {
  const { ids = '' } = useParams();
  const session = useSession();
  const local = useLocalPrint();
  const labelPaper = local.assetLayout === 'label' ? local.labelPaper : null;
  const wanted = [
    ...new Set(
      ids
        .split(',')
        .map(Number)
        .filter((x) => Number.isInteger(x) && x > 0),
    ),
  ];
  const cards = useQuery({
    queryKey: ['erp', 'assets', 'labels', wanted.join(',')],
    queryFn: async () => {
      const batches: number[][] = [];
      for (let i = 0; i < wanted.length; i += LABEL_BATCH) batches.push(wanted.slice(i, i + LABEL_BATCH));
      return (await Promise.all(batches.map((b) => api.get<AssetCard[]>(`/api/erp/assets?ids=${b.join(',')}`)))).flat();
    },
    enabled: wanted.length > 0,
  });
  const byId = new Map((cards.data ?? []).map((c) => [c.id, c]));
  const list = wanted.map((id) => byId.get(id)).filter((c): c is AssetCard => !!c);
  const error = cards.error
    ? errorMessage(cards.error)
    : wanted.length === 0 || (cards.isSuccess && list.length === 0)
      ? '没有要打印的资产标签'
      : cards.isSuccess && list.length < wanted.length
        ? `选的 ${wanted.length} 张里有 ${wanted.length - list.length} 张找不到，请回资产页重新选`
        : null;

  if (labelPaper) {
    const t = labelTextScale(labelPaper);
    const qr = labelQrSizeMm(labelPaper);
    return (
      <PrintFrame title="资产标签" ready={cards.isSuccess} error={error} paper={labelPaper}>
        {list.map((c) => (
          <LabelBox key={c.id} paper={labelPaper} className="flex-row items-center gap-[1.8mm]" testId="asset-label">
            <div className="shrink-0" style={{ width: `${qr}mm`, height: `${qr}mm` }}>
              <QrCode text={c.assetNo} className="size-full" color="black" eye="black" label={c.assetNo} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col justify-between self-stretch py-[0.5mm]">
              <p className={`inline-block self-start rounded-[2px] bg-black px-1 py-[0.3mm] font-mono leading-none font-bold text-white break-all ${EXACT}`} style={{ fontSize: t.meta }}>
                {c.assetNo}
              </p>
              <p className="mt-[0.5mm] line-clamp-2 leading-tight font-extrabold" style={{ fontSize: t.sub }}>
                {c.name}
              </p>
              <p className="mt-auto truncate border-t border-dotted border-black/60 pt-[0.4mm] leading-tight text-black/80" style={{ fontSize: t.meta }}>
                {session.storeName}
                {c.departmentName ? ` · ${c.departmentName}` : ''}
              </p>
            </div>
          </LabelBox>
        ))}
      </PrintFrame>
    );
  }

  return (
    <PrintFrame title="资产标签" ready={cards.isSuccess} error={error} paper="a4">
      <div className="grid grid-cols-3 gap-0" data-testid="asset-labels">
        {list.map((c) => (
          <div key={c.id} className="flex h-[38mm] break-inside-avoid items-center gap-[3mm] border border-dashed border-black/45 p-[3mm]" data-testid="asset-label">
            <div className="shrink-0 rounded-[1.5mm] border border-black p-[1mm]">
              <QrCode text={c.assetNo} className="size-[26mm]" color="black" eye="black" label={c.assetNo} />
            </div>
            <div className="flex min-w-0 flex-1 flex-col self-stretch justify-between">
              <div>
                <p className="text-[9px] font-bold tracking-[0.14em] text-black/70">TOUCHILL · 资产</p>
                <p className={`mt-[0.8mm] inline-block rounded-[3px] bg-black px-1.5 py-[0.5mm] font-mono text-[10.5px] leading-none font-bold text-white ${EXACT}`}>{c.assetNo}</p>
                <p className="mt-[1.2mm] line-clamp-2 text-[11px] leading-tight font-extrabold">{c.name}</p>
              </div>
              <div className="border-t border-dotted border-black/60 pt-[0.8mm] text-[9px] leading-snug text-black/75">
                <p className="truncate">
                  {ASSET_CATEGORY_LABELS[c.category]}
                  {c.departmentName ? ` · ${c.departmentName}` : ''}
                </p>
                <p className="num">取得 {c.acquiredOn}</p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </PrintFrame>
  );
}
