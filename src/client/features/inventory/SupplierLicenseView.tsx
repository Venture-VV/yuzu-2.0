// 供应商证照的查看（店主 2026-12-27「应该点击查看」）：档案里每张证照整行都能点，点开看号码、有效期、谁登记的和照片；
// PDF 在新标签页打开；没传照片的写明没传，维护档案的人当场补传（同一张证照补上文件，不用重新填号码）。

import { useRef, useState } from 'react';
import { ChevronRight, ExternalLink, Upload } from 'lucide-react';
import { LICENSE_KIND_LABELS, type SupplierLicense } from '@shared/supply';
import { formatDateTime } from '../../lib/utils';
import { Dialog } from '../../components/Overlay';
import { Badge, Button, Notice } from '../../components/ui';

export const licenseTitle = (l: Pick<SupplierLicense, 'kind' | 'name'>) => (l.kind === 'other' ? l.name : LICENSE_KIND_LABELS[l.kind]);

/** 同一张证照（种类、名称、号码、有效期都一样）：补传以后编号换了，照这个找回来 */
export const sameLicense = (a: SupplierLicense, b: SupplierLicense) => a.kind === b.kind && a.name === b.name && a.licenseNo === b.licenseNo && a.validUntil === b.validUntil;

const MEDIA_LABELS = { image: '查看照片', pdf: '查看 PDF' } as const;

/** 列表里的一张：整行是一个按钮，右边写明有照片、有 PDF 还是没传 */
export function LicenseRowButton({ license: l, days, remindDays, onOpen }: { license: SupplierLicense; days: number | null; remindDays: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-3 py-2 text-left text-[13px] transition-colors hover:bg-paper-2"
      data-testid={`license-open-${l.id}`}
    >
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold">{licenseTitle(l)}</span>
        <span className="num break-all text-ink-2">{l.licenseNo}</span>
        <span className="text-[12.5px] text-ink-3">{l.validUntil ? `有效期至 ${l.validUntil}` : '长期'}</span>
        {days !== null && days < 0 && <Badge tone="clay">已过期</Badge>}
        {days !== null && days >= 0 && days <= remindDays && <Badge tone="yuzu">{days} 天后到期</Badge>}
        <span className="text-[12px] text-ink-3">{l.addedByName} 登记</span>
      </span>
      {l.media ? <span className="shrink-0 text-[12.5px] font-semibold text-lake">{MEDIA_LABELS[l.media.kind]}</span> : <Badge>没传照片</Badge>}
      <ChevronRight className="size-4 shrink-0 text-ink-3" aria-hidden />
    </button>
  );
}

/** 点开的一张证照。onUpload：维护档案的人才给，传好以后换成带文件的那一张；error 是补传没成的原因 */
export function LicenseViewDialog({
  license: l,
  busy,
  error,
  onUpload,
  onClose,
}: {
  license: SupplierLicense | null;
  busy: boolean;
  error: string | null;
  onUpload?: (license: SupplierLicense, file: File) => void;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // 哪个地址的照片没打开（换一张证照、补传以后地址变了，自然就不算了）
  const [broken, setBroken] = useState<string | null>(null);
  return (
    <Dialog
      open={!!l}
      onClose={onClose}
      // 正在传的时候不关：关了就看不到传没传上
      dismissible={!busy}
      title={l ? `${licenseTitle(l)} · ${l.licenseNo}` : '证照'}
      footer={
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          关闭
        </Button>
      }
    >
      {l && (
        <div className="space-y-4" data-testid="license-view">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
            <dt className="text-ink-3">证照号码</dt>
            <dd className="num font-semibold break-all">{l.licenseNo}</dd>
            <dt className="text-ink-3">有效期至</dt>
            <dd>{l.validUntil ?? '长期'}</dd>
            <dt className="text-ink-3">登记</dt>
            <dd>
              {l.addedByName} · {formatDateTime(l.addedAt)}
            </dd>
          </dl>
          {l.media?.kind === 'image' &&
            (broken === l.media.url ? (
              <Notice tone="error" title="照片没打开：请检查网络，关掉这个窗口再点开看一次" />
            ) : (
              <img
                src={l.media.url}
                alt={`${licenseTitle(l)}照片`}
                onError={() => setBroken(l.media!.url)}
                className="mx-auto max-h-[60dvh] w-auto rounded-md border border-line"
                data-testid="license-photo"
              />
            ))}
          {l.media && (
            <a
              href={l.media.url}
              target="_blank"
              rel="noopener noreferrer"
              className="tap relative flex h-11 items-center justify-center gap-1.5 rounded-md border border-line-strong bg-card text-[13px] font-bold text-ink-2 hover:border-ink-3 hover:text-ink"
              data-testid="license-media-open"
            >
              <ExternalLink className="size-4" aria-hidden />
              {l.media.kind === 'pdf' ? '打开 PDF' : '在新标签页看原图'}
            </a>
          )}
          {!l.media && (
            <div className="space-y-3 rounded-md bg-paper-2 p-3" data-testid="license-no-media">
              <p className="text-[13px] text-ink-2">这张只登记了号码，没有传照片或 PDF。{onUpload ? '在这里补传，号码和有效期不用重新填。' : '请新增这家供应商的同事补传。'}</p>
              {onUpload && (
                <>
                  <input
                    ref={input}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      // 清掉选的：没传成时再选同一个文件也要能触发
                      e.target.value = '';
                      if (file) onUpload(l, file);
                    }}
                    data-testid="license-media-file"
                  />
                  <Button variant="primary" loading={busy} icon={<Upload className="size-4" />} onClick={() => input.current?.click()} data-testid="license-media-upload">
                    补传照片或 PDF
                  </Button>
                </>
              )}
            </div>
          )}
          {error && <Notice tone="error" title={error} />}
        </div>
      )}
    </Dialog>
  );
}
