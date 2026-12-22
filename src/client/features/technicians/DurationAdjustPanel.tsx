// 技师漏起钟钟单后台补录时长（店主 2026-12-22 拍板方案 B，迁移 1074–1075）：
//   · 收银结账自动收尾未上钟钟单时仍记 0 分钟以防漏打卡乱算提成；
//   · 事后由有「技师提成绩效」（technician.performance）权限的管理人员在此查出原始 0 分钟的已结束钟单，
//     填写核实原因并审批补录服务分钟数；只追加留痕，全口径提成与反结账冲回统一按最新补录时长实时重算。

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock } from 'lucide-react';
import {
  DURATION_ADJUST_MAX_MINUTES,
  DURATION_ADJUST_MIN_MINUTES,
  DURATION_ADJUST_REASON_MAX,
  DURATION_ADJUST_REASON_MIN,
  type DurationAdjustRecord,
  type ZeroMinuteSessionRow,
  type ZeroMinuteSessionsView,
} from '@shared/technician-duration-adjust';
import { CALL_TYPE_LABELS } from '@shared/technicians';
import { api, errorMessage } from '../../lib/api';
import { formatDateTime, uuid } from '../../lib/utils';
import { DataTable, type DataColumn } from '../../components/DataTable';
import { LoadFailed } from '../../components/LoadFailed';
import { Dialog } from '../../components/Overlay';
import { useToast } from '../../components/Toast';
import { Badge, Button, Card, Field, Input, Notice, Skeleton, Textarea } from '../../components/ui';

export function DurationAdjustPanel({ from, to, enabled, onAdjusted }: { from: string; to: string; enabled: boolean; onAdjusted: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['technician-admin', 'duration-adjustments', from, to],
    queryFn: () => api.get<ZeroMinuteSessionsView>(`/api/technician-admin/duration-adjustments?from=${from}&to=${to}`),
    enabled,
  });
  const [target, setTarget] = useState<ZeroMinuteSessionRow | null>(null);

  if (!enabled) return null;
  const rows = q.data?.rows ?? [];
  const pendingCount = rows.filter((r) => !r.latestAdjustment).length;

  const columns: DataColumn<ZeroMinuteSessionRow>[] = [
    {
      key: 'session',
      header: '钟单 / 账单',
      cell: (r) => (
        <div>
          <span className="num font-bold text-ink">{r.sessionNo}</span>
          <span className="ml-1.5 text-[12px] text-ink-3">{r.businessDate}</span>
          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[12px] text-ink-3">
            <span>手牌 {r.tagCode}</span>
            {r.settled ? <Badge tone="pine">已结账 {r.checkoutNo}</Badge> : <Badge tone="yuzu">待结账</Badge>}
          </div>
        </div>
      ),
    },
    {
      key: 'tech',
      header: '技师',
      cell: (r) => (
        <span className="whitespace-nowrap">
          <span className="num font-bold">{r.techNo}</span> <span className="font-semibold">{r.techName}</span>
        </span>
      ),
    },
    {
      key: 'item',
      header: '项目与计划时长',
      cell: (r) => (
        <div>
          <span className="font-semibold text-ink">{r.itemName}</span>
          <div className="text-[12px] text-ink-3">
            {CALL_TYPE_LABELS[r.callType]} · {r.clocks} 钟 · 计划 {r.plannedMinutes} 分钟 · 结束 {formatDateTime(r.endedAt)}
          </div>
        </div>
      ),
    },
    {
      key: 'status',
      header: '补录状态',
      cell: (r) =>
        r.latestAdjustment ? (
          <div>
            <Badge tone="pine">已补录 {r.latestAdjustment.adjustedMinutes} 分钟</Badge>
            {r.adjustmentCount > 1 && <span className="ml-1 text-[12px] text-ink-3">（共 {r.adjustmentCount} 次，以最新为准）</span>}
            <div className="mt-0.5 text-[12px] text-ink-2">
              {r.latestAdjustment.reason}
              <span className="ml-1.5 text-ink-3">
                · {r.latestAdjustment.adjustedByName ?? '管理员'} {formatDateTime(r.latestAdjustment.createdAt)}
              </span>
            </div>
          </div>
        ) : (
          <div>
            <Badge tone="ember">未补录（0 分钟）</Badge>
            <div className="mt-0.5 text-[12px] text-ink-3">按分钟计提时当前提成为 ¥0.00</div>
          </div>
        ),
    },
    {
      key: 'action',
      header: '操作',
      align: 'right',
      cell: (r) => (
        <Button size="sm" variant={r.latestAdjustment ? 'secondary' : 'primary'} onClick={() => setTarget(r)} data-testid={`duration-adjust-btn-${r.sessionId}`}>
          {r.latestAdjustment ? '重新补录' : '补录时长'}
        </Button>
      ),
    },
  ];

  return (
    <Card className="p-5" data-testid="duration-adjust-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Clock className="size-4 text-pine" aria-hidden />
          <h3 className="text-[15px] font-bold text-ink">漏起钟补录时长</h3>
          {rows.length > 0 && <Badge tone={pendingCount > 0 ? 'ember' : 'pine'}>{pendingCount > 0 ? `待补录 ${pendingCount} 单 / 共 ${rows.length} 单` : `共 ${rows.length} 单已补录`}</Badge>}
        </div>
        <span className="text-[12.5px] text-ink-3">收银直接结账自动收尾的 0 分钟钟单可在此审批补录时长，全口径提成与反结账冲回实时生效</span>
      </div>

      {q.isPending ? (
        <Skeleton className="mt-3 h-24" />
      ) : q.isError && !q.data ? (
        <div className="mt-3">
          <LoadFailed title="漏起钟钟单没取回来" onRetry={() => void q.refetch()} retrying={q.isFetching} />
        </div>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-[13px] text-ink-3" data-testid="duration-adjust-empty">
          当前时段没有原始 0 分钟的已结束钟单。
        </p>
      ) : (
        <DataTable
          className="mt-3"
          tableClassName="min-w-[820px]"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.sessionId}
          rowTestId={(r) => `duration-adjust-row-${r.sessionId}`}
          testId="duration-adjust-table"
        />
      )}

      {target && (
        <AdjustDialog
          row={target}
          onClose={() => setTarget(null)}
          onDone={() => {
            setTarget(null);
            void qc.invalidateQueries({ queryKey: ['technician-admin', 'duration-adjustments'] });
            onAdjusted();
          }}
        />
      )}
    </Card>
  );
}

