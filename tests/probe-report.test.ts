// 操作与配置探针的汇总（进化线 E18，docs/EVOLUTION.md「探针」一节）：在测试库上跑一次——结构完整、没有会员个人信息、
// 不改任何数据（前后数据指纹一致）；后台接口带上内存那一段，只给看审计的人。
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import { createStaff } from '../src/server/modules/staff';
import { computeFingerprint } from '../src/server/ops/fingerprint';
import { resetOpsMetrics } from '../src/server/ops/probe-metrics';
import { formatProbeReport, probeReport } from '../src/server/ops/probe-report';
import { api, consumeBody, createMember, login, PASSWORD, rechargeBody, setup, type TestContext } from './helpers';

let ctx: TestContext;
const NAME = '欧阳探针';
const PHONE = '13987654321';

beforeAll(async () => {
  ctx = await setup();
  resetOpsMetrics();
  const member = await createMember(ctx, NAME, PHONE);
  expect((await api(ctx.app, ctx.clerk, 'POST', '/api/recharges', rechargeBody(member.id, 50_000))).status).toBeLessThan(300);
  const reverse = async (reason: string) => {
    const c = await api(ctx.app, ctx.clerk, 'POST', '/api/consumptions', consumeBody(member.id, 8_800));
    expect(c.status).toBeLessThan(300);
    const rv = await api(ctx.app, ctx.owner, 'POST', `/api/consumptions/${c.body.consumption.id}/reverse`, { idempotencyKey: randomUUID(), reason });
    expect(rv.status).toBeLessThan(300);
  };
  // 员工手填的原因里夹着会员姓名、手机号、金额：汇总里都不能出现
  await reverse(`其他：${NAME} ${PHONE} 说点错了 退 88 元`);
  await reverse('其他：点错了项目');
  await reverse('顾客取消消费');
  // 同一项设置 7 天内改了 3 次：来回修改
  for (const name of ['探针店一', '探针店二', '探针店三']) expect((await api(ctx.app, ctx.owner, 'PUT', '/api/settings', { storeName: name })).status).toBe(200);
  // 设置接口保存失败一次（4xx）
  expect((await api(ctx.app, ctx.owner, 'PUT', '/api/settings', { maxRechargeCents: -1 })).status).toBeGreaterThanOrEqual(400);
  // 配置档案里的绕路写法与重复项
  await ctx.sql`INSERT INTO ticket_types (name, price_12h, price_24h, note) VALUES ('夜场票', 100, 100, '临时 按小时算'), ('夜场票2', 100, 100, ''), ('夜场票（周末）', 100, 100, ''), ('早场票 9元', 100, 100, ''), ('测试票 勿用', 0, 0, '')`;
  // 去噪三：物料品名里的「手工」、「块/件」规格不报；「元/件」单价照报。电子菜单「保存版面」连存 4 次不算来回修改
  await ctx.sql`INSERT INTO materials (code, name, inventory_unit, purchase_unit, purchase_factor_milli) VALUES
    ('PB01', '手工皂', '块', '箱', 1000), ('PB02', '香皂 3块/件', '件', '箱', 1000), ('PB03', '抹布 2元/条', '条', '包', 1000)`;
  for (let i = 0; i < 4; i++)
    await ctx.sql`INSERT INTO audit_logs (staff_id, action, target_type, target_id, detail)
      VALUES (${ctx.ownerId}, 'emenu_saved', 'emenu_category', '99', ${ctx.sql.json({ summary: `保存电子菜单「探针」的版面：${i + 1} 页` })})`;
  // 确认作废一笔
  await ctx.sql`INSERT INTO op_fences (key, op_type, staff_id) VALUES (${randomUUID()}, 'recharge', ${ctx.clerkId})`;
});
afterAll(async () => {
  await ctx?.close();
});

