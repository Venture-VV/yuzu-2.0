// 空间台账「导入」认出是《桌台列表》《娱乐设备》时的预览与导入（店主 2026-12-13，TZ10、TZ11、TZ13，docs/SPACES.md 第 14 节）：
//   · 《桌台列表》→ 餐饮的桌台（与「餐饮 → 桌台」的批量导入同一条路：有一行有问题整份不写；已有、一样的不重复建）；
//   · 《娱乐设备》→ 休闲娱乐的台位：一行一台，区域照认出来的或导入的人选的，可以跳过有问题的行；带操作编号，结果不明时在页面上方查回。

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import type { DeviceImportResult, DevicePreview } from '@shared/space-import';
import type { TableImportPreview, TableImportResult } from '@shared/tables-import';
import { api, ApiError, errorMessage, UncertainError } from '../../lib/api';
import { ErpPendingStoreError, sendErpOp, useErpPending } from '../../lib/erpPending';
import type { LoadedTable } from '../../lib/import-file';
import { useSession } from '../../lib/session';
import { uuid } from '../../lib/utils';
import { useToast } from '../../components/Toast';
import { Badge, Button, Card, ConfirmCheck, Notice, SectionTitle } from '../../components/ui';
import { useInvalidateSpaces } from '../spaces/queries';
import { SpaceImportZones, missingZones, zoneChoicesOf, type ZonePicks } from './SpaceImportZones';

function IssueList({ issues, testId }: { issues: { row: number; message: string }[]; testId: string }) {
  if (issues.length === 0) return null;
  return (
    <ul className="scroll-thin max-h-56 divide-y divide-line/70 overflow-y-auto rounded-lg border border-clay/40 bg-clay-soft/30 text-[13px]" data-testid={testId}>
      {issues.map((i) => (
        <li key={`${i.row}${i.message}`} className="px-4 py-2">
          <span className="num font-bold">第 {i.row} 行</span>
          <span className="ml-2">{i.message}</span>
        </li>
      ))}
    </ul>
  );
}

function Notices({ notices, testId }: { notices: string[]; testId: string }) {
  if (notices.length === 0) return null;
  return (
    <Notice tone="warning" title="导入前请看一眼" data-testid={testId}>
      <ul className="space-y-1">
        {notices.map((n) => (
          <li key={n}>· {n}</li>
        ))}
      </ul>
    </Notice>
  );
}

const fileBody = (file: LoadedTable) => ({ fileName: file.fileName, csv: file.csv, xlsxBase64: file.xlsxBase64 });