function AdjustDialog({ row, onClose, onDone }: { row: ZeroMinuteSessionRow; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [clientKey] = useState(() => uuid());
  const [minutesText, setMinutesText] = useState(() => String(row.latestAdjustment?.adjustedMinutes ?? Math.max(DURATION_ADJUST_MIN_MINUTES, row.plannedMinutes)));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const mins = Number(minutesText);
  const minsOk = Number.isInteger(mins) && mins >= DURATION_ADJUST_MIN_MINUTES && mins <= DURATION_ADJUST_MAX_MINUTES;
  const trimmed = reason.trim();
  const reasonOk = trimmed.length >= DURATION_ADJUST_REASON_MIN && trimmed.length <= DURATION_ADJUST_REASON_MAX;

  const submit = async () => {
    if (!minsOk || !reasonOk) return;
    setBusy(true);
    try {
      const saved = await api.post<DurationAdjustRecord>('/api/technician-admin/duration-adjustments', {
        clientKey,
        sessionId: row.sessionId,
        adjustedMinutes: mins,
        reason: trimmed,
      });
      toast({
        tone: 'success',
        title: `已补录 ${saved.adjustedMinutes} 分钟`,
        body: `${row.sessionNo}（${row.techNo} 号 ${row.techName}）提成与绩效已按补录时长实时重算`,
      });
      onDone();
    } catch (e) {
      toast({ tone: 'error', title: '补录没有办成', body: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`补录时长 · ${row.sessionNo}`}
      description={`${row.techNo} 号 ${row.techName} · ${row.itemName}（计划 ${row.plannedMinutes} 分钟，原始实际 0 分钟）`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button variant="primary" loading={busy} disabled={!minsOk || !reasonOk} onClick={() => void submit()} data-testid="duration-adjust-submit">
            确认补录
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Notice tone="info" title="只追加审批留痕，不改写原始钟单起止时间">
          提交后全口径提成（提成绩效、技师业绩、带工号导出、OA 工资表拉取）与反结账冲回都会按最新一条补录分钟实时计算；弱网重提将按同一操作编号幂等防重。
        </Notice>
        <Field label="补录服务时长（分钟）" hint={`填写 ${DURATION_ADJUST_MIN_MINUTES} 至 ${DURATION_ADJUST_MAX_MINUTES} 之间的整数分钟；本项目计划时长为 ${row.plannedMinutes} 分钟`}>
          <Input
            type="number"
            inputMode="numeric"
            min={DURATION_ADJUST_MIN_MINUTES}
            max={DURATION_ADJUST_MAX_MINUTES}
            step={1}
            value={minutesText}
            onChange={(e) => setMinutesText(e.target.value)}
            data-testid="duration-adjust-minutes"
          />
        </Field>
        <Field label="补录原因（必填）" hint={`${DURATION_ADJUST_REASON_MIN}–${DURATION_ADJUST_REASON_MAX} 个字，写入审计与补录流水`}>
          <Textarea
            value={reason}
            maxLength={DURATION_ADJUST_REASON_MAX}
            placeholder="例如：客人已完整体验 60 分钟，技师忘刷手牌起钟，已与当班经理核实"
            onChange={(e) => setReason(e.target.value)}
            data-testid="duration-adjust-reason"
          />
        </Field>
      </div>
    </Dialog>
  );
}
