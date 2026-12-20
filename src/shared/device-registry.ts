import type { DeviceOptions, DeviceRegistry } from './devices';

/** 原有表格导入仅把部门和来源写在名称与备注里。只认导入器生成的格式，不猜手工登记的归属。 */
export function registryOf(device: { name?: string; note?: string; model?: string; options?: DeviceOptions }): DeviceRegistry | undefined {
  if (device.options?.registry) return device.options.registry;
  const name = /^(.+?) · (.+) \d+$/.exec(device.name ?? '');
  const note = device.note ?? '';
  const origin = /^按表格导入：(.+?) 第 (\d+) 行(?:（序号 (.*?)）)?(?:；|$)/.exec(note);
  if (!name || !origin) return undefined;
  return {
    department: name[1]!,
    userDepartment: '',
    category: '',
    purpose: /；用途 ([^；]*)/.exec(note)?.[1] ?? '',
    location: /；位置 ([^；]*)/.exec(note)?.[1] ?? '',
    only: false,
    source: {
      sheet: origin[1]!.split(' · ').slice(1).join(' · '),
      row: Number(origin[2]),
      department: name[1]!,
      sequence: origin[3] ?? '',
      unit: 0,
      quantity: 0,
      key: '',
      brand: '',
      model: device.model ?? '',
    },
  };
}

export const emptyRegistry = (): DeviceRegistry => ({ department: '', userDepartment: '', category: '', purpose: '', location: '', only: false });
