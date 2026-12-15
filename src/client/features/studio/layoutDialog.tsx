// 新增版式（店主 2026-12-15《工作台优化需求》第 4 条「新增版面功能」，docs/EMENU_STUDIO_1215.md 第 5 节）：
//   · 「版式」里「+ 添加版式」：上传版式文件（别的工作台导出的），或照现有的一种复制一份，加进来的是新增的一种版式；
//   · 选中一种版式时：导出成版式文件；新增的那一种还能改名、删掉；
//   · 哪一页用新增的那一种：右边「这一页用的版式」里换（elementPanel.tsx 的 ScopeBar）。
// 版式文件的读写与核对在 @shared/studio/layout-file.ts，加进版面在 emenu-edit.ts（addCustomLayout 等）。

import { useRef, useState } from 'react';
import { Download, Pencil, Trash2 } from 'lucide-react';
import { EMENU_LAYOUT_INFO, EMENU_LAYOUTS, type EmenuLayout } from '@shared/emenu';
import {
  addCustomLayout,
  deleteCustomLayout,
  layoutFileName,
  layoutFileOf,
  pagesUsingVariant,
  parseLayoutFile,
  renameCustomLayout,
  STUDIO_MAX_LAYOUTS,
  uniqueLayoutName,
  type StudioCustomLayout,
  type StudioDoc,
} from '@shared/studio';
import { cn, downloadBlob } from '../../lib/utils';
import { Dialog } from '../../components/Overlay';
import { useToast } from '../../components/Toast';
import { Button, Input, Select } from '../../components/ui';
import type { TplEditor } from './tplEditor';

type Change = (fn: (d: StudioDoc) => StudioDoc, coalesce?: string) => void;

/** 新增版式的编号：u 加 8 位小写字母数字，不撞已有的 */
export function newLayoutId(doc: Pick<StudioDoc, 'layouts'>, rand: () => number = Math.random): string {
  for (;;) {
    const id = `u${Math.floor(rand() * 36 ** 8)
      .toString(36)
      .padStart(8, '0')}`;
    if (!doc.layouts?.[id]) return id;
  }
}

/** 新增的各种版式，按基础版式（11 种的先后）、名字排 */
export function customLayouts(doc: Pick<StudioDoc, 'layouts'>): Array<[string, StudioCustomLayout]> {
  const order = (b: string) => (EMENU_LAYOUTS as readonly string[]).indexOf(b);
  return Object.entries(doc.layouts ?? {}).sort(([, a], [, b]) => order(a.base) - order(b.base) || a.name.localeCompare(b.name, 'zh'));
}

/** 版式的名字：新增的写名字，11 种的写原来的 */
export const variantLabel = (doc: Pick<StudioDoc, 'layouts'>, layout: EmenuLayout, variant: string | null): string => (variant && doc.layouts?.[variant]?.name) || EMENU_LAYOUT_INFO[layout].label;

/** 名字有没有问题：空的、太长、与已有的新增版式重名（except：改名时自己那一种不算） */
export function layoutNameIssue(doc: Pick<StudioDoc, 'layouts'>, name: string, except?: string | null): string | null {
  const n = name.trim();
  if (!n) return '起个名字';
  if (n.length > 16) return '名字最多 16 个字';
  if (Object.entries(doc.layouts ?? {}).some(([id, l]) => id !== except && l.name === n)) return `已经有一种叫「${n}」了`;
  return null;
}

/** 导出一种版式：存成「版式-名字.json」 */
export function exportLayoutFile(doc: StudioDoc, layout: EmenuLayout, variant: string | null): boolean {
  const file = layoutFileOf(doc, layout, variant);
  if (!file) return false;
  downloadBlob(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }), layoutFileName(file.name));
  return true;
}

type Source = { kind: 'file'; layout: StudioCustomLayout; file: string } | { kind: 'copy' };