test('探针汇总（只读）', async ({ step }) => {
  await step('结构完整：撤销按原因与岗位、「其他」手填与常见词、确认作废、来回修改、关着的开关、绕路写法、重复项', async () => {
    const r = await probeReport(ctx.sql, ctx.config, { hours: 24 });
    expect(r.hours).toBe(24);
    expect(r.operations.memory).toBeNull();
    expect(r.operations.friction).toEqual(
      expect.arrayContaining([
        { what: '撤销消费', reason: '其他（手填）', role: 'owner', times: 2 },
        { what: '撤销消费', reason: '顾客取消消费', role: 'owner', times: 1 },
      ]),
    );
    expect(r.operations.otherNotes.times).toBe(2);
    expect(r.operations.otherNotes.words.length).toBeGreaterThan(0);
    expect(r.operations.fences).toContainEqual({ opType: 'recharge', times: 1 });
    expect(r.config.flipFlops).toContainEqual(expect.objectContaining({ action: 'settings_updated', target: '设置 storeName', times: 3 }));
    expect(r.config.changes).toContainEqual({ action: 'settings_updated', times: 3 });
    // 用例基线把以往的开关关着（tests/helpers.ts 的 legacySwitchesOff）
    expect(r.config.switchesOff).toContain('room_rules');
    expect(r.config.workarounds).toEqual(
      expect.arrayContaining([
        { table: '门票', name: '夜场票', words: ['临时', '按…算'] },
        { table: '门票', name: '测试票 勿用', words: ['测试', '勿用'] },
        { table: '门票', name: '早场票 9元', words: ['名字带单价'] },
      ]),
    );
    expect(r.config.workarounds).toContainEqual({ table: '物料', name: '抹布 2元/条', words: ['名字带单价'] });
    expect(r.config.workarounds.map((w) => w.name)).not.toContain('手工皂');
    expect(r.config.workarounds.map((w) => w.name)).not.toContain('香皂 3块/件');
    expect(r.config.flipFlops.map((f) => f.target)).not.toContain('emenu_category #99');
    // 「夜场票（周末）」是带说明的另一种票，不算重名；「夜场票2」带复制痕迹，照报
    expect(r.config.duplicates).toContainEqual({ table: '门票', names: ['夜场票', '夜场票2'] });
    expect(r.config.duplicates.flatMap((d) => d.names)).not.toContain('早场票 9元');
    expect(r.notes.join('')).toContain('命令行看不到');
    expect(formatProbeReport(r)).toContain('■ 配置：7 天内来回修改');
  });
  await step('没有会员个人信息：姓名、手机号、原因里的金额都不出现（文字与 JSON 两种出口）', async () => {
    const r = await probeReport(ctx.sql, ctx.config, { hours: 24 });
    for (const text of [JSON.stringify(r), formatProbeReport(r)]) {
      expect(text).not.toContain(NAME);
      expect(text).not.toContain('欧阳');
      expect(text).not.toContain(PHONE);
      expect(text).not.toContain('5432');
      expect(text).not.toMatch(/退 ?88/);
    }
  });
  await step('不改任何数据：跑报告前后数据指纹一致', async () => {
    const before = await computeFingerprint(ctx.sql);
    await probeReport(ctx.sql, ctx.config, { hours: 24 * 14 });
    await probeReport(ctx.sql, ctx.config, { hours: 1 });
    const after = await computeFingerprint(ctx.sql);
    expect(after.digest).toBe(before.digest);
  });
  await step('后台接口带内存那一段（接口次数、设置保存失败）；只有店主看得了（店员、店长都 403）', async () => {
    const res = await api(ctx.app, ctx.owner, 'GET', '/api/admin/probe-report?hours=24');
    expect(res.status).toBe(200);
    const m = res.body.operations.memory;
    expect(m.totals.requests).toBeGreaterThan(5);
    expect(m.busiest.map((x: { route: string }) => x.route)).toContain('POST /api/consumptions/:id/reverse');
    expect(m.configSaveFailures.some((x: { route: string }) => x.route === 'PUT /api/settings')).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain(PHONE);
    expect((await api(ctx.app, ctx.clerk, 'GET', '/api/admin/probe-report')).status).toBe(403);
    // 店长有「看审计」但只能看自己的店：全实例的汇总不给（PR #491 审查 P1，多店越权）
    await createStaff(ctx.sql, { username: 'probe_mgr', displayName: '店长', role: 'store_manager', password: PASSWORD, mustChangePassword: false });
    const mgr = await login(ctx.app, 'probe_mgr');
    expect((await api(ctx.app, mgr, 'GET', '/api/auth/me')).body.permissions).toContain('audit.read');
    expect((await api(ctx.app, mgr, 'GET', '/api/admin/probe-report')).status).toBe(403);
  });
});
