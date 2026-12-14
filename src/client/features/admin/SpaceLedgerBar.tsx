// 「空间台账 → 房态房型」上面的台账一栏（店主 2026-12-11：「空间」页签与房态房型重了，删掉，台账的总数挪到这里，docs/CRM_ROOM_FLOW.md 第 24 节）：
// 几个在用、停用；停用的空间不在树上，收在「停用的空间」里点开、改回在用；不要了的勾几个（或全选）删掉（店主 2026-12-12，第 46 节）。
// 店主 2026-12-14 瘦身（docs/SPACES.md 第 15 节）：「没核对的」「客房没品牌名的」两条提醒去掉（KT2、KT3）。新建空间的按钮在房态房型的标题栏。

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Space, SpaceLedger } from '@shared/spaces';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import { Notice } from '../../components/ui';
import { useInvalidateSpaces } from '../spaces/queries';
import { DeletePicker } from './DeletePicker';

const byCode = (a: Space, b: Space) => a.code.localeCompare(b.code, 'zh-CN', { numeric: true });

/** 一排房号，点一个打开空间详情 */
function CodeChips({ spaces, onOpen, testId }: { spaces: Space[]; onOpen: (id: number) => void; testId: string }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5">
      {spaces.map((s) => (
        <li key={s.id}>
          <button
            type="button"
            onClick={() => onOpen(s.id)}
            title={s.displayName !== s.code ? `${s.displayName} · ${s.businessType}` : s.businessType}
            className="tap num relative rounded-md border border-line bg-paper px-2 py-1 text-[13px] font-semibold text-ink hover:bg-paper-2"
            data-testid={`${testId}-${s.code}`}
          >
            {s.code}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function SpaceLedgerBar({ ledger, onOpen }: { ledger: SpaceLedger; onOpen: (spaceId: number) => void }) {
  const [showInactive, setShowInactive] = useState(false);
  const invalidate = useInvalidateSpaces();
  const c = ledger.counts;
  const inactive = ledger.spaces.filter((s) => !s.active).sort(byCode);
  return (
    <div className="space-y-3" data-testid="spaces-summary">
      <p className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-[13px] text-ink-2">
        <span>
          <span className="num text-[15px] font-bold text-ink">{c.active}</span> 个在用的空间
          {inactive.length > 0 && <span className="text-ink-3">（另有停用的 {inactive.length} 个）</span>}
        </span>
        <span>
          区域 {ledger.zones.filter((z) => z.active).length} 个 · 楼层 {ledger.floors.filter((f) => f.active).length} 个
        </span>
        {c.roomSpaces > 0 && (
          <span>
            客房 {c.roomSpaces} 间 · 已挂接客房房间 {c.roomSpacesLinked} 间
          </span>
        )}
      </p>
      {c.spaces === 0 && (
        <Notice tone="info" title="台账还是空的">
          在「导入」里导入《房间列表》，或点上面「新建空间」逐个建。
        </Notice>
      )}
      {inactive.length > 0 && (
        <div>
          <button
            type="button"
            aria-expanded={showInactive}
            onClick={() => setShowInactive((v) => !v)}
            className="tap relative inline-flex items-center gap-1 text-[13px] font-semibold text-ink-2 hover:text-ink"
            data-testid="spaces-inactive-toggle"
          >
            <ChevronRight className={cn('size-4 transition-transform duration-150 ease-out', showInactive && 'rotate-90')} />
            停用的空间 {inactive.length} 个
          </button>
          {showInactive && (
            <div className="pl-5">
              <p className="text-[12.5px] text-ink-3">房态页、登记、排钟里都不出；要再用，点房号打开详情，改回「在用」保存；不要了的点「多选删除」。</p>
              <DeletePicker
                items={inactive.map((s) => ({ id: s.id, version: s.version, label: s.code, sub: s.displayName !== s.code ? `${s.displayName} · ${s.businessType}` : s.businessType }))}
                noun="空间"
                note="以后在「导入」里导入房型台账、写到同一个房号时，按原来那间恢复。挂着客房房间、里面有人用着的不能删。"
                testId="spaces-inactive-delete"
                onDelete={async (spaces) => {
                  await invalidate(await api.post<SpaceLedger>('/api/admin/spaces/delete', { spaces }));
                }}
                onUncertain={() => void invalidate()}
              >
                <CodeChips spaces={inactive} onOpen={onOpen} testId="spaces-inactive" />
              </DeletePicker>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
