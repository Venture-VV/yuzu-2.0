// 空间台账「导入」认出是《桌台列表》《娱乐设备》时的预览与导入（店主 2026-12-13，TZ10、TZ11、TZ13，docs/SPACES.md 第 14 节）：
//   · 《桌台列表》→ 餐饮的桌台（与「餐饮 → 桌台」的批量导入同一条路：有一行有问题整份不写；已有、一样的不重复建）；
//     店主 2026-12-13（TZ14）：已有、不一样的照表改；写入方式「覆盖桌台」「以新表为准（表里没有的删掉）」，删之前二次确认；
//   · 《娱乐设备》→ 休闲娱乐的台位：一行一台，区域照认出来的或导入的人选的，可以跳过有问题的行；带操作编号，结果不明时在页面上方查回。

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CircleCheck } from 'lucide-react';
import type { DeviceImportResult, DevicePreview } from '@shared/space-import';
import { TABLE_IMPORT_MODE_HINTS, TABLE_IMPORT_MODE_LABELS, TABLE_IMPORT_MODES, type TableImportMode, type TableImportPreview, type TableImportResult } from '@shared/tables-import';
import { ApiError, errorMessage, UncertainError } from '../../lib/api';
import { ErpPendingStoreError, sendErpOp, useErpPending } from '../../lib/erpPending';
import type { LoadedTable } from '../../lib/import-file';
import { useSession } from '../../lib/session';
import { uuid } from '../../lib/utils';
import { useToast } from '../../components/Toast';
import { Dialog } from '../../components/Overlay';
import { Badge, Button, Card, ConfirmCheck, Notice, SectionTitle, Segmented } from '../../components/ui';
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

