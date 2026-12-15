// 三个板块按部门分（店主 2026-12-15，docs/CRM_ROOM_FLOW.md 第 57 节）：康美养生（含项目安排）给康美部、保健部，
// 餐饮给餐饮部、出品部，休闲娱乐给娱乐部；店主、店总、总裁、总经办、技术支持部看全部。只管侧栏与登录后落到哪一页，
// 页面地址照旧按权限准入（康美部在房间里点「点单」要进点单页）。
import { expect } from 'vitest';
import { test } from './steps';
import { ALL_PERMISSIONS, type Permission } from '../src/shared/permissions';
import { positionDefaults, type PositionKey } from '../src/shared/positions';
import { DEPT_SECTIONS, sectionAllowed, type DeptSection } from '../src/shared/store-sections';
import { storePageDenied, visibleStoreNav } from '../src/client/components/storeNav';

type Session = Parameters<typeof visibleStoreNav>[1];
type Staff = { role: string; position: PositionKey | null; duties: string[] };

const staff = (position: PositionKey | null, over: Partial<Staff> = {}): Staff => ({ role: 'clerk', position, duties: [], ...over });
const sections = (s: Staff) => DEPT_SECTIONS.filter((x) => sectionAllowed(s, x));
const canOf = (perms: readonly Permission[]) => (p: Permission) => perms.includes(p);
const session = (s: Staff, perms: readonly Permission[]): Session => ({ technicians: true, dining: true, rooms: true, permissions: perms, staff: s }) as unknown as Session;

/** 这个岗位（默认权限）侧栏上三个板块的入口 */
function navOf(s: Staff, perms: readonly Permission[]): string[] {
  const shown = visibleStoreNav(canOf(perms), session(s, perms)).flatMap((d) => d.items.map((i) => i.to));
  return ['/crm/dining', '/crm/room-center', '/crm/room-arrange', '/crm/leisure', '/crm/leisure/rooms'].filter((to) => shown.includes(to));
}
const defaults = (key: Exclude<PositionKey, 'president'>) => positionDefaults(key, ALL_PERMISSIONS);

test('哪个板块归哪个部门', async ({ step }) => {
  await step('看全部的：店主、店总（旧岗位）、总裁、总经办、技术支持部', () => {
    const all: DeptSection[] = ['kangmei', 'leisure', 'dining'];
    expect(sections(staff(null, { role: 'owner' }))).toEqual(all);
    expect(sections(staff(null, { role: 'store_manager' }))).toEqual(all);
    // 店主账号即使选了一个部门的岗位也照样看全部
    expect(sections(staff('kangmei.lead', { role: 'owner' }))).toEqual(all);
    for (const p of ['president', 'gmo', 'tech.lead', 'tech.staff'] as PositionKey[]) expect(sections(staff(p)), p).toEqual(all);
  });
  await step('内置部门只看自己的；负责人与员工一样', () => {
    const table: [PositionKey, DeptSection[]][] = [
      ['kangmei.staff', ['kangmei']],
      ['kangmei.lead', ['kangmei']],
      ['wellness.staff', ['kangmei']],
      ['wellness.lead', ['kangmei']],
      ['ent.staff', ['leisure']],
      ['ent.lead', ['leisure']],
      ['dining.staff', ['dining']],
      ['dining.lead', ['dining']],
      ['kitchen.staff', ['dining']],
      ['kitchen.lead', ['dining']],
      ['front.staff', []],
      ['front.lead', []],
      ['male.staff', []],
      ['female.staff', []],
      ['eng.staff', []],
      ['finance.lead', []],
    ];
    for (const [p, want] of table) expect(sections(staff(p)), p).toEqual(want);
  });
  await step('没有新岗位的老账号：带「康美部」职责的按康美部；其余、专用账号、自建部门不按部门分', () => {
    expect(sections(staff(null, { duties: ['kangmei'] }))).toEqual(['kangmei']);
    expect(sections(staff(null))).toEqual(['kangmei', 'leisure', 'dining']);
    expect(sections(staff(null, { role: 'room_terminal' }))).toEqual(['kangmei', 'leisure', 'dining']);
    expect(sections(staff('xabcdefghi.staff' as PositionKey))).toEqual(['kangmei', 'leisure', 'dining']);
    // 选了新岗位的按岗位，不再看老的职责
    expect(sections(staff('ent.staff', { duties: ['kangmei'] }))).toEqual(['leisure']);
  });
});

test('侧栏（各岗位的默认权限）', async ({ step }) => {
  await step('康美部：有康美养生、项目安排，没有餐饮、休闲娱乐（店主：休闲娱乐是娱乐部的东西）', () => {
    for (const key of ['kangmei.staff', 'kangmei.lead'] as const) expect(navOf(staff(key), defaults(key)), key).toEqual(['/crm/room-center', '/crm/room-arrange']);
    // 老账号带康美部职责的一样（权限照康美部员工）
    expect(navOf(staff(null, { duties: ['kangmei'] }), defaults('kangmei.staff'))).toEqual(['/crm/room-center', '/crm/room-arrange']);
  });
  await step('娱乐部只有休闲娱乐；餐饮部、出品部只有餐饮（有那一页的权限才有）', () => {
    const ent = navOf(staff('ent.staff'), defaults('ent.staff'));
    expect(ent.filter((to) => to.startsWith('/crm/leisure'))).not.toEqual([]);
    expect(ent.filter((to) => !to.startsWith('/crm/leisure'))).toEqual([]);
    expect(navOf(staff('dining.staff'), defaults('dining.staff'))).toEqual(['/crm/dining']);
    for (const key of ['kitchen.staff', 'kitchen.lead'] as const) expect(navOf(staff(key), defaults(key)), key).not.toContain('/crm/room-center');
  });
  await step('同样的权限，店主看全部；不带员工的会话（只给权限的用例）不按部门分', () => {
    const perms = ALL_PERMISSIONS;
    const all = ['/crm/dining', '/crm/room-center', '/crm/room-arrange', '/crm/leisure'];
    expect(navOf(staff(null, { role: 'owner' }), perms)).toEqual(expect.arrayContaining(all));
    expect(navOf(staff('kangmei.staff'), perms)).toEqual(['/crm/room-center', '/crm/room-arrange']);
    const bare = visibleStoreNav(canOf(perms), { technicians: true, dining: true, rooms: true, permissions: perms } as unknown as Session).flatMap((d) => d.items.map((i) => i.to));
    expect(bare).toEqual(expect.arrayContaining(all));
  });
  await step('只是侧栏不显示：地址照旧按权限准入（康美部在房间里点单进点单页、餐饮页不被送回首页）', () => {
    const kangmei = defaults('kangmei.staff');
    expect(navOf(staff('kangmei.staff'), kangmei)).not.toContain('/crm/dining');
    expect(storePageDenied('/crm/dining', canOf(kangmei))).toBe(false);
    expect(storePageDenied('/crm/dining/order', canOf(kangmei))).toBe(false);
  });
});
