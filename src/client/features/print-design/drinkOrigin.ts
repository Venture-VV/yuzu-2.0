import type { InstanceKind } from '@shared/instance';

// 后台可能从内网打开。杯贴要印顾客手机能访问的地址，其他实例不能借用正式服。
export function defaultDrinkOrigin(instance: InstanceKind, pageOrigin: string): string {
  if (instance === 'demo') return 'https://demo.yuzusystem.xyz';
  if (instance === 'prod') return 'https://sys.yuzusystem.xyz';
  return pageOrigin.startsWith('https://') ? pageOrigin : '';
}