/** 《桌台列表》→ 餐饮桌台（店主 2026-12-13，TZ14：已有的照表改；「以新表为准」删掉表里没有的） */
export function TableListPreview({ file, preview, onDone }: { file: LoadedTable; preview: TableImportPreview; onDone: () => void }) {
  const session = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const pending = useErpPending(['space_import']);
  const [mode, setMode] = useState<TableImportMode>('overlay');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const removes = mode === 'replace' ? preview.removes : [];
  const blockers = removes.filter((r) => r.busy);
  const writes = preview.createCount + preview.updateCount + removes.length;
  const updates = preview.rows.filter((r) => r.action === 'update');
  const whyNot =
    preview.issues.length > 0
      ? '有问题的行要先改好（桌台整份一起写）'
      : blockers.length > 0
        ? `有客人在用的桌不能删：${blockers.map((r) => r.name).join('、')}，结账或转台以后再导入`
        : writes === 0
          ? '表里的桌都已经有了、一样，没有要写的'
          : pending.length > 0
            ? '上一次导入结果待确认：先在页面上方处理'
            : '';
  const apply = async () => {
    // 带操作编号（2026-12-13）：提交前记在本机、读回核对，记不下就不发；没收到结果的在页面上方查回、原样重提或作废
    const clientKey = uuid();
    setBusy(true);
    setError(null);
    try {
      const r = await sendErpOp<TableImportResult>({
        key: clientKey,
        type: 'space_import',
        url: '/api/admin/dining/tables/import',
        body: {
          ...fileBody(file),
          mode,
          replaceCount: mode === 'replace' ? { tables: preview.current, removes: preview.removes.length } : null,
          clientKey,
          storeId: session.store.id,
        },
        summary: `桌台列表 · ${TABLE_IMPORT_MODE_LABELS[mode]} · ${file.fileName} · 新建 ${preview.createCount}、照表改 ${preview.updateCount}${mode === 'replace' ? `、删 ${preview.removes.length}` : ''}`,
        staffName: session.staff.displayName,
        timeoutMs: 60_000,
      });
      void qc.invalidateQueries({ queryKey: ['dining'] });
      void qc.invalidateQueries({ queryKey: ['admin', 'dining'] });
      toast({
        tone: 'success',
        title: r.replayed ? '这次导入之前已经写过了' : `桌台：新建 ${r.created}、照表改 ${r.updated}${r.mode === 'replace' ? `、删掉 ${r.removed.length}` : ''}`,
        body: [r.unchanged ? `${r.unchanged} 张已有、没变` : '', r.newZones.length ? `新加分区：${r.newZones.join('、')}` : ''].filter(Boolean).join('；') || undefined,
      });
      setConfirmOpen(false);
      onDone();
    } catch (e) {
      setConfirmOpen(false);
      if (e instanceof UncertainError) {
        toast({ tone: 'info', title: '导入结果待确认', body: '已记在本机：请在页面上方查回、按原内容重新提交或作废，不要改了文件再导入。' });
        onDone();
      } else if (e instanceof ErpPendingStoreError) setError(e.message);
      else setError(e instanceof ApiError ? e.message : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="space-y-3" data-testid="space-import-tables">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        <span className="font-bold">《桌台列表》 · 共 {preview.rowCount} 行</span>
        <span>
          新建 <b className="num">{preview.createCount}</b> · 照表改 <b className="num">{preview.updateCount}</b> · 已有不变 <b className="num">{preview.unchangedCount}</b>
        </span>
        <span className="text-ink-3">系统里现在 {preview.current} 张</span>
        {preview.newZones.length > 0 && <span className="text-ink-3">新加餐饮分区：{preview.newZones.join('、')}</span>}
        {preview.issues.length === 0 ? <Badge tone="pine">校验通过</Badge> : <Badge tone="clay">{preview.issues.length} 处问题</Badge>}
      </div>
      <p className="text-[12.5px] text-ink-3">
        建在「餐饮 → 桌台」；消费分区是餐饮的分区（没有的导入时加上）。已有的桌照表改分区、座位、包房房型（低消、服务费不在表里，不改）。桌台名称、英文名、桌台描述桌台上没有地方放，不存。
      </p>
      <Notices notices={preview.notices} testId="space-import-tables-notices" />
      <IssueList issues={preview.issues} testId="space-import-tables-issues" />
      <Card className="space-y-3 p-4">
        <SectionTitle>写入</SectionTitle>
        <Segmented<TableImportMode>
          size="sm"
          value={mode}
          onChange={setMode}
          ariaLabel="桌台的写入方式"
          options={TABLE_IMPORT_MODES.map((m) => ({ value: m, label: TABLE_IMPORT_MODE_LABELS[m], disabled: busy }))}
        />
        <p className="text-[12.5px] text-ink-3">{TABLE_IMPORT_MODE_HINTS[mode]}</p>
        {updates.length > 0 && (
          <details className="rounded-md border border-line bg-paper-2/40 px-3 py-2 text-[12.5px]" data-testid="space-import-tables-updates">
            <summary className="cursor-pointer font-semibold">照表改的 {updates.length} 张</summary>
            <ul className="scroll-thin mt-1 max-h-48 space-y-0.5 overflow-y-auto">
              {updates.map((r) => (
                <li key={r.row}>
                  <span className="num font-semibold">{r.name}</span>
                  <span className="ml-2 text-ink-3">{r.changes.join('；')}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {mode === 'replace' && (
          <div className="space-y-1 text-[13px]" data-testid="space-import-tables-removes">
            <p className={removes.length ? 'text-clay' : 'text-ink-3'}>
              表里没有、会删掉的：<b className="num">{removes.length}</b> 张{removes.length > 0 ? '（「餐饮 → 桌台」不再列，历史单据照旧）' : ''}
            </p>
            {removes.length > 0 && (
              <p className="num text-[12.5px] text-ink-3">
                {removes
                  .slice(0, 60)
                  .map((r) => `${r.name}${r.area ? `（${r.area}）` : ''}${r.active ? '' : '·停用'}`)
                  .join('、')}
                {removes.length > 60 ? `……共 ${removes.length} 张` : ''}
              </p>
            )}
            {blockers.length > 0 && (
              <Notice tone="error" title="有客人在用的桌不能删，结账或转台以后再导入" data-testid="space-import-tables-blockers">
                {blockers.map((r) => `${r.name}（${r.busy}）`).join('、')}
              </Notice>
            )}
          </div>
        )}
        <Button
          variant={mode === 'replace' ? 'danger' : 'primary'}
          disabled={!!whyNot}
          loading={busy && !confirmOpen}
          icon={<CircleCheck className="size-4" />}
          onClick={() => {
            if (mode === 'replace' && removes.length > 0) {
              setConfirmChecked(false);
              setConfirmOpen(true);
            } else void apply();
          }}
          data-testid="space-import-tables-apply"
        >
          {mode === 'replace' && removes.length > 0 ? `以新表为准，删掉表里没有的 ${removes.length} 张…` : `导入（新建 ${preview.createCount}、照表改 ${preview.updateCount}）`}
        </Button>
        {whyNot && <p className="text-[12.5px] text-clay">{whyNot}</p>}
        {error && <Notice tone="error" title={error} />}
      </Card>
      <Dialog
        open={confirmOpen}
        onClose={() => !busy && setConfirmOpen(false)}
        title="以新表为准：删掉表里没有的桌台"
        description="删掉以后「餐饮 → 桌台」不再列；历史单据照旧显示原桌号，以后再导入或新建同一个桌号时恢复"
        footer={
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setConfirmOpen(false)}>
              取消
            </Button>
            <Button variant="danger" disabled={!confirmChecked} loading={busy} onClick={() => void apply()} data-testid="space-import-tables-confirm">
              确认删除并导入
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[13.5px]" data-testid="space-import-tables-dialog">
          <p className="font-semibold">
            现有 {preview.current} 张桌台：新建 {preview.createCount}、照表改 {preview.updateCount}、删掉表里没有的 {removes.length} 张
          </p>
          <p className="num text-ink-2">
            {removes
              .slice(0, 30)
              .map((r) => r.name)
              .join('、')}
            {removes.length > 30 ? `……共 ${removes.length} 张` : ''}
          </p>
          <ConfirmCheck checked={confirmChecked} onChange={setConfirmChecked} tone="clay">
            我已核对：表里没有的桌台会删掉，只留文件里的
          </ConfirmCheck>
        </div>
      </Dialog>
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
