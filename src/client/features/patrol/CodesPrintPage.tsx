// 巡场二维码（A4，汤崎极简高定酒店标牌风，一页 6 张）：
// 二维码载荷严格保持 patrolLink(portal, p.token) 不变，现场已张贴的既有巡场码无需更换、照常扫码；仅升级新打印的标牌版式。

import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { patrolLink, type PatrolPointsAdmin } from '@shared/patrol';
import { api, errorMessage } from '../../lib/api';
import { QrCode } from '../../canteen-kit/QrCode';
import { PrintFrame } from '../print/PrintFrame';

const EXACT = '[print-color-adjust:exact] [-webkit-print-color-adjust:exact]';

export function PatrolCodesPrintPage() {
  const { ids } = useParams();
  const list = useQuery({ queryKey: ['patrol', 'points'], queryFn: () => api.get<PatrolPointsAdmin>('/api/erp/patrol/points') });
  const wanted =
    ids === 'all'
      ? null
      : new Set(
          (ids ?? '')
            .split(',')
            .map(Number)
            .filter((n) => Number.isInteger(n) && n > 0),
        );
  const points = (list.data?.points ?? []).filter((p) => p.active && (!wanted || wanted.has(p.id)));
  const portal = list.data?.portalUrl ?? '';
  const error = list.error
    ? errorMessage(list.error)
    : list.data && !portal
      ? '还没填员工入口地址：在「员工食堂 → 设置」里填好再打印'
      : list.data && points.length === 0
        ? '没有要打印的场所（停用的不打印）'
        : null;
  const pages: (typeof points)[] = [];
  for (let i = 0; i < points.length; i += 6) pages.push(points.slice(i, i + 6));
  return (
    <PrintFrame title="安保巡场 · 场所二维码" ready={list.isSuccess} error={error} paper="a4">
      {pages.map((page, i) => (
        <div key={i} className="grid h-[265mm] grid-cols-2 grid-rows-3 gap-[4mm] [&:not(:last-child)]:break-after-page" data-testid="patrol-codes-page">
          {page.map((p) => (
            <div
              key={p.id}
              className="relative flex flex-col items-center justify-between rounded-[3mm] border border-dashed border-black/45 p-[3.5mm] text-center"
              data-testid={`patrol-code-${p.name}`}
            >
              {/* 四角裁切准星 */}
              <span className="pointer-events-none absolute top-[1.5mm] left-[1.5mm] size-[2.5mm] border-t-2 border-l-2 border-black" aria-hidden />
              <span className="pointer-events-none absolute top-[1.5mm] right-[1.5mm] size-[2.5mm] border-t-2 border-r-2 border-black" aria-hidden />
              <span className="pointer-events-none absolute bottom-[1.5mm] left-[1.5mm] size-[2.5mm] border-b-2 border-l-2 border-black" aria-hidden />
              <span className="pointer-events-none absolute right-[1.5mm] bottom-[1.5mm] size-[2.5mm] border-r-2 border-b-2 border-black" aria-hidden />

              <div className="flex w-full items-center justify-between border-b border-black pb-[1.5mm]">
                <span className="text-[10px] font-extrabold tracking-[0.2em]">TOUCHILL</span>
                <span className={`rounded-[3px] bg-black px-1.5 py-0.5 text-[10px] font-bold tracking-[0.12em] text-white ${EXACT}`}>安保巡场</span>
              </div>

              <div className="my-auto flex flex-col items-center py-[1mm]">
                <p className="text-[20px] leading-tight font-extrabold tracking-[0.02em]">{p.name}</p>
                {p.area && <p className="mt-[0.5mm] text-[11px] font-semibold text-black/75">{p.area}</p>}
                <div className="mt-[2mm] rounded-[2mm] border border-black p-[1.5mm]">
                  <QrCode text={patrolLink(portal, p.token)} className="size-[43mm]" color="black" eye="black" label={`${p.name} 的巡场二维码`} />
                </div>
              </div>

              <p className="w-full border-t border-dotted border-black/60 pt-[1mm] text-[10px] font-semibold text-black/75">汤崎 WCP「巡场」扫码，或手机相机直接扫</p>
            </div>
          ))}
        </div>
      ))}
    </PrintFrame>
  );
}
