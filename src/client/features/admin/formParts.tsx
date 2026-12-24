// 后台表单的公共部件：弹窗底部的两个按钮、两选一的开关。
import type { ReactNode } from 'react';
import { Button, Segmented } from '../../components/ui';

/** 弹窗底部：左边取消、右边确认（请求在路上时转圈、取消点不了）。children 放在两个按钮前面，写还差什么 */
export function DialogActions({
  busy,
  onCancel,
  onConfirm,
  label = '保存',
  cancelLabel = '取消',
  cancelDisabled = busy,
  disabled,
  danger,
  size,
  testId,
  children,
}: {
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  label?: ReactNode;
  cancelLabel?: string;
  /** 请求在路上也能关的弹窗给 false */
  cancelDisabled?: boolean;
  disabled?: boolean;
  danger?: boolean;
  size?: 'lg';
  /** 右边那个按钮的 data-testid */
  testId?: string;
  children?: ReactNode;
}) {
  return (
    <>
      {children}
      <Button variant="ghost" onClick={onCancel} disabled={cancelDisabled}>
        {cancelLabel}
      </Button>
      <Button variant={danger ? 'danger' : 'primary'} size={size} loading={busy} disabled={disabled} onClick={() => onConfirm()} data-testid={testId}>
        {label}
      </Button>
    </>
  );
}

/** 两选一的开关：页面里记的是真假，on / off 是两边的字；offFirst 时「否」那一格排在前面 */
export function OnOffSwitch({
  value,
  onChange,
  ariaLabel,
  on = '启用',
  off = '停用',
  offFirst,
  disabled,
  size,
  className,
}: {
  value: boolean;
  onChange: (on: boolean) => void;
  ariaLabel?: string;
  on?: ReactNode;
  off?: ReactNode;
  offFirst?: boolean;
  disabled?: boolean;
  size?: 'sm';
  className?: string;
}) {
  const options = [
    { value: 'on', label: on, disabled },
    { value: 'off', label: off, disabled },
  ];
  return <Segmented size={size} className={className} ariaLabel={ariaLabel} value={value ? 'on' : 'off'} onChange={(v) => onChange(v === 'on')} options={offFirst ? options.reverse() : options} />;
}
