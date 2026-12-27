// 选人部件用的「谁在哪个部门」（店主 2026-12-27，GET /api/oa/staff-org-brief）：谁能取、给什么、不给什么。
import { afterAll, beforeAll, expect } from 'vitest';
import type { StaffOrgBrief } from '../src/shared/oa';
import { test } from './steps';
import { api, hireStaff, setup, type TestContext } from './helpers';

const URL = '/api/oa/staff-org-brief';
let ctx: TestContext;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => ctx.close());

test('选人用的部门与岗位', async ({ step }) => {
  const lead = await hireStaff(ctx, 'brief_front_lead', 'front.lead');
  const staff = await hireStaff(ctx, 'brief_front_staff', 'front.staff');

  await step('普通在职员工就能取；没登录、包房平板这类专用账号不能', async () => {
    expect((await api(ctx.app, staff.cookie, 'GET', URL)).status).toBe(200);
    expect((await api(ctx.app, '', 'GET', URL)).status).toBe(401);
    const [was] = await ctx.sql<{ role: string }[]>`SELECT role FROM staff WHERE id = ${staff.id}`;
    await ctx.sql`UPDATE staff SET role = 'room_terminal' WHERE id = ${staff.id}`;
    expect((await api(ctx.app, staff.cookie, 'GET', URL)).status).toBe(403);
    await ctx.sql`UPDATE staff SET role = ${was!.role} WHERE id = ${staff.id}`;
  });
  await step('部门按上下级给；同部门负责人在前；店主没有岗位的算在公司；只有编号、部门、岗位三样', async () => {
    const body = (await api(ctx.app, lead.cookie, 'GET', URL)).body as StaffOrgBrief;
    expect(body.departments.find((d) => d.key === 'front')).toEqual({ key: 'front', name: '前厅部', parentKey: 'gmo' });
    const of = (id: number) => body.people.findIndex((p) => p.id === id);
    expect(body.people[of(lead.id)]).toEqual({ id: lead.id, departmentKey: 'front', position: expect.stringContaining('前厅') });
    expect(of(lead.id)).toBeLessThan(of(staff.id));
    const [owner] = await ctx.sql<{ id: number; position: string | null }[]>`SELECT id, position FROM staff WHERE role = 'owner' ORDER BY id LIMIT 1`;
    if (!owner!.position) expect(body.people[of(owner!.id)]).toEqual({ id: owner!.id, departmentKey: 'company', position: '' });
    for (const p of body.people) expect(Object.keys(p).sort()).toEqual(['departmentKey', 'id', 'position']);
  });
  await step('停用了的也给（筛历史记录时会选到）；没定岗位的不给', async () => {
    await ctx.sql`UPDATE staff SET active = false WHERE id = ${staff.id}`;
    const ids = async () => ((await api(ctx.app, lead.cookie, 'GET', URL)).body as StaffOrgBrief).people.map((p) => p.id);
    expect(await ids()).toContain(staff.id);
    await ctx.sql`UPDATE staff SET position = NULL WHERE id = ${staff.id}`;
    expect(await ids()).not.toContain(staff.id);
  });
});
