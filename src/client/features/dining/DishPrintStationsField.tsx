// 菜品编辑里的「同时出单档口」（店主 2026-12-14，docs/DINING_BUFFET_ROOM.md 第 5.4 节、docs/PENDING_DECISIONS.md TS1–TS9）：
// 主档口以外，下单时这几个档口也出一张单（后厨没有屏幕，只出纸）。一行一个：选档口、写这边做什么（选填）、去掉；最多 3 个。

import { Plus, Trash2 } from 'lucide-react';
import { MAX_PRINT_STATION_TASK, MAX_PRINT_STATIONS } from '@shared/dish-print-stations';
import { Button, Input, Select } from '../../components/ui';

export interface PrintStationDraft {
  stationId: number | null;
  task: string;
}

/** 保存前核对：每行选了档口、不重复、不是主档口。不对返回一句话 */
export function printStationsFromDraft(rows: readonly PrintStationDraft[], mainStationId: number, nameOf: (id: number) => string): { stationId: number; task: string }[] | string {
  const out: { stationId: number; task: string }[] = [];
  for (const [i, r] of rows.entries()) {
    if (r.stationId === null) return `第 ${i + 1} 个同时出单档口还没选档口：选一个，或者把这一行去掉`;
    if (r.stationId === mainStationId) return `同时出单档口不能选这道菜的主档口「${nameOf(r.stationId)}」`;
    if (out.some((x) => x.stationId === r.stationId)) return `同时出单档口「${nameOf(r.stationId)}」选了两次`;
    out.push({ stationId: r.stationId, task: r.task.trim() });
  }
  return out;
}

export function DishPrintStationsField({
  rows,
  stations,
  mainStationId,
  onChange,
}: {
  rows: PrintStationDraft[];
  stations: { id: number; name: string; active: boolean }[];
  mainStationId: number | null;
  onChange: (rows: PrintStationDraft[]) => void;
}) {
  const setRow = (i: number, patch: Partial<PrintStationDraft>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div data-testid="dish-print-stations">
      <p className="text-[13px] font-semibold text-ink-2">同时出单档口 {rows.length === 0 && <span className="font-normal text-ink-3">· 只在主档口出单</span>}</p>
      <p className="mt-0.5 text-[12px] text-ink-3">
        下单时这几个档口也出一张单（只出纸，不进厨房屏），写上这边做什么，比如烤鸭在面点写「饼」。钱、沽清、扣料不变；传菜单、区域单只认主档口；已经下的单不跟着改。
      </p>
      <ul className="mt-2 space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2" data-testid={`dish-print-station-${i}`}>
            <Select
              fullWidth={false}
              className="min-h-11 w-[150px]"
              value={r.stationId ?? ''}
              onChange={(e) => setRow(i, { stationId: e.target.value ? Number(e.target.value) : null })}
              aria-label={`第 ${i + 1} 个同时出单档口`}
              data-testid={`dish-print-station-${i}-station`}
            >
              <option value="">选档口</option>
              {stations
                .filter((s) => s.active || s.id === r.stationId)
                .map((s) => (
                  <option key={s.id} value={s.id} disabled={s.id === mainStationId}>
                    {s.name}
                    {s.id === mainStationId ? '（主档口）' : s.active ? '' : '（已停用，下单时不出）'}
                  </option>
                ))}
            </Select>
            <Input
              fullWidth={false}
              className="min-h-11 w-[160px]"
              value={r.task}
              maxLength={MAX_PRINT_STATION_TASK}
              placeholder="这边做什么（选填）"
              aria-label={`第 ${i + 1} 个同时出单档口做什么`}
              onChange={(e) => setRow(i, { task: e.target.value })}
              data-testid={`dish-print-station-${i}-task`}
            />
            <button
              type="button"
              className="tap relative flex size-9 items-center justify-center rounded-full text-ink-3 hover:bg-paper-2 hover:text-clay"
              aria-label={`去掉第 ${i + 1} 个同时出单档口`}
              onClick={() => onChange(rows.filter((_r, j) => j !== i))}
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {rows.length < MAX_PRINT_STATIONS && (
        <Button variant="ghost" className="mt-1.5 min-h-11" icon={<Plus className="size-4" />} onClick={() => onChange([...rows, { stationId: null, task: '' }])} data-testid="dish-print-station-add">
          加一个同时出单档口
        </Button>
      )}
    </div>
  );
}