/** 《桌台列表》→ 餐饮桌台 */
export function TableListPreview({ file, preview, onDone }: { file: LoadedTable; preview: TableImportPreview; onDone: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const whyNot = preview.issues.length > 0 ? '有问题的行要先改好（桌台整份一起写）' : preview.createCount === 0 ? '表里的桌都已经有了' : '';
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<TableImportResult>('/api/admin/dining/tables/import', fileBody(file), { timeoutMs: 60_000 });
      void qc.invalidateQueries({ queryKey: ['dining'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'dining'] });
      toast({
        tone: 'success',
        title: `已导入 ${r.created} 张桌台`,
        body: [r.unchanged ? `${r.unchanged} 张已有、没变` : '', r.newZones.length ? `新加分区：${r.newZones.join('、')}` : ''].filter(Boolean).join('；') || undefined,
      });
      onDone();
    } catch (e) {
      // 没收到结果：桌台已有、一样的不会重复建，重新预览一次就知道写没写上
      setError(e instanceof UncertainError ? '没收到结果：请重新预览，已经建好的桌会显示「已有，不变」，没建的照常导入' : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3" data-testid="space-import-tables">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <span className="font-bold">《桌台列表》 · 共 {preview.rowCount} 行</span>
        <span>
          新建 <b className="num">{preview.createCount}</b> · 已有不变 <b className="num">{preview.unchangedCount}</b>
        </span>
        {preview.newZones.length > 0 && <span className="text-ink-3">新加餐饮分区：{preview.newZones.join('、')}</span>}
        {preview.issues.length === 0 ? <Badge tone="pine">校验通过</Badge> : <Badge tone="clay">{preview.issues.length} 处问题</Badge>}
      </div>
      <p className="text-[12.5px] text-ink-3">建在「餐饮 → 桌台」；消费分区是餐饮的分区（没有的导入时加上）。桌台名称、英文名、桌台描述桌台上没有地方放，不存。</p>
      <Notices notices={preview.notices} testId="space-import-tables-notices" />
      <IssueList issues={preview.issues} testId="space-import-tables-issues" />
      <Card className="space-y-2 p-4">
        <Button variant="primary" disabled={!!whyNot} loading={busy} icon={<CircleCheck className="size-4" />} onClick={() => void apply()} data-testid="space-import-tables-apply">
          导入 {preview.createCount} 张桌台
        </Button>
        {whyNot && <p className="text-[12.5px] text-clay">{whyNot}</p>}
        {error && <Notice tone="error" title={error} />}
      </Card>
    </section>
  );
}

const STATE_LABEL = { new: '新建', updated: '更新', same: '不变' } as const;
const STATE_TONE = { new: 'pine', updated: 'yuzu', same: 'neutral' } as const;

/** 《娱乐设备》→ 休闲娱乐台位 */
export function DeviceListPreview({ file, preview, onDone }: { file: LoadedTable; preview: DevicePreview; onDone: () => void }) {
  const session = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const invalidateSpaces = useInvalidateSpaces();
  const pending = useErpPending(['space_import']);
  const [picks, setPicks] = useState<ZonePicks>({});
  const [skipInvalid, setSkipInvalid] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const written = () => true;
  const missing = missingZones(preview.zones, picks, written);
  const hasIssues = preview.issues.length > 0;
  const s = preview.summary;
  const whyNot =
    s.total === 0
      ? '没有能导入的行'
      : hasIssues && !skipInvalid
        ? '有问题的行：改好文件再预览，或者勾上面「跳过有问题的行」先导其余的'
        : missing.length > 0
          ? `还有 ${missing.length} 组没选区域：选一个、新建一个，或选「先不分」`
          : pending.length > 0
            ? '上一次导入结果待确认：先在页面上方处理'
            : '';
  const apply = async () => {
    const clientKey = uuid();
    setBusy(true);
    setError(null);
    try {
      const r = await sendErpOp<DeviceImportResult>({
        key: clientKey,
        type: 'space_import',
        url: '/api/admin/spaces/devices/imports',
        body: { ...fileBody(file), skipInvalid: hasIssues && skipInvalid, zones: zoneChoicesOf(preview.zones, picks, written), clientKey, storeId: session.store.id },
        summary: `娱乐设备 · ${file.fileName} · ${s.total} 台`,
        staffName: session.staff.displayName,
      });
      await Promise.all([
        invalidateSpaces(),
        qc.invalidateQueries({ queryKey: ['admin', 'usage-rules'] }),
        qc.invalidateQueries({ queryKey: ['room-center'] }),
        qc.invalidateQueries({ queryKey: ['usages'] }),
      ]);
      const blocked = r.pricing?.blocked ?? [];
      toast({
        tone: blocked.length ? 'info' : 'success',
        title: r.replayed ? '这次导入之前已经写过了' : `台位新建 ${r.created.length} / 更新 ${r.updated.length}`,
        body:
          [
            r.newTypes.length ? `设成台位：${r.newTypes.join('、')}` : '',
            r.pricing?.types.length ? `计费跟着价目表：${r.pricing.types.join('、')}` : '',
            ...blocked.map((b) => `${b.name}：${b.reason}`),
          ]
            .filter(Boolean)
            .join('；') || undefined,
      });
      onDone();
    } catch (e) {
      if (e instanceof UncertainError) {
        toast({ tone: 'info', title: '导入结果待确认', body: '已记在本机：请在页面上方查回、按原内容重新提交或作废，不要改了文件再导入。' });
        onDone();
      } else if (e instanceof ErpPendingStoreError) setError(e.message);
      else setError(e instanceof ApiError ? e.message : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const badRows = new Set(preview.issues.map((i) => i.row));
  return (
    <section className="space-y-3" data-testid="space-import-devices">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <span className="font-bold">《娱乐设备》 · {s.total} 台</span>
        <span>
          新建 <b className="num">{s.created}</b> · 更新 <b className="num">{s.updated}</b> · 不变 <b className="num">{s.unchanged}</b>
        </span>
        {hasIssues ? <Badge tone="clay">{badRows.size} 行有问题</Badge> : <Badge tone="pine">校验通过</Badge>}
      </div>
      <div className="flex flex-wrap gap-2 text-[12.5px]" data-testid="space-import-device-types">
        {preview.types.map((t) => (
          <span key={t.name} className="flex items-center gap-1.5 rounded-md border border-line bg-card px-2.5 py-1">
            <span className="font-semibold">{t.name}</span>
            <span className="num text-ink-3">{t.count} 台</span>
            {t.isTable ? <Badge>已是台位</Badge> : <Badge tone="yuzu">导入时设成台位</Badge>}
            {t.priced ? <Badge tone="pine">计费跟价目表</Badge> : <Badge tone="clay">价目表没有这一行</Badge>}
          </span>
        ))}
      </div>
      <Notices notices={preview.notices} testId="space-import-devices-notices" />
      <IssueList issues={preview.issues} testId="space-import-devices-issues" />
      <Card className="space-y-3 p-5">
        <SectionTitle>导入</SectionTitle>
        {hasIssues && s.total > 0 && (
          <div className="max-w-xl" data-testid="space-import-devices-skip">
            <ConfirmCheck checked={skipInvalid} onChange={setSkipInvalid} tone="clay">
              跳过有问题的 {badRows.size} 行，先导其余的 {s.total} 台
            </ConfirmCheck>
          </div>
        )}
        <SpaceImportZones groups={preview.zones} picks={picks} onChange={setPicks} written={written} disabled={busy} unit="台" />
        <Button variant="primary" disabled={!!whyNot} loading={busy} icon={<CircleCheck className="size-4" />} onClick={() => void apply()} data-testid="space-import-devices-apply">
          导入 {s.created + s.updated} 台（新建 {s.created}、更新 {s.updated}）
        </Button>
        {whyNot && (
          <p className="text-[12.5px] text-clay" data-testid="space-import-devices-why-not">
            {whyNot}
          </p>
        )}
        {error && <Notice tone="error" title={error} />}
      </Card>
      <ul className="flex flex-wrap gap-1.5 rounded-lg border border-line bg-card p-3" data-testid="space-import-device-rows">
        {preview.rows.map((r) => (
          <li key={r.code} title={`${r.name} · ${r.type} · ${r.floor}${r.changes.length ? ` · 改：${r.changes.join('、')}` : ''}`}>
            <Badge tone={STATE_TONE[r.state]}>
              <span className="num">{r.code}</span>
              {r.state !== 'same' && <span className="text-[12px]">{STATE_LABEL[r.state]}</span>}
            </Badge>
          </li>
        ))}
      </ul>
    </section>
  );
}
