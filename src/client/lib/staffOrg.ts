// 公共选人部件用的「谁在哪个部门」：全公司一份，各处选人共用一次请求（服务端 modules/oa/staff-org-brief.ts）。
// 取不到时（断网、专用账号）照名单自己带的部门分组，照样能搜能选。

import { useQuery } from '@tanstack/react-query';
import { flattenOrgTree, type StaffOrgBrief } from '@shared/oa';
import { api } from './api';

/** 组织架构里的一个部门：按上下级先序排好，带层级 */
export interface PickerOrgDept {
  name: string;
  depth: number;
}

export interface StaffOrg {
  departments: PickerOrgDept[];
  /** 员工编号 → 部门名、岗位、在名单里的先后（同部门负责人在前） */
  of: ReadonlyMap<number, { department: string; note: string; rank: number }>;
}

export function toStaffOrg({ departments, people }: StaffOrgBrief): StaffOrg {
  const names = new Map(departments.map((d) => [d.key, d.name]));
  return {
    departments: flattenOrgTree(departments).map(({ dept, depth }) => ({ name: dept.name, depth })),
    of: new Map(people.map((p, rank) => [Number(p.id), { department: names.get(p.departmentKey) ?? '', note: p.position, rank }])),
  };
}

/** 键挂在组织架构下面：那边一改（建部门、调岗），这里跟着重取 */
export const useStaffOrg = (enabled = true): StaffOrg | undefined =>
  useQuery({
    queryKey: ['oa', 'org', 'staff-brief'],
    queryFn: async () => toStaffOrg(await api.get<StaffOrgBrief>('/api/oa/staff-org-brief')),
    enabled,
    staleTime: 60_000,
    retry: false,
  }).data;
