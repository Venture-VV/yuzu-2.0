// 供应商准入抄送（店主 2026-12-13「同意供应商准入后，能够抄送这个通知给到哪个管理者这个设置」）：
//   · 设置 supplier_admission_cc：要「维护采购规则」才能改；每个人要是在职员工（离职、停用、专用账号、不存在的拒）；最多 10 人、去重；
//   · 供应商真的变成已准入时，在同一个事务里给名单里当时在职的人各发一条站内通知；重提、暂停、没设、离职的不发；
//   · 批量准入每位抄送人只发一条汇总；审计 supplier_admission 记抄送给了谁。

import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import { createStaff } from '../src/server/modules/staff';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';

let ctx: TestContext;
let buyer: string;
let zhang: number;
let li: number;
let gone: number;
let tablet: number;
let seq = 0;

const URL = '/api/inventory/supplier-admission-cc';

const staff = (username: string, displayName: string, role: 'backoffice' | 'tablet' = 'backoffice') =>
  createStaff(ctx.sql, { username, displayName, role, password: PASSWORD, mustChangePassword: false });

beforeAll(async () => {
  ctx = await setup();
  await createStaff(ctx.sql, { username: 'cc-buyer', displayName: '采购小周', role: 'backoffice', duties: ['purchase'], password: PASSWORD, mustChangePassword: false });
  buyer = await login(ctx.app, 'cc-buyer');
  zhang = await staff('cc-zhang', '张总');
  li = await staff('cc-li', '李总');
  gone = await staff('cc-gone', '已离职的王经理');
  tablet = await staff('cc-tablet', '点餐平板', 'tablet');
});
afterAll(async () => ctx?.close());

/** 建一家待准入的供应商；licensed = 一并登记没过期的营业执照（能准入） */
async function supplier(name: string, licensed = true) {
  const code = `CC${String(++seq).padStart(3, '0')}`;
  const s = await api(ctx.app, ctx.owner, 'POST', '/api/inventory/suppliers', { code, name });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  // 新建以后回的是整份供应商列表
  const id = Number(s.body.find((x: { code: string }) => x.code === code).id);
  if (licensed) {
    const l = await api(ctx.app, ctx.owner, 'POST', `/api/inventory/suppliers/${id}/licenses`, { kind: 'business', licenseNo: `BL-${code}`, validUntil: '2099-12-31' });
    expect(l.status, JSON.stringify(l.body)).toBe(201);
  }
  return { id, code, name };
}

const setCc = async (staffIds: number[]) => {
  const r = await api(ctx.app, ctx.owner, 'PUT', URL, { staffIds });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as { staff: { id: number; name: string; active: boolean }[] };
};
const approve = (id: number, note?: string) => api(ctx.app, ctx.owner, 'POST', `/api/inventory/suppliers/${id}/admission`, { action: 'approve', ...(note ? { note } : {}) });
const batch = (ids: number[], note?: string) => api(ctx.app, ctx.owner, 'POST', '/api/inventory/supplier-admissions/batch', { ids, ...(note ? { note } : {}) });

interface Sent {
  staffId: number;
  title: string;
  body: string;
  link: string | null;
  refType: string | null;
  refId: number | null;
}
/** 这个人收到的准入通知（旧的在前） */
const sentTo = async (staffId: number): Promise<Sent[]> =>
  (
    await ctx.sql<Sent[]>`
      SELECT staff_id, title, body, link, ref_type, ref_id FROM oa_notifications
      WHERE staff_id = ${staffId} AND kind = 'system' AND (title LIKE '供应商已准入：%' OR title LIKE '批量准入了%') ORDER BY id`
  ).map((r) => ({ ...r, staffId: Number(r.staffId), refId: r.refId === null ? null : Number(r.refId) }));
const counts = async (...ids: number[]) => Promise.all(ids.map(async (id) => (await sentTo(id)).length));
/** 都标成已读：挂在同一家供应商上没读的通知只留一条，标已读以后「又发了一次」一定多出一行，数得出来 */
const readAll = () => ctx.sql`UPDATE oa_notifications SET read_at = now() WHERE read_at IS NULL`;
const auditOf = async (supplierId: number) =>
  ctx.sql<{ detail: { to: string; cc?: number[]; batch?: number } }[]>`
    SELECT detail FROM audit_logs WHERE action = 'supplier_admission' AND target_id = ${supplierId} ORDER BY id`;

