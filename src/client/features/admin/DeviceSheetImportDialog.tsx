// 设备按表格导入（店主 2026-12-16，规则见 @shared/device-sheet）：后台「设备 → 导入」的「按表格导入」。
// 选门店的《电子设备统计表》→ 预览（逐行看：登记几台、编号是什么、已登记的、跳过的与原因；每个部门登记到哪个区域可以改）→ 导入。
// 带操作编号、走「结果待确认」（业务类型同「登记设备」）：提交前记在本机，没收到结果的在设备页上方查回、按原内容重提或作废。

import { useRef, useState } from 'react';
import { CircleAlert, CircleCheck, FileSearch, FileUp } from 'lucide-react';
import { DEVICE_AREAS, DEVICE_KIND_LABELS } from '@shared/devices';
import { MAX_DEVICE_SHEET_CREATE, type DeviceSheetFile, type DeviceSheetPreview, type DeviceSheetResult } from '@shared/device-sheet';
import { api, errorMessage, UncertainError } from '../../lib/api';
import { ErpPendingStoreError, sendErpOp, useErpPending } from '../../lib/erpPending';
import { loadTableFile, type LoadedTable } from '../../lib/import-file';
import { useSession } from '../../lib/session';
import { useResetOnOpen } from '../../lib/useResetOnOpen';
import { uuid } from '../../lib/utils';
import { Dialog } from '../../components/Overlay';
import { useToast } from '../../components/Toast';
import { Badge, Button, Notice, Select } from '../../components/ui';

