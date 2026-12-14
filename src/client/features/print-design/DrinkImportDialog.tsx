// 饮品扫码页资料批量导入（店主 2026-12-14，docs/PRINT_DESIGN.md 第 2 节）：「标签与票据 → 饮品扫码页」的「批量导入」。
// 下载模板（这家店在售的水吧饮品一款一行，预填现在的资料）→ 选 Excel 或 CSV → 预览（逐行核对，什么都不写）→ 导入。
// 导入即发布（店主 2026-12-14「批量导入确认之后即就是发布版式了，不用再一个个发版」）：还没公开的按填的顾客端域名发布，已公开的只换资料、链接不变。
// 写入照单款饮品的发布走 PublicationGate：提交前把编号与原请求记在本机、读回核对，记不下不发；没收到结果的在页面上方查回、原样重提或作废。

import { useId, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, Download, FileSearch, FileUp } from 'lucide-react';
import { DRINK_IMPORT_TEMPLATE_FILE, MAX_DRINK_IMPORT_ROWS, MAX_DRINK_INGREDIENTS, type DrinkImportPreview, type DrinkImportRecord } from '@shared/drink-card';
import { api, errorMessage, isRejected } from '../../lib/api';
import { loadTableFile, type LoadedTable } from '../../lib/import-file';
import { useResetOnOpen } from '../../lib/useResetOnOpen';
import { Dialog } from '../../components/Overlay';
import { Badge, Button, ConfirmCheck, Field, Input, Notice } from '../../components/ui';
import { StatusChip } from '../dining/DishChips';
import { usePublication } from './PublicationGate';
import { useSession } from '../../lib/session';
import { defaultDrinkOrigin } from './drinkOrigin';

const ACTION_LABEL = { publish: '新发布', update: '更新', unchanged: '不变' } as const;
const ACTION_TONE = { publish: 'pine', update: 'yuzu', unchanged: 'neutral' } as const;

export const DRINK_IMPORT_URL = '/api/admin/dining/drinks/import';

/** 顾客端域名：HTTPS、只到域名（服务端照同一条核对） */
const originOk = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && u.origin === v && !u.username && !u.password;
  } catch {
    return false;
  }
};

/** 导入按钮为什么点不了：写在按钮上方（店主 2026-12-11：按钮灰着、原因要看得到） */
function blockedReason(p: DrinkImportPreview | null, s: { skip: boolean; checked: boolean; origin: string }): string | null {
  if (!p) return '先选文件、预览';
  if (p.issues.length > 0 && !s.skip) return `有 ${p.issues.length} 处要先改好；或勾上面的「跳过有问题的行」只导没问题的`;
  if (p.publishCount + p.updateCount === 0) return '表里的饮品都已公开、资料和现在一样，没有要改的';
  if (p.publishCount > 0 && !originOk(s.origin)) return '填上本店顾客可访问的 HTTPS 域名（不带路径），新发布的饮品按它生成扫码链接';
  if (!s.checked) return '导入即发布：先勾上面的「我已核对」';
  return null;
}

