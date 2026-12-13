// 空间台账导入《房间列表》：每个房型放进房态页哪个页签（大类）（店主 2026-12-13 第二次，TZ15，docs/SPACES.md 第 14 节）。
// 店主原话：「这里手动分区对应的应该指的是前端这里的区域」——房态页（康美养生、休闲娱乐）上面那一排页签：SPA区、休息大厅、客房、按摩区、足浴区……
// 页签按房型的「大类」合并（docs/CRM_ROOM_FLOW.md 第 18 节，group_name；没设大类的房型自己一个页签）。导入时：
//   · 已有的房型：照它现在的页签（「现在就在这个页签」），可以改；
//   · 新房型：先看这些房间现在在哪个页签（多数的那个），再按名字对（按摩房 ↔ 按摩区「对得上」，足浴娱乐房 ⊃ 足浴区「推测」）；
//     认不出来的先单独一个页签（页签名就是房型名）。都可以改成已有的页签、单独一个，或新建一个页签（大类名，几个房型可以写同一个）；
//   · 放进已有页签的，房型的板块跟着那个页签所在的那一页（康美养生 / 休闲娱乐），不然同一个页签会分在两页。
// 只读地算；写在 room-types.ts 的 writeRoomTypeRows（调用方已拿台账、房型两把咨询锁，与后台改大类同一把房型锁）。

import { z } from 'zod';
import { MAX_CATEGORY_GROUP } from '@shared/room-center';
import { categoryDepartmentOf, DEPARTMENT_NAMES, departmentOfModule, type RoomCenterRules, type RoomDepartment } from '@shared/room-center-rules';
import { matchZoneByName, type RoomTabOption, type SpaceTabGroup, type TabHow } from '@shared/space-import';
import type { Plan, State } from './room-types';

export const TabChoiceInput = z.object({
  key: z.string().trim().min(1).max(60),
  tab: z.string('页签名不正确').trim().max(MAX_CATEGORY_GROUP, `页签名最多 ${MAX_CATEGORY_GROUP} 个字`),
});
export type TabChoices = z.infer<typeof TabChoiceInput>[];

type Category = State['all'][number];
const lower = (s: string) => s.trim().toLowerCase();
/** 房型现在的页签名：大类，没设的就是房型名 */
const tabOfCategory = (c: Pick<Category, 'groupName' | 'name'>) => c.groupName.trim() || c.name;
/** 房型现在在哪一页 */
const departmentOfCategory = (rules: Pick<RoomCenterRules, 'leisure'>, c: Category): RoomDepartment =>
  c.source === 'hotel' ? 'kangmei' : categoryDepartmentOf(rules, { id: Number(c.id), businessTypes: c.businessTypes, department: departmentOfModule(c.crmModule) });

/** 房态页现在的页签：在用的房型按大类合并（与房态页同一个先后：按里面第一个房型） */
export function tabOptionsOf(state: State, rules: Pick<RoomCenterRules, 'leisure'>): RoomTabOption[] {
  const out = new Map<string, RoomTabOption>();
  for (const c of state.categories) {
    const name = tabOfCategory(c);
    const tab = out.get(name) ?? { name, department: departmentOfCategory(rules, c), types: [] };
    tab.types.push(c.name);
    out.set(name, tab);
  }
  return [...out.values()];
}

/** 出现最多的那个（一样多取先出现的）；没有为 null */
function mostCommon(list: readonly string[]): string | null {
  const n = new Map<string, number>();
  for (const x of list) n.set(x, (n.get(x) ?? 0) + 1);
  let best: string | null = null;
  for (const [x, c] of n) if (best === null || c > n.get(best)!) best = x;
  return best;
}

/** 每个房型认页签：已有的照现在的；新房型看房间现在在的、再按名字对 */
export function tabGroupsOf(p: Plan, options: readonly RoomTabOption[]): SpaceTabGroup[] {
  const state = p.state;
  return p.rows.map((row) => {
    let tab: string | null = null;
    let how: TabHow = null;
    if (row.category) {
      tab = tabOfCategory(row.category);
      how = 'current';
    } else {
      const now = row.rooms.flatMap((x) => {
        const had = state.roomOf(x.code);
        const cat = had?.active ? state.typeOf(had) : null;
        return cat ? [tabOfCategory(cat)] : [];
      });
      const common = mostCommon(now);
      if (common !== null && options.some((o) => o.name === common)) {
        tab = common;
        how = 'rooms';
      } else {
        const hit = matchZoneByName(row.name, options);
        if (hit) {
          tab = hit.zone.name;
          how = hit.how;
        }
      }
    }
    return { key: lower(row.name), type: row.name, isNew: row.isNew, rooms: row.rooms.map((x) => x.code), tab, how };
  });
}

/**
 * 照页面上的选择定每个房型的大类与板块，记进 rows[].changes（已有房型的大类、板块变了算「改」）。
 * 没选的照认出来的，认不出来的单独一个页签（大类空着）。返回写入时用的 groupOf、fieldsOf（room-types.ts 的 writeRoomTypeRows）
 */
export function applyTabChoices(
  p: Plan,
  groups: readonly SpaceTabGroup[],
  options: readonly RoomTabOption[],
  choices: TabChoices | undefined,
  rules: Pick<RoomCenterRules, 'leisure'>,
): { groupOf: NonNullable<Plan['groupOf']>; fieldsOf: NonNullable<Plan['fieldsOf']> } {
  const chosen = new Map((choices ?? []).map((c) => [lower(c.key), c.tab.trim()]));
  const final = new Map<string, { group: string; module: string | undefined }>();
  for (const row of p.rows) {
    const g = groups.find((x) => x.key === lower(row.name));
    const want = chosen.get(lower(row.name)) ?? g?.tab ?? '';
    // 页签名就是房型名的、空着的：单独一个页签（大类空着）
    const effective = want === '' || lower(want) === lower(row.name) ? row.name : want;
    const opt = options.find((o) => o.name === effective);
    const c = row.category;
    let group = effective === row.name ? '' : effective;
    let module: string | undefined;
    if (c && lower(tabOfCategory(c)) === lower(effective)) group = c.groupName;
    // 放进已有的页签：板块跟着那个页签的那一页（已有房型本来就在那一页的不改）
    if (opt && (!c || departmentOfCategory(rules, c) !== opt.department)) module = DEPARTMENT_NAMES[opt.department];
    if (c?.active) {
      const extra: string[] = [];
      if (group !== c.groupName) extra.push('大类');
      if (module !== undefined && module !== c.crmModule) extra.push('板块');
      else module = undefined;
      if (extra.length) {
        row.changes.push(...extra);
        if (row.change === 'unchanged') row.change = 'updated';
      }
    }
    final.set(lower(row.name), { group, module });
  }
  return {
    groupOf: (row) => final.get(lower(row.name))?.group ?? '',
    fieldsOf: (row) => {
      const m = final.get(lower(row.name))?.module;
      return m === undefined ? {} : { crmModule: m };
    },
  };
}
