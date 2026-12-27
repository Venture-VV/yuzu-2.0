// 公共选人部件（8.3.92，店主 2026-12-06「WCP 选人员都要能按部门找人和直接搜名字」、2026-12-27「支持搜索或者按组织架构选中」）：
// 分组、搜索、补部门、部门栏的纯计算。秒级，不连数据库。
import { expect } from 'vitest';
import { test } from './steps';
import { groupPeople, railDepartments, withOrg, type PickablePerson } from '../src/client/components/StaffBrowser';
import { toStaffOrg } from '../src/client/lib/staffOrg';

const people: PickablePerson[] = [
  { id: 1, name: '丁山', department: '池里商业' },
  { id: 2, name: '何健', department: '新生乐园', note: '主管' },
  { id: 3, name: '何扬', department: '康美部' },
  { id: 4, name: '无部门', department: '' },
  { id: 5, name: '何利坤', department: '康美部' },
];

test('选人：按部门分组、搜索', async ({ step }) => {
  await step('按部门分组，部门内保持原顺序，未分部门放最后', () => {
    const g = groupPeople(people, '', '');
    expect(g.map((x) => x.department).at(-1)).toBe('未分部门');
    expect(g.find((x) => x.department === '康美部')!.people.map((p) => p.id)).toEqual([3, 5]);
    expect(g.flatMap((x) => x.people)).toHaveLength(5);
  });
  await step('搜姓名、部门、小字（岗位）都认；首尾空格不算', () => {
    expect(groupPeople(people, ' 何 ', '').flatMap((x) => x.people.map((p) => p.id))).toEqual(expect.arrayContaining([2, 3, 5]));
    expect(groupPeople(people, '康美', '').flatMap((x) => x.people.map((p) => p.id))).toEqual([3, 5]);
    expect(groupPeople(people, '主管', '').flatMap((x) => x.people.map((p) => p.id))).toEqual([2]);
    expect(groupPeople(people, '没有这个人', '')).toEqual([]);
  });
  await step('打拼音首字母、工号账号（不显示的）也能找到；给了组织架构的顺序就照它排，没列出来的跟在后面，未分部门还是最后', () => {
    expect(groupPeople(people, 'HLK', '').flatMap((x) => x.people.map((p) => p.id))).toEqual([5]);
    expect(groupPeople([{ id: 9, name: '甲', keywords: 'e1023' }], 'E102', '').flatMap((x) => x.people)).toHaveLength(1);
    expect(groupPeople(people, '', '', ['新生乐园', '康美部']).map((x) => x.department)).toEqual(['新生乐园', '康美部', '池里商业', '未分部门']);
  });
  await step('只看某个部门；与搜索一起用', () => {
    expect(groupPeople(people, '', '康美部')).toEqual([{ department: '康美部', people: [people[2], people[4]] }]);
    expect(groupPeople(people, '利坤', '康美部').flatMap((x) => x.people.map((p) => p.id))).toEqual([5]);
    expect(groupPeople(people, '', '未分部门').flatMap((x) => x.people.map((p) => p.id))).toEqual([4]);
  });
});

test('选人：照组织架构补部门、排部门', async ({ step }) => {
  const org = toStaffOrg({
    departments: [
      { key: 'company', name: '公司', parentKey: null },
      { key: 'gmo', name: '总经办', parentKey: 'company' },
      { key: 'front', name: '前厅部', parentKey: 'gmo' },
      { key: 'male', name: '男宾部', parentKey: 'gmo' },
      { key: 'fin', name: '财务部', parentKey: 'company' },
    ],
    people: [
      { id: 7, departmentKey: 'front', position: '前厅部负责人' },
      { id: 6, departmentKey: 'front', position: '前厅部员工' },
      { id: 8, departmentKey: 'fin', position: '' },
    ],
  });
  await step('名单只给编号与姓名：部门、岗位从组织架构补上，负责人排前面；查不到的照名单自己写的', () => {
    const list = withOrg(
      [
        { id: 6, name: '小周' },
        { id: 7, name: '林岚' },
        { id: 99, name: '外援', department: '池里商业' },
      ],
      org,
    );
    expect(list.map((p) => [p.name, p.department, p.note])).toEqual([
      ['林岚', '前厅部', '前厅部负责人'],
      ['小周', '前厅部', '前厅部员工'],
      ['外援', '池里商业', ''],
    ]);
  });
  await step('同名的写上编号，不同名的不写', () => {
    expect(
      withOrg(
        [
          { id: 6, name: '王芳' },
          { id: 7, name: '王芳', extra: '已停用' },
          { id: 8, name: '李雷' },
        ],
        org,
      ).map((p) => p.extra),
    ).toEqual(['已停用 · 编号 7', '编号 6', '']);
  });
  await step('部门栏只列有人的部门和它们的上级，外加打开时停的那个；不在组织架构里的跟在后面', () => {
    expect(railDepartments(org.departments, ['前厅部', '未分部门'])).toEqual([
      { name: '公司', depth: 0 },
      { name: '总经办', depth: 1 },
      { name: '前厅部', depth: 2 },
      { name: '未分部门', depth: 0 },
    ]);
    expect(railDepartments(org.departments, ['财务部']).map((d) => d.name)).toEqual(['公司', '财务部']);
    expect(railDepartments(org.departments, ['财务部'], '男宾部').map((d) => d.name)).toEqual(['公司', '总经办', '男宾部', '财务部']);
    expect(railDepartments([], ['康美部'])).toEqual([{ name: '康美部', depth: 0 }]);
  });
});