export function DrinkImportDialog({ open, storeId, onClose, onDone }: { open: boolean; storeId: number; onClose: () => void; onDone: (r: DrinkImportRecord) => void }) {
  const send = usePublication();
  const { instance } = useSession();
  const defaultOrigin = defaultDrinkOrigin(instance, window.location.origin);
  const [file, setFile] = useState<LoadedTable | null>(null);
  const [preview, setPreview] = useState<DrinkImportPreview | null>(null);
  const [skip, setSkip] = useState(false);
  const [checked, setChecked] = useState(false);
  const [origin, setOrigin] = useState('');
  const originId = useId();
  const [busy, setBusy] = useState<'read' | 'preview' | 'apply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 每换一次文件就加一：晚回来的读取、预览对不上现在选的文件，丢掉
  const selection = useRef(0);
  const reset = () => {
    selection.current += 1;
    setFile(null);
    setPreview(null);
    setSkip(false);
    setChecked(false);
    setOrigin('');
    setBusy(null);
    setError(null);
  };
  useResetOnOpen(open, reset);
  const body = (f: LoadedTable) => ({ fileName: f.fileName, csv: f.csv, xlsxBase64: f.xlsxBase64 });

  const runPreview = async (f: LoadedTable, ticket: number) => {
    setBusy('preview');
    setError(null);
    try {
      const result = await api.post<DrinkImportPreview>(DRINK_IMPORT_URL + '/preview', body(f), { timeoutMs: 60_000 });
      if (selection.current !== ticket) return;
      setPreview(result);
      setSkip(false);
      setChecked(false);
      // 只用本次手填地址或本服域名，避免把另一款饮品的自定义地址套到整批。
      setOrigin((v) => v || defaultOrigin || result.origin);
    } catch (e) {
      if (selection.current === ticket) setError(errorMessage(e));
    } finally {
      if (selection.current === ticket) setBusy(null);
    }
  };

  // 选好文件直接预览（只读）
  const choose = async (picked: File | undefined) => {
    reset();
    if (!picked) return;
    const ticket = selection.current;
    setBusy('read');
    try {
      const loaded = await loadTableFile(picked);
      if (selection.current !== ticket) return;
      setFile(loaded);
      await runPreview(loaded, ticket);
    } catch (e) {
      if (selection.current === ticket) {
        setError(errorMessage(e));
        setBusy(null);
      }
    }
  };

  const domain = origin.trim().replace(/\/$/, '');
  const blocked = blockedReason(preview, { skip, checked, origin: domain });
  const total = preview ? preview.publishCount + preview.updateCount : 0;
  const apply = async () => {
    if (!file || !preview || blocked) return;
    setBusy('apply');
    setError(null);
    try {
      const record = await api.get<DrinkImportRecord>(DRINK_IMPORT_URL);
      const next = await send<DrinkImportRecord>(DRINK_IMPORT_URL, `饮品资料批量导入并发布 · ${file.fileName} · ${total} 款`, {
        storeId,
        version: record.version,
        ...body(file),
        skipInvalid: skip,
        digest: preview.digest,
        origin: preview.publishCount > 0 ? domain : '',
      });
      onDone(next);
    } catch (e) {
      setError(errorMessage(e));
      // 明确被拒（预览以后有人改过、有问题的行）：要重新预览再导；没收到结果的由页面上方的「结果待确认」接手
      if (isRejected(e)) setPreview(null);
      setBusy(null);
    }
  };

  const order = { publish: 0, update: 1, unchanged: 2 } as const;
  const listed = [...(preview?.rows ?? [])].sort((a, b) => order[a.action] - order[b.action] || a.row - b.row);
  return (
    <Dialog
      open={open}
      onClose={busy === 'apply' ? () => {} : onClose}
      title="批量导入饮品扫码页资料"
      description="先下载模板填好，再选文件预览、导入。导入即发布，不用再一款一款发布。"
      width="max-w-3xl"
      footer={
        <>
          <Button variant="ghost" className="min-h-11" onClick={onClose} disabled={busy === 'apply'}>
            关闭
          </Button>
          <Button
            className="min-h-11"
            disabled={!file || busy === 'apply' || busy === 'read'}
            loading={busy === 'preview'}
            icon={<FileSearch className="size-4" />}
            onClick={() => file && void runPreview(file, selection.current)}
            data-testid="drink-import-preview"
          >
            重新预览
          </Button>
          <Button
            variant="primary"
            className="min-h-11"
            disabled={!!blocked || busy !== null}
            title={blocked ?? undefined}
            loading={busy === 'apply'}
            icon={<CircleCheck className="size-4" />}
            onClick={() => void apply()}
            data-testid="drink-import-apply"
          >
            {total > 0 ? `导入并发布（${total} 款）` : '导入并发布'}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="drink-import">
        <ul className="list-disc space-y-0.5 pl-5 text-[12.5px] leading-relaxed text-ink-3">
          <li>模板已按「价目与套餐」导进来的在售水吧饮品一款一行列好，预填了现在的资料；按 SKU 编码对上是哪一款，没写编码按菜单名称。新饮品先在「全品类价目表」的「水吧」一节导入。</li>
          <li>
            原料与说明一行写一种「原料：说明」，最多 {MAX_DRINK_INGREDIENTS} 种；营养数据只填核实过的数字，填了要写「对应规格及数据依据」；检测报告写 HTTPS 链接。一次最多 {MAX_DRINK_IMPORT_ROWS} 款。
          </li>
          <li>格子空着是清空这一项，不想改的列整列删掉。</li>
          <li>导入即发布：确认导入后表里的饮品直接公开给扫码顾客。还没公开的按下面的顾客端域名生成扫码链接；已公开的换成新资料，链接不变，已印出的码照常能扫。</li>
        </ul>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-h-11 min-w-0 flex-1 basis-64 cursor-pointer items-center gap-3 rounded-md border border-dashed border-line-strong px-4 py-2 text-[13.5px] hover:border-ink-3">
            <FileUp className="size-5 shrink-0 text-ink-3" aria-hidden />
            <span className="min-w-0 truncate font-semibold">
              {busy === 'read' ? '读取中…' : busy === 'preview' ? '预览中…' : file ? `${file.fileName}（${file.encoding}）` : '选择 Excel（.xlsx）或 CSV 文件'}
            </span>
            <input
              type="file"
              accept=".csv,.xlsx,text/csv"
              className="sr-only"
              aria-label="选择导入文件"
              disabled={busy === 'apply'}
              onChange={(e) => {
                void choose(e.target.files?.[0]);
                // 同一个文件改完再选一次也要读
                e.target.value = '';
              }}
              data-testid="drink-import-file"
            />
          </label>
          <a
            href={DRINK_IMPORT_URL + '/template'}
            download={DRINK_IMPORT_TEMPLATE_FILE}
            className="tap relative flex min-h-11 items-center gap-1.5 rounded-md border border-line-strong bg-card px-3 text-[13px] font-bold text-ink-2 hover:border-ink-3 hover:text-ink"
            data-testid="drink-import-template"
          >
            <Download className="size-4" aria-hidden />
            下载模板
          </a>
        </div>

        {error && <Notice tone="error" title={error} data-testid="drink-import-error" />}

        {preview && (
          <section className="space-y-3" data-testid="drink-import-result">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13.5px]">
              <span className="font-bold">共 {preview.rowCount} 行</span>
              {preview.publishCount > 0 && (
                <span>
                  新发布 <b className="num">{preview.publishCount}</b> 款
                </span>
              )}
              {preview.updateCount > 0 && (
                <span>
                  更新已公开的 <b className="num">{preview.updateCount}</b> 款
                </span>
              )}
              {preview.unchangedCount > 0 && <span className="text-ink-3">已公开、资料一样 {preview.unchangedCount} 款</span>}
              {preview.issues.length > 0 ? (
                <StatusChip tone="clay" icon={<CircleAlert />} testId="drink-import-state">
                  {preview.issues.length} 处要先改好
                </StatusChip>
              ) : total === 0 ? (
                <StatusChip tone="neutral" testId="drink-import-state">
                  没有要改的
                </StatusChip>
              ) : (
                <StatusChip tone="pine" icon={<CircleCheck />} testId="drink-import-state">
                  可以导入
                </StatusChip>
              )}
            </div>
            {preview.issues.length > 0 && (
              <ul className="max-h-48 divide-y divide-line/70 overflow-y-auto overscroll-contain rounded-lg border border-clay/40 bg-clay-soft/30 text-[13px]" data-testid="drink-import-issues">
                {preview.issues.map((i, k) => (
                  <li key={k} className="px-4 py-2 [overflow-wrap:anywhere]">
                    <span className="num font-bold">第 {i.row} 行</span>
                    <span className="ml-2 font-semibold">{i.label}</span>
                    <span className="ml-2">{i.message}</span>
                  </li>
                ))}
              </ul>
            )}
            {listed.length > 0 && (
              <ul className="max-h-72 divide-y divide-line/70 overflow-y-auto overscroll-contain rounded-lg border border-line bg-card text-[13px]" data-testid="drink-import-rows">
                {listed.map((r) => (
                  <li key={r.row} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
                    <span className="num w-14 text-ink-3">第 {r.row} 行</span>
                    <Badge tone={ACTION_TONE[r.action]}>{ACTION_LABEL[r.action]}</Badge>
                    <span className="min-w-0 text-[14px] font-bold [overflow-wrap:anywhere]">{r.menuName}</span>
                    {r.skuCode && <span className="num text-[12px] text-ink-3">{r.skuCode}</span>}
                    {r.changes.length > 0 && <span className="basis-full pl-[68px] text-[12px] text-ink-3">改：{r.changes.join('、')}</span>}
                  </li>
                ))}
              </ul>
            )}
            {preview.untouched.length > 0 && (
              <p className="text-[12.5px] text-ink-3 [overflow-wrap:anywhere]" data-testid="drink-import-untouched">
                表里没写到的 {preview.untouched.length} 款不改：{preview.untouched.slice(0, 30).join('、')}
                {preview.untouched.length > 30 ? '……' : ''}
              </p>
            )}
            {preview.issues.length > 0 && total > 0 && (
              <div className="max-w-xl" data-testid="drink-import-skip">
                <ConfirmCheck checked={skip} onChange={setSkip} tone="clay">
                  跳过有问题的 {new Set(preview.issues.map((i) => i.row)).size} 行，只导入没问题的 {total} 款
                </ConfirmCheck>
              </div>
            )}
            {preview.publishCount > 0 && (
              <div className="max-w-xl" data-testid="drink-import-origin">
                <Field label="顾客扫码域名（HTTPS）" htmlFor={originId} hint={`新发布的 ${preview.publishCount} 款按它生成扫码链接；已公开的链接不变。`}>
                  <Input
                    id={originId}
                    placeholder="https://…"
                    inputMode="url"
                    value={origin}
                    invalid={!!origin && !originOk(domain)}
                    onChange={(e) => {
                      setOrigin(e.target.value);
                      setChecked(false);
                    }}
                  />
                </Field>
              </div>
            )}
            {total > 0 && (
              <div className="max-w-xl" data-testid="drink-import-confirm">
                <ConfirmCheck checked={checked} onChange={setChecked}>
                  我已核对：导入后这 {total} 款饮品的资料直接公开给扫码顾客
                  {preview.publishCount > 0 ? `（新发布 ${preview.publishCount} 款` : '（'}
                  {preview.updateCount > 0 ? `${preview.publishCount > 0 ? '、' : ''}更新已公开的 ${preview.updateCount} 款` : ''}）
                </ConfirmCheck>
              </div>
            )}
          </section>
        )}
        {blocked && preview && (
          <p className="text-[12.5px] text-clay" data-testid="drink-import-why-not">
            {blocked}
          </p>
        )}
      </div>
    </Dialog>
  );
}
