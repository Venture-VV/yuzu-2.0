// ERP 各页表单、弹窗里反复用到的小块：弹窗底部的一对按钮、下拉选项。

import type { ReactNode } from 'react';
import { Button } from '../../components/ui';

/** 弹窗底部的一对按钮：左边取消，右边办这件事的那个。提交的时候取消也锁着；关掉弹窗不影响正在办的给 keepCancel */
export function DialogActions({
  onCancel,
  cancelLabel = '取消',
  cancelVariant = 'ghost',
  keepCancel,
  busy,
  disabled,
  danger,
  icon,
  onConfirm,
  testId,
  confirmLabel,
}: {
  onCancel: () => void;
  cancelLabel?: ReactNode;
  cancelVariant?: 'ghost' | 'secondary';
  /** 提交的时候也能点取消 */
  keepCancel?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** 作废、撤回、终止这类：右边的按钮用红色 */
  danger?: boolean;
  icon?: ReactNode;
  onConfirm: () => unknown;
  /** 右边按钮的 data-testid */
  testId?: string;
  confirmLabel: ReactNode;
}) {
  return (
    <>
      <Button variant={cancelVariant} onClick={onCancel} disabled={busy && !keepCancel}>
        {cancelLabel}
      </Button>
      <Button variant={danger ? 'danger' : 'primary'} icon={icon} loading={busy} disabled={disabled} onClick={() => void onConfirm()} data-testid={testId}>
        {confirmLabel}
      </Button>
    </>
  );
}

/** 下拉选项：一组有编号有名称的（部门、供应商、经办人、仓库）。text 换显示的写法，例如前面带编码 */
export function RowOptions<T extends { id: number; name: string }>({ rows = [], text }: { rows?: readonly T[]; text?: (row: T) => string }) {
  return rows.map((r) => (
    <option key={r.id} value={r.id}>
      {text ? text(r) : r.name}
    </option>
  ));
}

/** RowOptions 的 text：编码 · 名称 */
export const codeAndName = (r: { code: string; name: string }) => `${r.code} · ${r.name}`;

/** 下拉选项：一组固定的值（付款方式、单据状态），名称在 labels 里查；不给 labels 就显示值本身 */
export function ValueOptions<K extends string | number>({ values = [], labels }: { values?: readonly K[]; labels?: Readonly<Record<K, string>> | ((value: K) => string) }) {
  return values.map((v) => (
    <option key={v} value={v}>
      {!labels ? v : typeof labels === 'function' ? labels(v) : labels[v]}
    </option>
  ));
}
