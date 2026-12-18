// 价格表右上角的「导入」（店主 2026-12-16，docs/ROOM_PRICE_TABLE.md 第 6 节，JG10、JG13、JG14、JG24、JG27；5d-3）：
// 选店里这张表 → 预览四块（新建、改了哪些格子、停用哪些、要先改表的）→ 中文房号的建议编号确认了才用（JG14）→ 确认导入（以表为准）。
// 有一处要先改表、或有人在用的房要停用 / 换行，整份不写。导入带操作编号：没收到结果的记在本机，在「导入导出」页签上方查回、原样重提或作废。
import { useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { RoomPriceImportPreview, RoomPriceTableView, RoomSkuPlan } from '@shared/room-groups';
import { api, ApiError, errorMessage, UncertainError } from '../../lib/api';
import { ErpPendingStoreError, sendErpOp, useErpPending } from '../../lib/erpPending';
import { loadTableFile, type LoadedTable } from '../../lib/import-file';
import { useSession } from '../../lib/session';
import { uuid } from '../../lib/utils';
import { Dialog } from '../../components/Overlay';
import { useToast } from '../../components/Toast';
import { Button, ConfirmCheck, Field, Input, Notice, Select } from '../../components/ui';
import { useSpaceLedger } from '../spaces/queries';

const SKU_HOW: Record<RoomSkuPlan['how'], string> = { keep: '沿用', link: '沿用', new: '新发', none: '不进商品库' };

function Block({ title, tone = 'ink', children, testId }: { title: string; tone?: 'ink' | 'clay' | 'yuzu'; children: ReactNode; testId: string }) {
  return (
    <section className="space-y-1" data-testid={testId}>
      <h3 className={tone === 'clay' ? 'text-[14px] font-bold text-clay' : 'text-[14px] font-bold text-ink'}>{title}</h3>
      <div className="space-y-0.5 text-[13px] text-ink-2">{children}</div>
    </section>
  );
}

export function RoomPriceImportDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (t: RoomPriceTableView) => void }) {
  const session = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const pending = useErpPending(['space_import']);
  const ledger = useSpaceLedger();
  const [file, setFile] = useState<LoadedTable | null>(null);
  const [preview, setPreview] = useState<RoomPriceImportPreview | null>(null);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [floorId, setFloorId] = useState<number | null>(null);
  const [checked, setChecked] = useState(false);
  /** 上一次预览带的编号与楼层：改了就要重新预览（摘要跟着变） */
  const [previewedWith, setPreviewedWith] = useState('');
  const [busy, setBusy] = useState<'read' | 'preview' | 'apply' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ticket = useRef(0);

  const run = async (next: { codes: Record<string, string>; floorId: number | null }, f = file) => {
    if (!f) return;
    setBusy('preview');
    setError(null);
    setChecked(false);
    try {
      const p = await api.post<RoomPriceImportPreview>('/api/admin/room-price-table/import/preview', { fileName: f.fileName, csv: f.csv, xlsxBase64: f.xlsxBase64, ...next }, { timeoutMs: 60_000 });
      setPreview(p);
      setPreviewedWith(JSON.stringify(next));
      // 中文房号：没填过的先放建议编号（要导入的人勾「编号照这样用」才提交，JG14）
      setCodes((c) => ({ ...Object.fromEntries(p.namedRooms.map((n) => [n.name, n.suggested ?? ''])), ...c }));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  const choose = async (f: File | undefined) => {
    setPreview(null);
    setCodes({});
    setFloorId(null);
    setError(null);
    if (!f) return;
    const t = ++ticket.current;
    setBusy('read');
    try {
      const loaded = await loadTableFile(f);
      if (ticket.current !== t) return;
      setFile(loaded);
      setBusy(null);
      await run({ codes: {}, floorId: null }, loaded);
    } catch (e) {
      if (ticket.current === t) setError(errorMessage(e));
      setBusy(null);
    }
  };
  // 中文房号的编号与楼层改了：要重新预览（摘要跟着变）
  const sentCodes = preview ? Object.fromEntries(preview.namedRooms.map((n) => [n.name, codes[n.name] ?? ''])) : {};
  const named = preview?.namedRooms ?? [];
  const needsRepreview = !!preview && JSON.stringify({ codes: sentCodes, floorId }) !== previewedWith;

  const apply = async () => {
    if (!file || !preview) return;
    if (pending.length) return setError('上一次导入结果待确认：先在「导入导出」页签上方查回、原样重提或作废');
    const clientKey = uuid();
    setBusy('apply');
    setError(null);
    try {
      const r = await sendErpOp<{ replayed: boolean; table: RoomPriceTableView }>({
        key: clientKey,
        type: 'space_import',
        url: '/api/admin/room-price-table/import',
        body: { fileName: file.fileName, csv: file.csv, xlsxBase64: file.xlsxBase64, codes: sentCodes, floorId, digest: preview.digest, clientKey, storeId: session.store.id },
        summary: `房间价格表 · 以表为准 · ${file.fileName}`,
        staffName: session.staff.displayName,
      });
      onSaved(r.table);
      await qc.invalidateQueries({ queryKey: ['room-center'] });
      toast({ tone: 'success', title: r.replayed ? '这份之前已经导入过了' : `已按《${file.fileName}》导入` });
      onClose();
    } catch (e) {
      if (e instanceof UncertainError) {
        toast({ tone: 'info', title: '导入结果待确认', body: '已记在本机：请在「导入导出」页签上方查回、按原内容重新提交或作废，不要改了文件再导入。' });
        onClose();
      } else if (e instanceof ErpPendingStoreError) setError(e.message);
      else setError(e instanceof ApiError ? e.message : errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const p = preview;
  const errors = p?.issues.filter((i) => i.level === 'error') ?? [];
  const warns = p?.issues.filter((i) => i.level === 'warn') ?? [];
  const floors = (ledger.data?.floors ?? []).filter((f) => f.active);
  const canApply = !!p && p.ok && !needsRepreview && checked && pending.length === 0 && busy === null;
  const changedRows = new Set(p?.changedCells.map((c) => `${c.group}/${c.name}`) ?? []).size;
  return (
    <Dialog
      open
      onClose={busy === 'apply' ? () => {} : onClose}
      width="max-w-3xl"
      title="导入价格表"
      description="用店里这张表的格式，以表为准：表里有、系统没有的新建；都有的照表改；系统有、表里没有的停用并标删除。有一处要先改表，整份不写。"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy === 'apply'}>
            取消
          </Button>
          {needsRepreview ? (
            <Button variant="primary" size="lg" loading={busy === 'preview'} onClick={() => void run({ codes: sentCodes, floorId })} data-testid="rpt-import-repreview">
              重新预览
            </Button>
          ) : (
            <Button variant="primary" size="lg" loading={busy === 'apply'} disabled={!canApply} onClick={() => void apply()} data-testid="rpt-import-apply">
              确认导入
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4" data-testid="rpt-import-dialog">
        {pending.length > 0 && <Notice tone="warning" title="上一次导入结果待确认：先在「导入导出」页签上方处理，再导新的一份" />}
        {error && <Notice tone="error">{error}</Notice>}
        <Field label="店里的价格表" htmlFor="rpt-import-file" hint="Excel（.xlsx）或 CSV；价格表右上角「导出」的那一份改好再导回来最稳">
          <input
            id="rpt-import-file"
            type="file"
            accept=".csv,.xlsx,text/csv"
            onChange={(e) => void choose(e.target.files?.[0])}
            disabled={busy !== null}
            className="block w-full text-[13px] text-ink-2"
            data-testid="rpt-import-file"
          />
        </Field>
        {busy === 'preview' && <p className="text-[13px] text-ink-3">正在预览……</p>}
        {p && (
          <div className="space-y-4" aria-live="polite">
            <p className="text-[13px] text-ink-2" data-testid="rpt-import-summary">
              新建 {p.newGroups.length} 个房间类型 / {p.newRows.length} 行 / {p.newRooms.length} 间；改 {changedRows} 行；停用 {p.disabledRows.length} 行 / {p.disabledRooms.length} 间
              {p.restoredRooms.length ? `；恢复 ${p.restoredRooms.length} 间` : ''}
            </p>
            {(errors.length > 0 || p.blocked.length > 0) && (
              <Block title={`要先改表（${errors.length + p.blocked.length} 处）：整份不写`} tone="clay" testId="rpt-import-blocked">
                {errors.map((i, k) => (
                  <p key={`e${k}`}>
                    第 {i.row} 行：{i.message}
                  </p>
                ))}
                {p.blocked.map((b, k) => (
                  <p key={`b${k}`}>{b.row ? `第 ${b.row} 行：${b.reason}` : b.reason}</p>
                ))}
              </Block>
            )}
            {warns.length > 0 && (
              <Block title={`请核对（${warns.length} 处，照导）`} testId="rpt-import-warns">
                {warns.map((i, k) => (
                  <p key={k} className="rounded bg-yuzu-soft px-1.5 text-ink">
                    第 {i.row} 行：{i.message}
                  </p>
                ))}
              </Block>
            )}
            {named.length > 0 && (
              <Block title="中文房号要给编号（中文留作显示名）" testId="rpt-import-named">
                <div className="grid gap-2 sm:grid-cols-2">
                  {named.map((n) => (
                    <Field key={n.name} label={`第 ${n.row} 行「${n.name}」`} htmlFor={`rpt-named-${n.name}`}>
                      <Input
                        id={`rpt-named-${n.name}`}
                        value={codes[n.name] ?? ''}
                        maxLength={8}
                        placeholder={n.suggested ?? '字母开头，如 TQ01'}
                        onChange={(e) => setCodes((c) => ({ ...c, [n.name]: e.target.value.toUpperCase() }))}
                        data-testid={`rpt-named-${n.name}`}
                      />
                    </Field>
                  ))}
                </div>
              </Block>
            )}
            {p.needFloor && (
              <Field label="新建的房放在哪一层" htmlFor="rpt-import-floor" hint="这些行还没有别的房可以照着放">
                <Select id="rpt-import-floor" value={floorId ?? ''} onChange={(e) => setFloorId(e.target.value ? Number(e.target.value) : null)} data-testid="rpt-import-floor">
                  <option value="">请选</option>
                  {floors.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {(p.newGroups.length > 0 || p.newRows.length > 0 || p.newRooms.length > 0 || p.restoredRooms.length > 0) && (
              <Block title="新建" testId="rpt-import-new">
                {p.newGroups.length > 0 && <p>房间类型：{p.newGroups.join('、')}</p>}
                {p.newRows.length > 0 && <p>房型：{p.newRows.map((r) => `${r.group} / ${r.name}`).join('、')}</p>}
                {p.newRooms.length > 0 && <p>房间：{p.newRooms.map((r) => (r.displayName ? `${r.displayName}（${r.code}）` : r.code)).join('、')}</p>}
                {p.restoredRooms.length > 0 && <p>恢复原来那一间：{p.restoredRooms.join('、')}</p>}
              </Block>
            )}
            {(p.changedCells.length > 0 || p.movedRooms.length > 0 || p.renamedRooms.length > 0 || p.filledCapacity.length > 0) && (
              <Block title="改了哪些格子" testId="rpt-import-changed">
                {p.changedCells.map((c, k) => (
                  <p key={k}>
                    第 {c.row} 行 {c.group} / {c.name} · {c.field}：<span className="text-ink-3 line-through">{c.before || '（空）'}</span> → {c.after || '（空）'}
                  </p>
                ))}
                {p.movedRooms.map((m) => (
                  <p key={m.code}>
                    {m.code}：{m.from.group || '还没归组'} / {m.from.name} → {m.group} / {m.name}
                  </p>
                ))}
                {p.renamedRooms.map((m) => (
                  <p key={m.code}>
                    {m.code} 显示名：{m.before || '（空）'} → {m.after}
                  </p>
                ))}
                {p.filledCapacity.length > 0 && (
                  <p data-testid="rpt-import-filled-capacity">补人数（原来空着，已设了的不改）：{p.filledCapacity.map((c) => `${c.code} ${c.capacity} 人间`).join('、')}</p>
                )}
              </Block>
            )}
            {p.roomSettings !== null && (
              <Block title={`单间设置改了哪些（第二张表，${new Set(p.roomSettings.filter((c) => !c.fresh).map((c) => c.code)).size} 间）`} testId="rpt-import-settings">
                {!p.roomSettings.some((c) => !c.fresh) && <p className="text-ink-3">已有的房，单间设置跟系统里一样，不改。</p>}
                {p.roomSettings
                  .filter((c) => !c.fresh)
                  .map((c, k) => (
                    <p key={k}>
                      {c.code} · {c.field}：<span className="text-ink-3 line-through">{c.before || '（空）'}</span> → {c.after || '（空）'}
                    </p>
                  ))}
              </Block>
            )}
            {p.roomSettings?.some((c) => c.fresh) && (
              <Block title="新建的房：按第二张表设置" testId="rpt-import-settings-new">
                {p.roomSettings
                  .filter((c) => c.fresh)
                  .map((c, k) => (
                    <p key={k}>
                      {c.code} · {c.field}：<span className="text-ink-3 line-through">{c.before || '（空）'}</span> → {c.after || '（空）'}
                    </p>
                  ))}
              </Block>
            )}
            {(p.disabledGroups.length > 0 || p.disabledRows.length > 0 || p.disabledRooms.length > 0) && (
              <Block title="停用并标删除（表里没有）" tone="clay" testId="rpt-import-disabled">
                {p.disabledGroups.length > 0 && <p>房间类型：{p.disabledGroups.join('、')}</p>}
                {p.disabledRows.length > 0 && <p>房型：{p.disabledRows.map((r) => `${r.group || '还没归组'} / ${r.name}`).join('、')}</p>}
                {p.disabledRooms.length > 0 && <p>房间：{p.disabledRooms.map((r) => r.code).join('、')}</p>}
              </Block>
            )}
            {p.skus.length > 0 && (
              <Block title="商品库编码" testId="rpt-import-skus">
                {p.skus.map((s) => (
                  <p key={`${s.group}/${s.name}`}>
                    {s.group} / {s.name}：{SKU_HOW[s.how]}
                    {s.code ? ` ${s.code}` : ''}
                    {s.from ? `（原价目表「${s.from}」）` : ''}
                  </p>
                ))}
              </Block>
            )}
            {p.skipped.length > 0 && (
              <Block title="跳过的行" testId="rpt-import-skipped">
                {p.skipped.map((s) => (
                  <p key={s.row}>
                    第 {s.row} 行 {s.group} / {s.name}：{s.reason}
                  </p>
                ))}
              </Block>
            )}
            {p.ok && !needsRepreview && (
              <ConfirmCheck checked={checked} onChange={setChecked}>
                上面都核对过了{named.length ? '，中文房号的编号照这样用' : ''}；以这张表为准导入
              </ConfirmCheck>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
