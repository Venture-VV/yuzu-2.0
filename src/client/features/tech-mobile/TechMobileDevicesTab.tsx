// WCP 应用工作台 → 技师手机端：一人一机设备绑定与员工小程序换机审批页签（docs/TECH_MOBILE.md）。

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { TECH_MOBILE_REBIND_STATUS_LABELS, type TechMobileDeviceAdminRow, type TechMobileDevicesAdminView, type TechMobileRebindRow } from '@shared/tech-mobile';
import { api, errorMessage } from '../../lib/api';
import { formatDateTime } from '../../lib/utils';
import { DataTable, type DataColumn } from '../../components/DataTable';
import { ReasonDialog } from '../../components/ReasonDialog';
import { useToast } from '../../components/Toast';
import { Badge, Button, Card, Notice, SectionTitle } from '../../components/ui';

const REBIND_TONE = { pending: 'ember', approved: 'pine', rejected: 'clay', withdrawn: 'ink' } as const;

export function TechMobileDevicesTab({ canApprove }: { canApprove: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({
    queryKey: ['tech-mobile', 'devices'],
    queryFn: () => api.get<TechMobileDevicesAdminView>('/api/admin/tech-mobile/devices'),
  });
  const [busyId, setBusyId] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<TechMobileRebindRow | null>(null);
  const [unbinding, setUnbinding] = useState<TechMobileDeviceAdminRow | null>(null);

  const reload = () => {
    void qc.invalidateQueries({ queryKey: ['tech-mobile'] });
  };

  async function approve(row: TechMobileRebindRow) {
    setBusyId(row.id);
    try {
      await api.post(`/api/admin/tech-mobile/rebind-requests/${row.id}/decide`, { decision: 'approve', note: '同意换机' });
      toast({ tone: 'success', title: `已批准「${row.staffName}」的换机申请，原设备已解绑` });
      reload();
    } catch (e) {
      toast({ tone: 'error', title: '审批失败', body: errorMessage(e) });
    } finally {
      setBusyId(null);
    }
  }

  async function reject(reason: string) {
    if (!rejecting) return;
    setBusyId(rejecting.id);
    try {
      await api.post(`/api/admin/tech-mobile/rebind-requests/${rejecting.id}/decide`, { decision: 'reject', note: reason });
      toast({ tone: 'success', title: `已驳回「${rejecting.staffName}」的换机申请` });
      setRejecting(null);
      reload();
    } catch (e) {
      toast({ tone: 'error', title: '驳回失败', body: errorMessage(e) });
    } finally {
      setBusyId(null);
    }
  }

  async function forceUnbind(reason: string) {
    if (!unbinding) return;
    setBusyId(unbinding.id);
    try {
      await api.post(`/api/admin/tech-mobile/devices/${unbinding.id}/unbind`, { reason });
      toast({ tone: 'success', title: `已强制解绑「${unbinding.displayName}」的设备` });
      setUnbinding(null);
      reload();
    } catch (e) {
      toast({ tone: 'error', title: '解绑失败', body: errorMessage(e) });
    } finally {
      setBusyId(null);
    }
  }

  const rebindCols: DataColumn<TechMobileRebindRow>[] = [
    {
      key: 'staff',
      header: '员工 / 技师',
      cell: (r) => (
        <div>
          <p className="font-semibold text-ink">
            {r.staffName}
            {r.techNo && <span className="ml-1.5 text-[12px] font-normal text-pine">{r.techNo} 号</span>}
          </p>
          <p className="text-[12px] text-ink-3">
            {r.department ?? '未分部门'} · {r.positionTitle ?? r.username}
          </p>
        </div>
      ),
    },
    {
      key: 'devices',
      header: '原设备 → 新设备',
      cell: (r) => (
        <div className="text-[13px]">
          <p className="text-ink-2">原：{r.oldDeviceModel || '未记录型号'}</p>
          <p className="text-ink">
            新：{r.newDeviceModel || '批准后由新机绑定'}
            {r.newDeviceKeyMask && <span className="num ml-1 text-[12px] text-ink-3">({r.newDeviceKeyMask})</span>}
          </p>
        </div>
      ),
    },
    { key: 'reason', header: '换机原因', cell: (r) => <span className="text-[13px] text-ink">{r.reason}</span> },
    {
      key: 'status',
      header: '状态',
      cell: (r) => (
        <div>
          <Badge tone={REBIND_TONE[r.status]}>{TECH_MOBILE_REBIND_STATUS_LABELS[r.status]}</Badge>
          {r.decisionNote && <p className="mt-1 text-[12px] text-ink-3">{r.decisionNote}</p>}
        </div>
      ),
    },
    { key: 'at', header: '申请时间', cell: (r) => <span className="num text-[12px] text-ink-3">{formatDateTime(r.createdAt)}</span> },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      cell: (r) =>
        r.status === 'pending' && canApprove ? (
          <div className="flex justify-end gap-1.5">
            <Button size="sm" variant="primary" loading={busyId === r.id} onClick={() => void approve(r)} data-testid={`tm-rebind-approve-${r.id}`}>
              批准换机
            </Button>
            <Button size="sm" variant="ghost" disabled={busyId === r.id} onClick={() => setRejecting(r)} data-testid={`tm-rebind-reject-${r.id}`}>
              驳回
            </Button>
          </div>
        ) : (
          <span className="text-[12px] text-ink-3">{r.decidedByName ? `${r.decidedByName}` : '—'}</span>
        ),
    },
  ];

  const deviceCols: DataColumn<TechMobileDeviceAdminRow>[] = [
    {
      key: 'staff',
      header: '员工 / 技师',
      cell: (r) => (
        <div>
          <p className="font-semibold text-ink">
            {r.displayName}
            {r.techNo && <span className="ml-1.5 text-[12px] font-normal text-pine">{r.techNo} 号</span>}
          </p>
          <p className="text-[12px] text-ink-3">
            {r.department ?? '未分部门'} · {r.positionTitle ?? r.username}
          </p>
        </div>
      ),
    },
    {
      key: 'device',
      header: '绑定手机',
      cell: (r) => (
        <div>
          <p className="font-medium text-ink">{r.deviceModel || '未上报型号'}</p>
          <p className="num text-[12px] text-ink-3">
            {r.deviceOs || '未知系统'} · {r.deviceKeyMask}
          </p>
        </div>
      ),
    },
    { key: 'boundAt', header: '绑定时间', cell: (r) => <span className="num text-[12px] text-ink-3">{formatDateTime(r.boundAt)}</span> },
    { key: 'lastSeenAt', header: '最近活跃', cell: (r) => <span className="num text-[12px] text-ink-3">{formatDateTime(r.lastSeenAt)}</span> },
    {
      key: 'actions',
      header: '操作',
      align: 'right',
      cell: (r) =>
        canApprove ? (
          <Button size="sm" variant="ghost" loading={busyId === r.id} onClick={() => setUnbinding(r)} data-testid={`tm-device-unbind-${r.id}`}>
            强制解绑
          </Button>
        ) : (
          <span className="text-[12px] text-ink-3">只读</span>
        ),
    },
  ];

  return (
    <div className="space-y-5" data-testid="tm-devices-tab">
      <Notice tone={q.data?.strictDeviceBind === false ? 'warning' : 'info'}>
        {q.data?.strictDeviceBind === false
          ? '当前「强制一人一机」开关已关闭：换机无需审批。建议在「设置」页签开启一人一机绑定。'
          : '已启用「一人一机」绑定：每个 WCP 员工账号同时只能绑定 1 台手机，更换手机须由本人在汤崎 OA 小程序提交换机审批，批准后原手机自动解绑并退出会话。'}
      </Notice>

      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <SectionTitle>小程序换机审批</SectionTitle>
            <p className="mt-0.5 text-[12.5px] text-ink-3">员工在汤崎 OA 小程序提交的换机申请</p>
          </div>
          <Button size="sm" variant="ghost" icon={<RefreshCw className="size-4" />} onClick={reload}>
            刷新
          </Button>
        </div>
        <DataTable
          columns={rebindCols}
          rows={q.data?.rebindRequests}
          rowKey={(r) => r.id}
          loading={q.isLoading}
          failed={q.isError}
          onRetry={() => void q.refetch()}
          empty="暂无换机审批申请"
          testId="tm-rebind-table"
        />
      </Card>

      <Card className="space-y-3 p-4">
        <div>
          <SectionTitle>已绑定设备（一人一机）</SectionTitle>
          <p className="mt-0.5 text-[12.5px] text-ink-3">每个 WCP 员工账号当前生效的唯一绑定手机</p>
        </div>
        <DataTable
          columns={deviceCols}
          rows={q.data?.devices}
          rowKey={(r) => r.id}
          loading={q.isLoading}
          failed={q.isError}
          onRetry={() => void q.refetch()}
          empty="暂无已绑定设备"
          testId="tm-devices-table"
        />
      </Card>

      <ReasonDialog
        open={!!rejecting}
        title={rejecting ? `驳回「${rejecting.staffName}」的换机申请` : '驳回换机申请'}
        description="驳回原因会通过站内通知发送给员工本人。"
        label="驳回原因"
        confirmLabel="确认驳回"
        danger
        busy={busyId !== null}
        testId="tm-rebind-reject-dialog"
        onClose={() => setRejecting(null)}
        onConfirm={(reason) => void reject(reason)}
      />

      <ReasonDialog
        open={!!unbinding}
        title={unbinding ? `强制解绑「${unbinding.displayName}」的设备` : '强制解绑设备'}
        description="解绑后该员工在旧手机上的小程序会话会立即退出，需要重新绑定新手机才能使用技师手机端。"
        label="解绑原因"
        confirmLabel="确认解绑"
        danger
        busy={busyId !== null}
        testId="tm-device-unbind-dialog"
        onClose={() => setUnbinding(null)}
        onConfirm={(reason) => void forceUnbind(reason)}
      />
    </div>
  );
}
