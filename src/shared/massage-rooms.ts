// 价目板块给默认值，逐项填写的房型随该版价目表生效。按空间的业态匹配，不用房号或项目名猜。
import { TECHNICIAN_BUSINESS_TYPES, isTechnicianBusinessType } from './spaces';
import { isLobbyBusinessType, isPartyHostType } from './room-center';

const defaults = new Map<string, readonly string[]>([
  ['康疗', ['按摩', '踩背']],
  ['中医', ['按摩', '踩背']],
  ['SPA', ['SPA']],
  ['面护', ['SPA']],
  ['头疗房', ['头疗']],
  ['加项', TECHNICIAN_BUSINESS_TYPES],
  ['助浴', []],
  ['护理', []],
]);
export const massageTypeLabel = (type: string) => type + '房';
export function massageScopeLabel(section: string, types?: readonly string[] | null) {
  if (section === '大堂按摩') return '康美技师房、休息大厅及已开轰趴房（不含客房）';
  const range = types ?? defaults.get(section);
  return range?.length ? range.map(massageTypeLabel).join('、') : '仅浴区';
}
export function scopeProblem(section: string, types: readonly string[] | null | undefined) {
  if (!types) return null;
  if (!types.length || types.some((t) => !isTechnicianBusinessType(t))) return '请填写有效的康美技师房型';
  if (section === 'SPA' && types.some((t) => t !== 'SPA')) return 'SPA 项目只能安排在 SPA 房';
  if (section === '大堂按摩') return '大堂局部项目通用，请留空支持房型';
  if (section === '助浴' || section === '护理') return '助浴和护理在浴区做，不能指定技师房';
  return null;
}

/** 兼容旧表把具体房型填在「类型」。一个词不认识就报错，不能只取其中认识的一半。 */
export function parseMassageTypes(section: string, text: string) {
  const words = text
    .normalize('NFKC')
    .trim()
    .replace(/s\s*p\s*a/gi, 'SPA')
    .replace(/\s+房/g, '房')
    .split(/[\s、,，;；/／|+]+/)
    .filter(Boolean);
  const types = new Set<string>();
  for (const word of words) {
    if (['房间', '技师房', '—', '-'].includes(word)) continue;
    if (['大堂', '大厅', '休息大厅', '大堂按摩', '轰趴房', '派对房'].includes(word) && section === '大堂按摩') continue;
    if (word === '浴区' && (section === '助浴' || section === '护理')) continue;
    const type = word.replace(/房间$|房$|室$/, '').replace(/^足疗$/, '足浴');
    if (!isTechnicianBusinessType(type)) return { types: null, problem: `「${word}」不是可用的房型，请核对板块和房型（${TECHNICIAN_BUSINESS_TYPES.map(massageTypeLabel).join('、')}）` };
    types.add(type);
  }
  const value = types.size ? [...types] : null;
  return { types: value, problem: scopeProblem(section, value) };
}

type MassageItem = { category: string; catalogCategory?: { code: string; name: string } | null; massageRoomTypes?: readonly string[] | null; technicianRequired: boolean };
export function massageSection(item: MassageItem) {
  if (!item.technicianRequired) return null;
  if (item.catalogCategory?.code.startsWith('massage.')) return item.catalogCategory.name;
  const c = item.category.trim();
  if (/^spa$/i.test(c)) return 'SPA';
  if (c === '大堂按摩' || c === '大堂局部') return '大堂按摩';
  return null;
}

/** null 沿用非价目项目规则。大堂可在已开轰趴房做，开房与派技师资格仍由房态入口核对。 */
export function massageFits(item: MassageItem, businessType: string) {
  const section = massageSection(item);
  if (!section) return null;
  if (section === '大堂按摩') return isTechnicianBusinessType(businessType) || isLobbyBusinessType(businessType) || isPartyHostType(businessType);
  if (scopeProblem(section, item.massageRoomTypes)) return false;
  return (item.massageRoomTypes ?? defaults.get(section) ?? []).includes(businessType);
}