export function DeviceSheetImportDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const session = useSession();
  /** 上一次登记、导入结果待确认：先在设备页上方处理，再导新的 */
  const pending = useErpPending(['device_create']);
  const [file, setFile] = useState<LoadedTable | null>(null);
  /** 预览与算它时用的区域：导入时原样带回（摘要按它算） */
  const [preview, setPreview] = useState<{ result: DeviceSheetPreview; areas: Record<string, string> } | null>(null);
  const [busy, setBusy] = useState<'read' | 'preview' | 'apply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  // 每换一次文件就加一：晚回来的读取、预览对不上现在选的文件，丢掉
  const selection = useRef(0);
  const reset = () => {
    selection.current += 1;
    setFile(null);
    setPreview(null);
    setBusy(null);
    setError(null);
    setUncertain(false);
  };
  useResetOnOpen(open, reset);
  const body = (f: LoadedTable, areas: Record<string, string>): DeviceSheetFile => ({ fileName: f.fileName, csv: f.csv, xlsxBase64: f.xlsxBase64, areas });

  const choose = async (f: File | undefined) => {
    reset();
    if (!f) return;
    const ticket = selection.current;
    setBusy('read');
    try {
      const loaded = await loadTableFile(f);
      if (selection.current === ticket) setFile(loaded);
    } catch (e) {
      if (selection.current === ticket) setError(errorMessage(e));
    } finally {
      if (selection.current === ticket) setBusy(null);
    }
  };

  const runPreview = async (areas: Record<string, string>) => {
    if (!file) return;
    const ticket = selection.current;
    setBusy('preview');
    setError(null);
    setUncertain(false);
    try {
      const result = await api.post<DeviceSheetPreview>('/api/devices/sheet-import/preview', body(file, areas), { timeoutMs: 60_000 });
      if (selection.current === ticket) setPreview({ result, areas });
    } catch (e) {
      if (selection.current === ticket) setError(errorMessage(e));
    } finally {
      if (selection.current === ticket) setBusy(null);
    }
  };
  /** 改了一个部门的区域：编号跟着变，重新预览 */
  const pickArea = (department: string, area: string) => {
    if (!preview) return;
    void runPreview({ ...preview.areas, [department]: area });
  };

  const p = preview?.result;
  const blocked = !p
    ? '先选文件、预览'
    : p.issues.length > 0
      ? '有问题要先改好（见上面）'
      : p.createCount === 0
        ? '表里系统要连的设备都已经登记了'
        : pending.length > 0
          ? '上一次登记或导入结果待确认：先在页面上方查回、按原内容重新提交或作废'
          : busy === 'preview'
            ? '正在重新预览'
            : null;

  const apply = async () => {
    if (!file || !preview || blocked) return;
    setBusy('apply');
    setError(null);
    setUncertain(false);
    // 带操作编号：提交前记在本机、读回核对，记不下就不发；没收到结果的在设备页上方查回、原样重提或作废
    const clientKey = uuid();
    try {
      const r = await sendErpOp<DeviceSheetResult>({
        key: clientKey,
        type: 'device_create',
        url: '/api/devices/sheet-import',
        body: { ...body(file, preview.areas), planHash: preview.result.planHash, clientKey, storeId: session.store.id },
        summary: `按表格登记设备 · ${file.fileName} · ${preview.result.createCount} 台`,
        staffName: session.staff.displayName,
        timeoutMs: 60_000,
      });
      toast({
        tone: 'success',
        title: r.replayed ? '这次导入之前已经登记过了' : `已按表格登记 ${r.created.length} 台设备`,
        body: r.created.length ? `编号 ${r.created[0]} 起；IP、端口与所属终端到「设备登记表」里逐台填` : undefined,
      });
      onDone();
      onClose();
    } catch (e) {
      if (e instanceof UncertainError) setUncertain(true);
      else if (e instanceof ErpPendingStoreError) setError(e.message);
      else setError(errorMessage(e));
      // 拒绝（预览以后设备登记变了）或没收到结果：都要重新预览再导
      setPreview(null);
      onDone();
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={busy === 'apply' ? () => {} : onClose}
      title="按表格导入设备"
      description="选门店的《电子设备统计表》，先预览、再导入。只登记系统要连的设备，已经登记的不重复登记。"
      width="max-w-3xl"
      footer={
        <>
          <Button variant="ghost" className="min-h-11" onClick={onClose} disabled={busy === 'apply'}>
            关闭
          </Button>
          <Button
            className="min-h-11"
            disabled={!file || busy === 'apply'}
            loading={busy === 'preview'}
            icon={<FileSearch className="size-4" />}
            onClick={() => void runPreview(preview?.areas ?? {})}
            data-testid="device-sheet-preview"
          >
            预览
          </Button>
          <Button
            variant="primary"
            className="min-h-11"
            disabled={!!blocked}
            title={blocked ?? undefined}
            loading={busy === 'apply'}
            icon={<CircleCheck className="size-4" />}
            onClick={() => void apply()}
            data-testid="device-sheet-apply"
          >
            {p && !blocked ? `登记 ${p.createCount} 台` : '导入'}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="device-sheet-import">
        <ul className="list-disc space-y-0.5 pl-5 text-[12.5px] leading-relaxed text-ink-3">
          <li>表头要有「设备名称」与「台数」（或「型号」），品牌、型号、使用部门、备注有就读；一个部门一张工作表时按工作表名分部门，只有一张表时按「使用部门」列。</li>
          <li>只登记小票机、标签机、读卡器、扫码盒、商米终端与打印服务器；电视、电脑、投影、手机这些系统不连，跳过（在 ERP「资产与易耗」登记）。备注写着「未到货」「未定」的也跳过，到货后再导。</li>
          <li>每台都有编号：类型 + 区域 + 序号（如 PRN-SY-03 是收银的 3 号小票机），接着已有的往下编；表里的序号、用途、存放位置写进备注。一次最多登记 {MAX_DEVICE_SHEET_CREATE} 台。</li>
          <li>同一区域、同一型号已经登记了几台，就算表里这几台已登记，只补差的：同一份表再导一次不会重复。导入以后 IP、端口、所属终端到「设备登记表」逐台填。</li>
        </ul>
        <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-md border border-dashed border-line-strong px-4 py-2 text-[13.5px] hover:border-ink-3">
          <FileUp className="size-5 shrink-0 text-ink-3" aria-hidden />
          <span className="min-w-0 truncate font-semibold">{file ? `${file.fileName}（${file.encoding}）` : busy === 'read' ? '读取中…' : '选择 Excel（.xlsx）或 CSV 文件'}</span>
          <input
            type="file"
            accept=".csv,.xlsx,text/csv"
            className="sr-only"
            aria-label="选择设备统计表"
            disabled={busy === 'preview' || busy === 'apply'}
            onChange={(e) => {
              void choose(e.target.files?.[0]);
              // 同一个文件改完再选一次也要读
              e.target.value = '';
            }}
            data-testid="device-sheet-file"
          />
        </label>

        {uncertain && (
          <Notice tone="warning" title="导入结果待确认：已记在本机" data-testid="device-sheet-uncertain">
            关掉窗口，在设备页上方点「查回」看写没写上；没写上的「按原内容重新提交」（同一个编号只写一次），或确认作废以后再重新导入。不要改了文件再导。
          </Notice>
        )}
        {error && <Notice tone="error" title={error} data-testid="device-sheet-error" />}

        {p && (
          <section className="space-y-3" data-testid="device-sheet-result">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px]">
              <span>
                登记 <b className="num">{p.createCount}</b> 台
              </span>
              {p.registeredCount > 0 && <span className="text-ink-3">已登记 {p.registeredCount} 台、不重复</span>}
              {p.skippedUnits > 0 && <span className="text-ink-3">跳过 {p.skippedUnits} 台</span>}
              {p.sheets.some((s) => !s.read) && (
                <span className="text-ink-3">
                  没读的表：
                  {p.sheets
                    .filter((s) => !s.read)
                    .map((s) => s.name)
                    .join('、')}
                  （没找到表头）
                </span>
              )}
              {p.issues.length > 0 ? (
                <Badge tone="clay" icon={<CircleAlert className="size-3.5" />} data-testid="device-sheet-state">
                  {p.issues.length} 处要先改好
                </Badge>
              ) : p.createCount === 0 ? (
                <Badge tone="neutral" data-testid="device-sheet-state">
                  都已经登记了
                </Badge>
              ) : (
                <Badge tone="pine" icon={<CircleCheck className="size-3.5" />} data-testid="device-sheet-state">
                  可以导入
                </Badge>
              )}
            </div>

            {p.departments.length > 0 && (
              <div className="rounded-lg border border-line px-4 py-3" data-testid="device-sheet-areas">
                <p className="text-[13px] font-bold">各部门登记到哪个区域</p>
                <p className="mb-2 text-[12px] text-ink-3">区域决定编号里的区域码、设备页按区域分组；按部门名猜的，可以改。</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {p.departments.map((d) => (
                    <label key={d.name} className="flex items-center gap-2 text-[13px]">
                      <span className="min-w-0 flex-1 truncate">
                        <b>{d.name}</b>
                        <span className="text-ink-3"> · {d.units} 台</span>
                      </span>
                      <Select
                        fullWidth={false}
                        className="w-32"
                        value={d.area ?? ''}
                        disabled={busy !== null}
                        onChange={(e) => pickArea(d.name, e.target.value)}
                        aria-label={`${d.name}登记到的区域`}
                        data-testid={`device-sheet-area-${d.name}`}
                      >
                        {d.area === null && <option value="">请选择</option>}
                        {DEVICE_AREAS.map((a) => (
                          <option key={a.code} value={a.name}>
                            {a.name}（{a.code}）
                          </option>
                        ))}
                      </Select>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {p.issues.length > 0 && (
              <ul className="divide-y divide-line/70 rounded-lg border border-clay/40 bg-clay-soft/30 text-[13px]" data-testid="device-sheet-issues">
                {p.issues.map((i, k) => (
                  <li key={k} className="px-4 py-2">
                    {i.row > 0 && (
                      <span className="num font-bold">
                        {i.sheet ? `${i.sheet} ` : ''}第 {i.row} 行
                      </span>
                    )}
                    <span className={i.row > 0 ? 'ml-2' : ''}>{i.message}</span>
                  </li>
                ))}
              </ul>
            )}

            {p.rows.length > 0 && (
              <ul className="max-h-80 divide-y divide-line/70 overflow-y-auto overscroll-contain rounded-lg border border-line bg-card text-[13px]" data-testid="device-sheet-rows">
                {p.rows.map((r) => (
                  <li key={`${r.sheet}-${r.row}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2" data-testid="device-sheet-row">
                    <span className="num w-24 shrink-0 text-ink-3">
                      {r.sheet ? `${r.sheet} ` : ''}第 {r.row} 行
                    </span>
                    {r.action === 'skip' ? <Badge tone="neutral">跳过</Badge> : r.create.length > 0 ? <Badge tone="pine">登记 {r.create.length} 台</Badge> : <Badge tone="lake">已登记</Badge>}
                    <span className="min-w-0 flex-1">
                      <b>{r.name}</b>
                      <span className="text-ink-2">
                        {r.kind ? ` · ${DEVICE_KIND_LABELS[r.kind]}` : ''}
                        {[r.brand, r.model].filter(Boolean).length ? ` · ${[r.brand, r.model].filter(Boolean).join(' ')}` : ''} · {r.quantity} 台
                      </span>
                    </span>
                    {r.action === 'skip' ? (
                      <span className="basis-full pl-[108px] text-[12px] text-ink-3">{r.skipReason}</span>
                    ) : (
                      <span className="num basis-full pl-[108px] text-[12px] text-ink-3 [overflow-wrap:anywhere]">
                        {r.create.length > 0 && `编号 ${r.create.map((c) => c.code).join('、')}`}
                        {r.registered > 0 && `${r.create.length > 0 ? '；' : ''}${r.area}已登记 ${r.registered} 台、不重复`}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {blocked && (
          <p className="text-[12.5px] text-clay" data-testid="device-sheet-why-not">
            {blocked}
          </p>
        )}
      </div>
    </Dialog>
  );
}
