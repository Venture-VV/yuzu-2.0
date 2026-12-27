// 公共选人部件（8.3.92，店主 2026-12-06「WCP 选人员都要能按部门找人和直接搜名字」）：分组与搜索的纯计算。秒级，不连数据库。
import { expect } from 'vitest';
import { test } from './steps';
import { groupPeople, type PickablePerson } from '../src/client/components/StaffPicker';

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
  await step('打拼音首字母也能找到；给了组织架构的顺序就照它排，没列出来的跟在后面，未分部门还是最后', () => {
    expect(groupPeople(people, 'HLK', '').flatMap((x) => x.people.map((p) => p.id))).toEqual([5]);
    expect(groupPeople(people, '', '', ['新生乐园', '康美部']).map((x) => x.department)).toEqual(['新生乐园', '康美部', '池里商业', '未分部门']);
  });
  await step('只看某个部门；与搜索一起用', () => {
    expect(groupPeople(people, '', '康美部')).toEqual([{ department: '康美部', people: [people[2], people[4]] }]);
    expect(groupPeople(people, '利坤', '康美部').flatMap((x) => x.people.map((p) => p.id))).toEqual([5]);
    expect(groupPeople(people, '', '未分部门').flatMap((x) => x.people.map((p) => p.id))).toEqual([4]);
  });
});