test('供应商准入抄送', async ({ step }) => {
  await step('设置：没有「维护采购规则」的改不了、看得到；不在职、专用账号、不存在的拒；超过 10 人拒；重复的只记一次；保存记审计', async () => {
    expect((await api(ctx.app, buyer, 'PUT', URL, { staffIds: [zhang] })).status).toBe(403);
    expect((await api(ctx.app, null, 'GET', URL)).status).toBe(401);
    const empty = await api(ctx.app, buyer, 'GET', URL);
    expect([empty.status, empty.body]).toEqual([200, { staff: [] }]);

    const missing = await api(ctx.app, ctx.owner, 'PUT', URL, { staffIds: [zhang, 999_999] });
    expect([missing.status, missing.body.error.code]).toEqual([422, 'CC_STAFF_INVALID']);
    const device = await api(ctx.app, ctx.owner, 'PUT', URL, { staffIds: [tablet] });
    expect([device.status, device.body.error.code]).toEqual([422, 'CC_STAFF_INVALID']);
    const off = await staff('cc-off', '停用的赵主管');
    await ctx.sql`UPDATE staff SET active = false WHERE id = ${off}`;
    const inactive = await api(ctx.app, ctx.owner, 'PUT', URL, { staffIds: [zhang, off] });
    expect([inactive.status, inactive.body.error.code]).toEqual([422, 'CC_STAFF_INVALID']);
    expect((await api(ctx.app, ctx.owner, 'PUT', URL, { staffIds: 'zhang' })).status).toBe(400);
    expect((await api(ctx.app, ctx.owner, 'GET', URL)).body).toEqual({ staff: [] });

    // 11 个在职的人：超过 10 人拒；10 个可以
    const many: number[] = [];
    for (let i = 0; i < 11; i++) many.push(await staff(`cc-many-${i}`, `管理者${i}`));
    const over = await api(ctx.app, ctx.owner, 'PUT', URL, { staffIds: many });
    expect(over.status).toBe(400);
    expect(over.body.error.message).toContain('最多 10 个人');
    expect((await setCc(many.slice(0, 10))).staff).toHaveLength(10);

    // 重复的只记一次（去重以后再数人数），照提交的先后排
    const saved = await setCc([li, zhang, li, zhang, li, zhang, li, zhang, li, zhang, li, zhang]);
    expect(saved.staff).toEqual([
      { id: li, name: '李总', active: true },
      { id: zhang, name: '张总', active: true },
    ]);
    const [row] = await ctx.sql<{ value: { staffIds: number[] } }[]>`SELECT value FROM settings WHERE key = 'supplier_admission_cc'`;
    expect(row!.value).toEqual({ staffIds: [li, zhang] });
    const [log] = await ctx.sql<{ detail: { key: string; after: { staffIds: number[] } } }[]>`
      SELECT detail FROM audit_logs WHERE action = 'settings_updated' AND detail->>'key' = 'supplier_admission_cc' ORDER BY id DESC LIMIT 1`;
    expect(log!.detail.after).toEqual({ staffIds: [li, zhang] });
    // 看得到库存的人看得到抄送给谁（只有姓名与在不在职）
    expect((await api(ctx.app, buyer, 'GET', URL)).body).toEqual(saved);
  });
  await step('逐家准入：名单里在职的每人一条、离职的不发；重提不再发；暂停不发；重新准入再发一条并带说明；审计记抄送名单', async () => {
    await setCc([zhang, li, gone]);
    // 设好以后有人离职：名单里标出来，准入时不发给这个人
    await ctx.sql`INSERT INTO staff_profiles (staff_id, status) VALUES (${gone}, 'left') ON CONFLICT (staff_id) DO UPDATE SET status = 'left'`;
    const view = await api(ctx.app, ctx.owner, 'GET', URL);
    expect(view.body.staff.map((p: { id: number; active: boolean }) => [p.id, p.active])).toEqual([
      [zhang, true],
      [li, true],
      [gone, false],
    ]);

    const s = await supplier('澜山香氛耗材商行');
    const before = await counts(zhang, li, gone);
    expect((await approve(s.id)).status).toBe(200);
    expect(await counts(zhang, li, gone)).toEqual([before[0]! + 1, before[1]! + 1, before[2]!]);
    const got = (await sentTo(zhang)).at(-1)!;
    expect(got).toMatchObject({ title: '供应商已准入：澜山香氛耗材商行', link: '/erp/info/suppliers', refType: 'supplier_admission', refId: s.id });
    expect(got.body).toBe(`编码 ${s.code}；准入人：测试店主`);
    expect((await auditOf(s.id)).map((a) => [a.detail.to, a.detail.cc])).toEqual([['approved', [zhang, li]]]);
    // 抄送人在自己的通知列表里看得到
    const zhangCookie = await login(ctx.app, 'cc-zhang');
    const inbox = await api(ctx.app, zhangCookie, 'GET', '/api/oa/notifications?status=unread');
    expect(inbox.body.items.map((n: { title: string }) => n.title)).toContain('供应商已准入：澜山香氛耗材商行');

    // 已经准入的再点一次（重提）：不再发，也不多记审计
    await readAll();
    const after = await counts(zhang, li, gone);
    expect((await approve(s.id)).status).toBe(200);
    expect(await counts(zhang, li, gone)).toEqual(after);
    expect(await auditOf(s.id)).toHaveLength(1);

    // 暂停不发；审计里也不带抄送
    expect((await api(ctx.app, ctx.owner, 'POST', `/api/inventory/suppliers/${s.id}/admission`, { action: 'suspend', note: '抽检不合格' })).status).toBe(200);
    expect(await counts(zhang, li, gone)).toEqual(after);
    expect((await auditOf(s.id)).at(-1)!.detail).not.toHaveProperty('cc');

    // 整改以后重新准入：又是一次「通过」，再发一条，正文带说明
    expect((await approve(s.id, '整改完成')).status).toBe(200);
    expect(await counts(zhang, li, gone)).toEqual([after[0]! + 1, after[1]! + 1, after[2]!]);
    expect((await sentTo(li)).at(-1)!.body).toBe(`编码 ${s.code}；准入人：测试店主；说明：整改完成`);
  });
  await step('没营业执照准入不了的不发；没设抄送人不发；准入人自己在名单里也照发', async () => {
    await setCc([zhang]);
    const bare = await supplier('没执照的小铺', false);
    const before = await counts(zhang, ctx.ownerId);
    expect((await approve(bare.id)).status).toBe(422);
    expect(await counts(zhang, ctx.ownerId)).toEqual(before);

    await setCc([]);
    const quiet = await supplier('云栖茶叶行');
    expect((await approve(quiet.id)).status).toBe(200);
    expect(await counts(zhang, ctx.ownerId)).toEqual(before);
    expect((await auditOf(quiet.id))[0]!.detail.cc).toEqual([]);

    await setCc([ctx.ownerId, zhang]);
    const own = await supplier('松间布草洗涤');
    expect((await approve(own.id)).status).toBe(200);
    expect(await counts(zhang, ctx.ownerId)).toEqual([before[0]! + 1, before[1]! + 1]);
    expect((await sentTo(ctx.ownerId)).at(-1)!.title).toBe('供应商已准入：松间布草洗涤');
  });
  await step('批量准入：每位抄送人只发一条汇总（列前五家、等 N 家），已经准入的、离职的不算；重提不再发；整批被拒不发；只准入一家时发那一家的', async () => {
    // 名单里留着一位设好以后离职的（上一条里离职了；已经离职的设不进去，这里直接写成设置里原来就有）
    await setCc([zhang, li]);
    await ctx.sql`UPDATE settings SET value = ${ctx.sql.json({ staffIds: [zhang, li, gone] })} WHERE key = 'supplier_admission_cc'`;
    expect((await api(ctx.app, ctx.owner, 'PUT', URL, { staffIds: [zhang, li, gone] })).status).toBe(422);
    const six = [];
    for (const n of ['甲记粮油', '乙记调味', '丙记果蔬', '丁记水产', '戊记冻品', '己记酒水']) six.push(await supplier(n));
    const already = await supplier('早就准入的老供应商');
    expect((await approve(already.id)).status).toBe(200);
    await readAll();
    const before = await counts(zhang, li, gone);

    // 有一家没营业执照：整批不写，也不发
    const bare = await supplier('没执照的批发部', false);
    expect((await batch([...six.map((s) => s.id), bare.id])).status).toBe(422);
    expect(await counts(zhang, li, gone)).toEqual(before);

    const done = await batch([...six.map((s) => s.id), already.id], '年度集中准入');
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect([done.body.approved.length, done.body.already.length]).toEqual([6, 1]);
    expect(await counts(zhang, li, gone)).toEqual([before[0]! + 1, before[1]! + 1, before[2]!]);
    const got = (await sentTo(li)).at(-1)!;
    expect(got).toMatchObject({ title: '批量准入了 6 家供应商', link: '/erp/info/suppliers', refType: null, refId: null });
    expect(got.body).toBe(
      `${six
        .slice(0, 5)
        .map((s) => `${s.code}「${s.name}」`)
        .join('、')} 等 6 家；准入人：测试店主；说明：年度集中准入`,
    );
    for (const s of six) expect((await auditOf(s.id))[0]!.detail).toMatchObject({ to: 'approved', batch: 7, cc: [zhang, li] });

    // 重提：没有新准入的，不再发
    const again = await batch(six.map((s) => s.id));
    expect([again.body.approved.length, again.body.already.length]).toEqual([0, 6]);
    expect(await counts(zhang, li, gone)).toEqual([before[0]! + 1, before[1]! + 1, before[2]!]);

    // 一批里只有一家是新准入的：发的是那一家的（挂在这家供应商上）
    const one = await supplier('庚记纸品');
    expect((await batch([one.id, six[0]!.id])).status).toBe(200);
    expect((await sentTo(zhang)).at(-1)!).toMatchObject({ title: '供应商已准入：庚记纸品', refType: 'supplier_admission', refId: one.id });
    expect(await counts(zhang, li, gone)).toEqual([before[0]! + 2, before[1]! + 2, before[2]!]);
  });
});