/** 「+ 添加版式」：上传版式文件，或照现有的一种复制一份 */
export function AddLayoutDialog({
  doc,
  tpl,
  onChange,
  onClose,
}: {
  doc: StudioDoc;
  /** 现在看的那一种（复制一份默认照它）；加好以后选中新的那一种 */
  tpl: Pick<TplEditor, 'layout' | 'variant' | 'setLayout' | 'setPageNo'>;
  onChange: Change;
  onClose: () => void;
}) {
  const layout = tpl.layout === 'header' ? null : tpl.layout;
  const variant = tpl.variant;
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<Source>({ kind: 'copy' });
  const [from, setFrom] = useState<string>(variant ?? layout ?? 'cover');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const full = Object.keys(doc.layouts ?? {}).length >= STUDIO_MAX_LAYOUTS;
  const customs = customLayouts(doc);

  /** 照哪一种复制：11 种的一种（键是版式）或新增的一种（键是编号） */
  const copyOf = (key: string): StudioCustomLayout | null => {
    const custom = doc.layouts?.[key];
    const base = (custom?.base ?? key) as EmenuLayout;
    if (!(EMENU_LAYOUTS as readonly string[]).includes(base)) return null;
    const f = layoutFileOf(doc, base, custom ? key : null);
    return f ? { name: f.name, base, slots: f.slots } : null;
  };
  const picked = source.kind === 'file' ? source.layout : copyOf(from);
  const defaultName = picked ? uniqueLayoutName(doc, source.kind === 'file' ? picked.name : `${picked.name} 副本`) : '';
  const finalName = (name || defaultName).trim();

  const readFile = async (file: File) => {
    setError(null);
    const r = parseLayoutFile(await file.text());
    if ('error' in r) {
      setError(r.error);
      return;
    }
    setSource({ kind: 'file', layout: r.layout, file: file.name });
    setName('');
  };

  const add = () => {
    if (!picked) return;
    const why = full ? `最多 ${STUDIO_MAX_LAYOUTS} 种新增版式，先删掉不用的` : layoutNameIssue(doc, finalName);
    if (why) {
      setError(why);
      return;
    }
    const id = newLayoutId(doc);
    const base = picked.base as EmenuLayout;
    onChange((d) => addCustomLayout(d, id, { ...picked, name: finalName }));
    tpl.setLayout(base, id);
    tpl.setPageNo(0);
    toast({ tone: 'success', title: `加了一种版式「${finalName}」`, body: `在「${EMENU_LAYOUT_INFO[base].label}」上改出来的。哪一页用它：选那一页，在右边「这一页用的版式」里换。` });
    onClose();
  };

  const seg = (on: boolean) => cn('h-8 flex-1 rounded border text-[12.5px]', on ? 'border-pine bg-pine-tint text-pine' : 'border-line text-ink-2');
  return (
    <Dialog
      open
      title="添加版式"
      description="加进来的是新增的一种版式（在 11 种里的一种上改出来的）：画布上照常改，哪一页用它在右边换。"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" disabled={!picked || full} onClick={add} data-testid="studio-layout-add-confirm">
            添加
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="studio-layout-add-dialog">
        <div className="flex gap-1.5">
          <button
            type="button"
            className={seg(source.kind === 'file')}
            onClick={() => {
              setError(null);
              fileRef.current?.click();
            }}
            data-testid="studio-layout-upload"
          >
            上传版式文件
          </button>
          <button
            type="button"
            className={seg(source.kind === 'copy')}
            onClick={() => {
              setError(null);
              setSource({ kind: 'copy' });
              setName('');
            }}
            data-testid="studio-layout-copy"
          >
            照现有的复制一份
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void readFile(f);
          }}
          data-testid="studio-layout-file"
        />
        {source.kind === 'file' ? (
          <p className="rounded-md bg-paper-2 px-3 py-2 text-[12.5px] text-ink-2" data-testid="studio-layout-file-info">
            「{source.file}」：在「{EMENU_LAYOUT_INFO[source.layout.base as EmenuLayout].label}」上改的，改过 {Object.keys(source.layout.slots).length} 块。
          </p>
        ) : (
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
            照哪一种
            <Select
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setName('');
              }}
              data-testid="studio-layout-copy-from"
            >
              {EMENU_LAYOUTS.map((l) => (
                <option key={l} value={l}>
                  {EMENU_LAYOUT_INFO[l].label}
                </option>
              ))}
              {customs.map(([id, l]) => (
                <option key={id} value={id}>
                  {l.name}（新增的，{EMENU_LAYOUT_INFO[l.base as EmenuLayout]?.label ?? l.base}）
                </option>
              ))}
            </Select>
          </label>
        )}
        <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-ink-2">
          名字
          <Input value={name} placeholder={defaultName} maxLength={16} onChange={(e) => setName(e.target.value)} data-testid="studio-layout-name" />
        </label>
        <p className="text-[12px] leading-relaxed text-ink-3">版式文件在别的工作台「版式」里点「导出版式文件」得到：只有各块的位置、大小、字的样子，没有菜和图片。</p>
        {full && <p className="text-[12.5px] text-clay">已经有 {STUDIO_MAX_LAYOUTS} 种新增版式了，先删掉不用的再加。</p>}
        {error && (
          <p className="text-[12.5px] font-medium text-clay" role="alert" data-testid="studio-layout-add-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** 选中一种版式时：导出；新增的那一种还能改名、删掉 */
export function LayoutFileBar({ doc, layout, variant, onChange }: { doc: StudioDoc; layout: EmenuLayout; variant: string | null; onChange: Change }) {
  const toast = useToast();
  const [renaming, setRenaming] = useState<string | null>(null);
  const custom = variant ? doc.layouts?.[variant] : undefined;
  const nameIssue = renaming !== null && variant ? layoutNameIssue(doc, renaming, variant) : null;
  const doRename = () => {
    if (!variant || renaming === null || nameIssue) return;
    onChange((d) => renameCustomLayout(d, variant, renaming));
    setRenaming(null);
  };
  return (
    <div className="space-y-1.5" data-testid="studio-layout-file-bar">
      {custom && renaming !== null && (
        <div className="space-y-1">
          <div className="flex gap-1.5">
            <Input
              value={renaming}
              maxLength={16}
              className="h-8 text-[12.5px]"
              autoFocus
              onChange={(e) => setRenaming(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') doRename();
                if (e.key === 'Escape') setRenaming(null);
              }}
              data-testid="studio-layout-rename-input"
            />
            <Button size="sm" disabled={!!nameIssue} onClick={doRename} data-testid="studio-layout-rename-ok">
              好
            </Button>
          </div>
          {nameIssue && <p className="text-[12px] text-clay">{nameIssue}</p>}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            if (exportLayoutFile(doc, layout, variant)) toast({ tone: 'success', title: '版式文件导出来了', body: '在别的工作台「版式」里「+ 添加版式 → 上传版式文件」就能用。' });
          }}
          data-testid="studio-layout-export"
        >
          <Download className="size-3.5" /> 导出版式文件
        </Button>
        {custom && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setRenaming(renaming === null ? custom.name : null)} data-testid="studio-layout-rename">
              <Pencil className="size-3.5" /> 改名
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                const n = pagesUsingVariant(doc, variant!).length;
                const pages = n ? `用它的 ${n} 页回到「${EMENU_LAYOUT_INFO[layout].label}」，那几页单独改的一起去掉。` : '';
                if (window.confirm(`删掉新增的版式「${custom.name}」？${pages}（可以撤销）`)) onChange((d) => deleteCustomLayout(d, variant!));
              }}
              data-testid="studio-layout-delete"
            >
              <Trash2 className="size-3.5" /> 删掉这种
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
