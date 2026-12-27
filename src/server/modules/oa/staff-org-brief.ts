// 选员工的地方按组织架构排部门用的一份（店主 2026-12-27「支持搜索或者按组织架构选中」「系统上选员工的地方一起改成这样」）：
// 每位员工的编号在哪个部门、什么岗位。公共选人部件（client/components/StaffPicker）打开时取，各处的名单照旧只给编号与姓名。
//   · 在职员工登录就能取：部门、岗位在通讯录里本来就人人能看；这里不带姓名、手机号、账号。平板、他店、设计师这些专用账号不能取。
//   · 停用、离职的也给：筛选历史记录时会选到他们。没定岗位的不给，选人时排在「未分部门」。店主没有岗位的算在公司。

import type { FastifyInstance } from 'fastify';
import type { OrgDepartmentBrief, StaffOrgBrief } from '@shared/oa';
import { isPositionKey, positionLabel } from '@shared/positions';
import type { Db } from '../../db';
import { guard } from '../../auth/guard';
import type { Deps } from '../../lib/context';
import { NOT_EMPLOYEE_ROLES } from '../../lib/employee-roles';
import { forbidden } from '../../lib/errors';

async function staffOrgBrief(db: Db): Promise<StaffOrgBrief> {
  const departments = await db<OrgDepartmentBrief[]>`SELECT key, name, parent_key FROM org_departments ORDER BY sort, key`;
  const people = await db<{ id: number; departmentKey: string; position: string | null }[]>`
    SELECT s.id, o.key AS department_key, s.position
    FROM staff s LEFT JOIN position_catalog pc ON pc.key = s.position
      JOIN org_departments o ON o.key = COALESCE(pc.department, CASE WHEN s.role = 'owner' THEN 'company' END)
    WHERE NOT s.system AND s.role <> ALL(${NOT_EMPLOYEE_ROLES})
    ORDER BY o.sort, o.key, (s.position LIKE '%.lead') DESC NULLS LAST, s.display_name, s.id`;
  return { departments, people: people.map((p) => ({ ...p, position: isPositionKey(p.position) ? positionLabel(p.position) : '' })) };
}

export function registerStaffOrgBriefRoutes(app: FastifyInstance, { sql }: Deps) {
  app.get('/api/oa/staff-org-brief', { preHandler: guard() }, async (req) => {
    if (NOT_EMPLOYEE_ROLES.includes(req.actor.role)) throw forbidden('这个账号不能看员工的部门');
    return staffOrgBrief(sql);
  });
}
