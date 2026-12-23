// 万能卡手牌分类、芯片号互斥、全锁柜权限与独立实时操作日志集成测试（店主 2026-12-21）：
//   ① CRUD 与权限控制（新增、编辑、芯片号录入/更换/解绑、停用、软删除及历史留存）；
//   ② 芯片号全局互斥（客人手牌 hand_tags / 手牌导入 / 技师工牌 / 对客按摩权限卡 / 其他万能卡）；
//   ③ 与客人手牌彻底隔离（by-card 返回 found:false + masterTag，看板与发牌绝不包含或误发万能卡）；
//   ④ 开启全部锁柜（男宾普通柜、女宾 VIP 柜、手机柜、其他柜；接模拟柜锁控制器时真实触发开锁；停用万能卡拒开并记失败日志）；
//   ⑤ 硬件柜锁桥实时回调与白名单同步（Bearer 密钥鉴权、幂等防重、长轮询 0.5 秒内唤醒）；
//   ⑥ 发卡器读卡识别万能卡 & 写入万能卡权限记录 card_sync；
//   ⑦ 独立日志游标分页、多条件筛选、CSV 导出、数据库只追加触发器与多门店隔离。

import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import Fastify from 'fastify';
import { afterAll, beforeAll, expect } from 'vitest';
import { test } from './steps';
import { buildApp } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import type { MasterHandTag, MasterTagListView, MasterTagLogsPage, MasterTagOpLookupResult, MasterTagSwipeResult } from '../src/shared/master-tags';
import { api, login, PASSWORD, setup, type TestContext } from './helpers';
import { createStaff } from '../src/server/modules/staff';

let ctx: TestContext;
const BRIDGE_TOKEN = 'yuzu-master-bridge-token-test-32chars!!';

beforeAll(async () => {
  ctx = await setup({ keepDefaultSwitches: true });
});
afterAll(async () => ctx?.close());

test('万能卡手牌分类、芯片号全局互斥、全锁柜开锁与独立实时操作日志', async ({ step }) => {
  let masterId = 0;
  let secondMasterId = 0;
  let guestTagMaleId = 0;
  let guestTagVipId = 0;

  await step('准备普通客人手牌（男宾普通柜、女宾 VIP 柜）与在店来访单', async () => {
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'A', from: 1, to: 2, width: 3, zone: 'male', kind: 'normal' })).status).toBe(200);
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'V', from: 1, to: 1, width: 3, zone: 'female', kind: 'vip', vipLevel: 1 })).status).toBe(200);
    const list = (await api(ctx.app, ctx.owner, 'GET', '/api/frontdesk/tags')).body as { id: number; code: string }[];
    guestTagMaleId = list.find((t) => t.code === 'A001')!.id;
    guestTagVipId = list.find((t) => t.code === 'V001')!.id;
    // A001 发牌在店，验证万能卡开在用锁柜时自动记录来访单快照
    const ci = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', {
      clientKey: randomUUID(),
      guests: [{ tagCode: 'A001', zone: 'male' }],
    });
    expect(ci.status).toBe(201);
  });

  await step('① CRUD 与权限：普通店员不能建改删，店主可新增万能卡并录入芯片号', async () => {
    expect((await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/master-tags', { code: 'M01', name: '未授权' })).status).toBe(403);
    const created = await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/master-tags', {
      code: 'm01',
      name: '前厅值班万能卡',
      cardUid: 'aa:11:bb:22',
      holderStaffId: ctx.ownerId,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({ code: 'M01', cardUid: 'AA11BB22' });
    masterId = created.body.id;

    // 重复编号拒绝
    const dup = await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/master-tags', { code: 'M01', name: '重号' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('MASTER_TAG_CODE_TAKEN');

    // 再建一张无芯片号的万能卡，随后补录芯片号
    const c2 = await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/master-tags', { code: 'M02', name: '备用万能卡' });
    expect(c2.status).toBe(201);
    secondMasterId = c2.body.id;

    const list = (await api(ctx.app, ctx.clerk, 'GET', '/api/frontdesk/master-tags')).body as MasterTagListView;
    expect(list.canManage).toBe(false);
    expect(list.tags.map((t: MasterHandTag) => t.code)).toEqual(['M01', 'M02']);
    expect(list.tags[0]!.holderName).toBeTruthy();
    // PR #938 安全 P1：无「维护手牌池」权限仅返回脱敏芯片号，店长返回完整芯片号
    expect(list.tags[0]!.cardUid).toBe('••••BB22');
    const ownerList = (await api(ctx.app, ctx.owner, 'GET', '/api/frontdesk/master-tags')).body as MasterTagListView;
    expect(ownerList.canManage).toBe(true);
    expect(ownerList.tags[0]!.cardUid).toBe('AA11BB22');

    // 芯片号录入：撞另一张万能卡拒绝，换新芯片号成功
    const collide = await api(ctx.app, ctx.owner, 'PUT', `/api/frontdesk/master-tags/${secondMasterId}/card`, { cardUid: 'AA11BB22' });
    expect(collide.status).toBe(409);
    expect(collide.body.error.code).toBe('MASTER_CARD_BOUND');

    const bound2 = await api(ctx.app, ctx.owner, 'PUT', `/api/frontdesk/master-tags/${secondMasterId}/card`, { cardUid: 'CC33DD44' });
    expect(bound2.status).toBe(200);
    expect(bound2.body.cardUid).toBe('CC33DD44');
  });

  await step('② 芯片号全局互斥：与客人手牌、手牌导入、技师工牌两两互斥', async () => {
    // 万能卡芯片号不能绑到客人手牌
    const toTag = await api(ctx.app, ctx.owner, 'PUT', `/api/frontdesk/tags/${guestTagMaleId}/card`, { cardUid: 'AA11BB22' });
    expect(toTag.status).toBe(409);
    expect(toTag.body.error.code).toBe('CARD_IS_MASTER');

    // 手牌按清单导入遇到万能卡芯片号时，跳过该芯片号并在 blocked 里写明原因
    const imp = await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/import', {
      dryRun: true,
      rows: [{ code: 'A002', zone: 'male', kind: 'normal', vipLevel: null, cardUid: 'AA11BB22' }],
    });
    expect(imp.status).toBe(200);
    expect(imp.body.blocked.some((b: { reason: string }) => b.reason.includes('万能卡 M01'))).toBe(true);

    // 客人手牌已绑芯片号后，不能再录为万能卡芯片号
    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/frontdesk/tags/${guestTagVipId}/card`, { cardUid: '99887766' })).status).toBe(200);
    const fromTag = await api(ctx.app, ctx.owner, 'PUT', `/api/frontdesk/master-tags/${secondMasterId}/card`, { cardUid: '99887766' });
    expect(fromTag.status).toBe(409);
    expect(fromTag.body.error.code).toBe('CARD_IS_TAG');

    // 与技师工牌互斥
    const [tech] = await ctx.sql<{ id: number }[]>`INSERT INTO technicians (store_id, tech_no, name, gender, grade) VALUES (1, '888', '测试技师', 'female', 'standard') RETURNING id`;
    const toTech = await api(ctx.app, ctx.owner, 'PUT', `/api/technicians/${tech!.id}/card`, { uid: 'AA11BB22' });
    expect(toTech.status).toBe(409);
    expect(toTech.body.error.code).toBe('CARD_IS_MASTER');

    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/technicians/${tech!.id}/card`, { uid: '77665544' })).status).toBe(200);
    const fromTech = await api(ctx.app, ctx.owner, 'PUT', `/api/frontdesk/master-tags/${secondMasterId}/card`, { cardUid: '77665544' });
    expect(fromTech.status).toBe(409);
    expect(fromTech.body.error.code).toBe('CARD_IS_TECH');
  });

  await step('③ 与客人手牌彻底隔离：by-card 返回 found:false + masterTag，看板与发牌不包含万能卡', async () => {
    const byCard = await api(ctx.app, ctx.clerk, 'GET', '/api/frontdesk/tags/by-card?uid=AA11BB22');
    expect(byCard.status).toBe(200);
    expect(byCard.body).toEqual({
      found: false,
      cardUid: 'AA11BB22',
      masterTag: { id: masterId, code: 'M01', name: '前厅值班万能卡', active: true },
    });

    const board = (await api(ctx.app, ctx.clerk, 'GET', '/api/frontdesk/board')).body as { tags: { code: string }[] };
    expect(board.tags.some((t) => t.code === 'M01')).toBe(false);

    const checkinMaster = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', {
      clientKey: randomUUID(),
      guests: [{ tagCode: 'M01', zone: 'male' }],
    });
    expect(checkinMaster.status).toBe(422);
    expect(checkinMaster.body.error.code).toBe('TAG_NOT_FOUND');
  });

  await step('④ 万能卡全锁柜权限（衣物柜、VIP 柜、手机柜、其他柜）与停用拒开实时记录', async () => {
    // 1) 普通店员无 cardUid 仅传 masterTagId 远程代开拒绝 403；刷实体卡 cardUid 允许开启在用男宾柜 A001
    expect((await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/master-tags/swipe-open', { masterTagId: masterId, lockerCode: 'A001' })).status).toBe(403);

    const eventKey = randomUUID();
    const openMale = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/master-tags/swipe-open', {
      cardUid: 'AA11BB22',
      lockerCode: 'A001',
      reason: '客人忘带手牌',
      eventKey,
    });
    expect(openMale.status, JSON.stringify(openMale.body)).toBe(200);
    const openMaleBody = openMale.body as MasterTagSwipeResult;
    expect(openMaleBody).toMatchObject({ allowed: true, opened: true, replayed: false });
    expect(openMaleBody.log).toMatchObject({
      masterCode: 'M01',
      eventType: 'locker_swipe_open',
      lockerKind: 'clothes',
      lockerCode: 'A001',
      lockerZone: 'male',
      result: 'ok',
    });
    expect(openMaleBody.log.visitNo).toBeTruthy();

    // 同 eventKey 幂等重放不重复写日志
    const replay = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/master-tags/swipe-open', {
      cardUid: 'AA11BB22',
      lockerCode: 'A001',
      reason: '客人忘带手牌',
      eventKey,
    });
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.log.id).toBe(openMaleBody.log.id);

    // 2) 开启女宾 VIP 柜与手机柜 P003（跨区、跨柜型全权限）
    const openVip = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/master-tags/swipe-open', {
      cardUid: 'AA11BB22',
      lockerCode: 'V001',
      reason: '紧急排查遗留物品',
    });
    expect(openVip.body).toMatchObject({ allowed: true, opened: true, log: { lockerCode: 'V001', lockerZone: 'female', lockerKind: 'clothes' } });

    const openPhone = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/master-tags/swipe-open', {
      cardUid: 'AA11BB22',
      lockerCode: 'P003',
      lockerKind: 'phone',
      reason: '手牌失灵应急',
    });
    expect(openPhone.body).toMatchObject({ allowed: true, opened: true, log: { lockerCode: 'P003', lockerKind: 'phone' } });

    // 已有开柜记录的万能卡不能改编号
    const renameUsed = await api(ctx.app, ctx.owner, 'PUT', `/api/frontdesk/master-tags/${masterId}`, {
      code: 'M99',
      name: '前厅值班万能卡',
      active: true,
    });
    expect(renameUsed.status).toBe(409);
    expect(renameUsed.body.error.code).toBe('MASTER_TAG_HAS_HISTORY');

    // 停用 M02 后再刷 M02：拒绝开锁并实时写入 failed 日志
    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/frontdesk/master-tags/${secondMasterId}`, { name: '备用万能卡', active: false })).status).toBe(200);
    const denied = await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/master-tags/swipe-open', {
      cardUid: 'CC33DD44',
      lockerCode: 'A002',
    });
    expect(denied.status).toBe(200);
    expect(denied.body).toMatchObject({ allowed: false, opened: false, log: { masterCode: 'M02', result: 'failed' } });
  });

  await step('⑤ 模拟柜锁 + 柜锁桥实时回调、白名单同步、发卡器写卡与长轮询 0.5 秒内唤醒', async () => {
    const cfg = loadConfig({
      databaseUrl: ctx.config.databaseUrl,
      env: 'test',
      logLevel: 'silent',
      integrations: { mock: true, liveConfigured: [] },
      lockers: {
        driver: 'mock',
        bridgeUrl: null,
        bridgeToken: BRIDGE_TOKEN,
        capabilities: ['open', 'doors', 'card', 'select'],
        autoRelease: false,
        storeId: 1,
      },
    });
    const hwApp = await buildApp(ctx.sql, cfg);
    try {
      const ownerCookie = await login(hwApp, 'owner');
      const clerkHwCookie = await login(hwApp, 'clerk');

      // PR #938 安全 P1：接联网柜锁控制器时，普通店员即使提交有效 cardUid 也不得经浏览器触发硬件开柜（衣物柜/手机柜均 403）
      expect((await api(hwApp, clerkHwCookie, 'POST', '/api/frontdesk/master-tags/swipe-open', { cardUid: 'AA11BB22', lockerCode: 'A001', lockerKind: 'clothes' })).status).toBe(403);
      expect((await api(hwApp, clerkHwCookie, 'POST', '/api/frontdesk/master-tags/swipe-open', { cardUid: 'AA11BB22', lockerCode: 'P001', lockerKind: 'phone' })).status).toBe(403);

      // 柜锁桥未带密钥 / 错密钥返回 401
      expect((await hwApp.inject({ method: 'GET', url: '/api/lockers/bridge/master-cards' })).statusCode).toBe(401);
      expect(
        (await hwApp.inject({ method: 'POST', url: '/api/lockers/bridge/master-swipe', headers: { authorization: 'Bearer wrong' }, payload: { cardUid: 'AA11BB22', lockerCode: 'A002' } })).statusCode,
      ).toBe(401);

      // 白名单只返回在用且录了芯片号的万能卡（不含已停用的 M02）
      const wl = await hwApp.inject({ method: 'GET', url: '/api/lockers/bridge/master-cards', headers: { authorization: `Bearer ${BRIDGE_TOKEN}` } });
      expect(wl.statusCode).toBe(200);
      expect(wl.json().cards.map((c: { code: string }) => c.code)).toEqual(['M01']);

      // 记录当前最新日志编号，并发挂起长轮询 /logs/live，随后由硬件桥推送刷卡事件，验证瞬间唤醒
      const beforePage = (await api(hwApp, ownerCookie, 'GET', '/api/frontdesk/master-tags/logs')).body as MasterTagLogsPage;
      const livePromise = api(hwApp, ownerCookie, 'GET', `/api/frontdesk/master-tags/logs/live?sinceId=${beforePage.latestId}&timeoutMs=5000`);
      await new Promise((r) => setTimeout(r, 40));

      const bridgeKey = randomUUID();
      const t0 = Date.now();
      const push = await hwApp.inject({
        method: 'POST',
        url: '/api/lockers/bridge/master-swipe',
        headers: { authorization: `Bearer ${BRIDGE_TOKEN}` },
        payload: { cardUid: 'AA11BB22', lockerCode: 'A002', deviceId: 'LOCK-BOARD-01', eventKey: bridgeKey },
      });
      expect(push.statusCode).toBe(200);
      expect(push.json()).toMatchObject({ allowed: true, opened: true, replayed: false, log: { source: 'bridge', lockerCode: 'A002' } });

      const liveRes = await livePromise;
      expect(liveRes.status).toBe(200);
      expect(liveRes.body.changed).toBe(true);
      expect(liveRes.body.latestId).toBe(push.json().log.id);
      expect(Date.now() - t0).toBeLessThan(1500);

      // 柜锁桥重复推送同一 eventKey 幂等去重
      const pushAgain = await hwApp.inject({
        method: 'POST',
        url: '/api/lockers/bridge/master-swipe',
        headers: { authorization: `Bearer ${BRIDGE_TOKEN}` },
        payload: { cardUid: 'AA11BB22', lockerCode: 'A002', deviceId: 'LOCK-BOARD-01', eventKey: bridgeKey },
      });
      expect(pushAgain.json().replayed).toBe(true);
      expect(pushAgain.json().log.id).toBe(push.json().log.id);

      // 模拟柜锁下前台刷开手机柜 P001 真实走 mock 控制器
      const mockOpen = await api(hwApp, ownerCookie, 'POST', '/api/frontdesk/master-tags/swipe-open', {
        cardUid: 'AA11BB22',
        lockerCode: 'P001',
        lockerKind: 'phone',
        reason: '模拟手机柜开锁',
      });
      expect(mockOpen.body).toMatchObject({ allowed: true, opened: true, log: { source: 'mock', lockerCode: 'P001', lockerKind: 'phone' } });

      // 发卡器写万能卡权限（模拟发卡器默认芯片号 04A1B2C3）：先给 M01 换绑 04A1B2C3 以便发卡器读卡识别
      expect((await api(hwApp, ownerCookie, 'PUT', `/api/frontdesk/master-tags/${masterId}/card`, { cardUid: '04A1B2C3' })).status).toBe(200);
      const readRes = await api(hwApp, ownerCookie, 'POST', '/api/lockers/card/read', {});
      expect(readRes.body).toMatchObject({ ok: true, uid: '04A1B2C3', masterTag: { id: masterId, code: 'M01' } });
      const writeRes = await api(hwApp, ownerCookie, 'POST', `/api/lockers/master-tags/${masterId}/card/write`, {
        uid: '04A1B2C3',
        reason: '初始化万能卡全锁柜权限',
      });
      expect(writeRes.status).toBe(200);
      expect(writeRes.body).toMatchObject({ ok: true, code: 'M01' });
      // 换回 AA11BB22
      expect((await api(hwApp, ownerCookie, 'PUT', `/api/frontdesk/master-tags/${masterId}/card`, { cardUid: 'AA11BB22' })).status).toBe(200);
    } finally {
      await hwApp.close();
    }
  });

  await step('⑥ 独立日志游标分页、筛选、CSV 导出、只追加触发器、软删除释放芯片与多门店隔离', async () => {
    const p1 = (await api(ctx.app, ctx.owner, 'GET', '/api/frontdesk/master-tags/logs?category=open&limit=2')).body as MasterTagLogsPage;
    expect(p1.items).toHaveLength(2);
    expect(p1.nextCursor).toBeTruthy();
    expect(p1.todayOpenCount).toBeGreaterThanOrEqual(4);

    const p2 = (await api(ctx.app, ctx.owner, 'GET', `/api/frontdesk/master-tags/logs?category=open&limit=2&before=${p1.nextCursor}`)).body as MasterTagLogsPage;
    expect(p2.items.length).toBeGreaterThan(0);
    expect(p2.items[0]!.id).toBeLessThan(p1.items.at(-1)!.id);

    const byLocker = (await api(ctx.app, ctx.owner, 'GET', '/api/frontdesk/master-tags/logs?lockerCode=V001')).body as MasterTagLogsPage;
    expect(byLocker.items.every((x) => x.lockerCode === 'V001')).toBe(true);

    // CSV 导出（店员拒绝 403，店主成功）
    expect((await api(ctx.app, ctx.clerk, 'GET', '/api/frontdesk/master-tags/logs.csv')).status).toBe(403);
    const csvRes = await ctx.app.inject({ method: 'GET', url: '/api/frontdesk/master-tags/logs.csv', headers: { cookie: ctx.owner } });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.body).toContain('万能卡编号');
    expect(csvRes.body).toContain('M01');

    // 数据库保护触发器：master_tag_logs 禁止 UPDATE / DELETE；master_hand_tags 禁止物理 DELETE
    await expect(ctx.sql`UPDATE master_tag_logs SET reason = '篡改' WHERE id = ${p1.items[0]!.id}`).rejects.toThrow();
    await expect(ctx.sql`DELETE FROM master_tag_logs WHERE id = ${p1.items[0]!.id}`).rejects.toThrow();
    await expect(ctx.sql`DELETE FROM master_hand_tags WHERE id = ${secondMasterId}`).rejects.toThrow();

    // 软删除 M02 后：释放芯片号 CC33DD44，M02 移入 deleted 列表，原日志仍在
    expect((await api(ctx.app, ctx.owner, 'POST', `/api/frontdesk/master-tags/${secondMasterId}/delete`)).status).toBe(200);
    const afterDel = (await api(ctx.app, ctx.owner, 'GET', '/api/frontdesk/master-tags')).body as MasterTagListView;
    expect(afterDel.tags.some((t) => t.id === secondMasterId)).toBe(false);
    expect(afterDel.deleted.some((t) => t.id === secondMasterId)).toBe(true);
    // 已释放的芯片号 CC33DD44 可以重新绑到普通手牌
    expect((await api(ctx.app, ctx.owner, 'PUT', `/api/frontdesk/tags/${guestTagMaleId}/card`, { cardUid: 'CC33DD44' })).status).toBe(200);

    // 非管理员查日志时芯片号与 reason/detail 中的明文 UID 均已脱敏
    const clerkLogs = (await api(ctx.app, ctx.clerk, 'GET', '/api/frontdesk/master-tags/logs?limit=50')).body as MasterTagLogsPage;
    for (const item of clerkLogs.items) {
      expect(item.cardUid).not.toBe('AA11BB22');
      expect(item.cardUid).not.toBe('CC33DD44');
      expect(item.reason).not.toContain('AA11BB22');
      expect(item.reason).not.toContain('CC33DD44');
      expect(JSON.stringify(item.detail)).not.toContain('AA11BB22');
      expect(JSON.stringify(item.detail)).not.toContain('CC33DD44');
    }

    // 多门店隔离：乙店看不到甲店的万能卡与日志；甲店建/改万能卡时不能选仅属乙店的员工当保管人
    const [b] = await ctx.sql<{ id: number }[]>`INSERT INTO stores (code, name, entity_id) VALUES ('MT2', '万能卡乙店', 1) RETURNING id`;
    const bStaff = await createStaff(ctx.sql, { username: 'mt2clerk', displayName: '乙店员工', role: 'clerk', password: PASSWORD, mustChangePassword: false });
    await ctx.sql`INSERT INTO staff_stores (staff_id, store_id) VALUES (${bStaff}, ${b!.id})`;
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/master-tags', { code: 'M98', name: '跨店保管人', holderStaffId: bStaff })).status).toBe(400);
    const bCookie = await login(ctx.app, 'mt2clerk');
    const bList = (await api(ctx.app, bCookie, 'GET', '/api/frontdesk/master-tags')).body as MasterTagListView;
    const bLogs = (await api(ctx.app, bCookie, 'GET', '/api/frontdesk/master-tags/logs')).body as MasterTagLogsPage;
    expect(bList.tags).toHaveLength(0);
    expect(bLogs.items).toHaveLength(0);
  });

  await step('⑦ PR #938 审查 P1 回归：写卡防陈旧 UID/停用与并发换绑锁、联网开柜并发同 eventKey 防双开与崩溃残留不重开', async () => {
    // 启一个可控延迟的假柜锁桥，精准制造硬件调用在途窗口
    let openCalls = 0;
    let writeMasterCalls = 0;
    let pauseOpen: (() => void) | null = null;
    let openEntered: (() => void) | null = null;
    let pauseWrite: (() => void) | null = null;
    let writeEntered: (() => void) | null = null;

    const bridge = Fastify({ logger: false });
    bridge.post('/open', async (req) => {
      openCalls += 1;
      const body = req.body as { code: string };
      if (openEntered) {
        const enter = openEntered;
        openEntered = null;
        enter();
        await new Promise<void>((resolve) => {
          pauseOpen = resolve;
        });
      }
      return { code: body.code, opened: true, uncertain: false, message: '可控假桥已开' };
    });
    bridge.post('/card/write-master', async (req) => {
      writeMasterCalls += 1;
      const body = req.body as { code: string; uid: string };
      if (writeEntered) {
        const enter = writeEntered;
        writeEntered = null;
        enter();
        await new Promise<void>((resolve) => {
          pauseWrite = resolve;
        });
      }
      return { ok: true, uncertain: false, uid: body.uid, message: `已写万能卡 ${body.code}` };
    });
    await bridge.listen({ host: '127.0.0.1', port: 0 });
    const bridgeUrl = `http://127.0.0.1:${(bridge.server.address() as AddressInfo).port}`;

    const cfg = loadConfig({
      databaseUrl: ctx.config.databaseUrl,
      env: 'test',
      logLevel: 'silent',
      integrations: { mock: true, liveConfigured: [] },
      lockers: {
        driver: 'http',
        bridgeUrl,
        bridgeToken: BRIDGE_TOKEN,
        capabilities: ['open', 'doors', 'card', 'select'],
        autoRelease: false,
        storeId: 1,
      },
    });
    const hwApp = await buildApp(ctx.sql, cfg);
    try {
      const ownerCookie = await login(hwApp, 'owner');
      const clerkCookie = await login(hwApp, 'clerk');

      // A. 写发卡器：拒绝陈旧/不匹配 UID 与停用万能卡（硬件调用次数为 0）
      const staleUid = await api(hwApp, ownerCookie, 'POST', `/api/lockers/master-tags/${masterId}/card/write`, {
        uid: 'DEAD9999',
        reason: '陈旧芯片号尝试写入 ALL',
      });
      expect(staleUid.status).toBe(409);
      expect(staleUid.body.error.code).toBe('MASTER_TAG_UID_CHANGED');
      expect(writeMasterCalls).toBe(0);

      // 临时停用 M01 后尝试写发卡器 → 409 MASTER_TAG_INACTIVE，硬件不调用；随后恢复在用
      expect((await api(hwApp, ownerCookie, 'PUT', `/api/frontdesk/master-tags/${masterId}`, { name: '前厅值班万能卡', active: false })).status).toBe(200);
      const inactiveWrite = await api(hwApp, ownerCookie, 'POST', `/api/lockers/master-tags/${masterId}/card/write`, {
        uid: 'AA11BB22',
        reason: '停用万能卡写卡',
      });
      expect(inactiveWrite.status).toBe(409);
      expect(inactiveWrite.body.error.code).toBe('MASTER_TAG_INACTIVE');
      expect(writeMasterCalls).toBe(0);
      expect((await api(hwApp, ownerCookie, 'PUT', `/api/frontdesk/master-tags/${masterId}`, { name: '前厅值班万能卡', active: true })).status).toBe(200);

      // B. 写发卡器在途时，并发换绑芯片号 / 停用 / 删除均被非阻塞锁立即拒绝 409 MASTER_CARD_SYNCING
      const writeEnteredP = new Promise<void>((r) => {
        writeEntered = r;
      });
      const writeInFlight = api(hwApp, ownerCookie, 'POST', `/api/lockers/master-tags/${masterId}/card/write`, {
        uid: 'AA11BB22',
        reason: '并发写卡锁定测试',
      });
      await writeEnteredP;
      const rebindDuringWrite = await api(hwApp, ownerCookie, 'PUT', `/api/frontdesk/master-tags/${masterId}/card`, { cardUid: 'FF00EE11' });
      expect(rebindDuringWrite.status).toBe(409);
      expect(rebindDuringWrite.body.error.code).toBe('MASTER_CARD_SYNCING');
      const deactivateDuringWrite = await api(hwApp, ownerCookie, 'PUT', `/api/frontdesk/master-tags/${masterId}`, { name: '前厅值班万能卡', active: false });
      expect(deactivateDuringWrite.status).toBe(409);
      expect(deactivateDuringWrite.body.error.code).toBe('MASTER_CARD_SYNCING');
      const deleteDuringWrite = await api(hwApp, ownerCookie, 'POST', `/api/frontdesk/master-tags/${masterId}/delete`);
      expect(deleteDuringWrite.status).toBe(409);
      expect(deleteDuringWrite.body.error.code).toBe('MASTER_CARD_SYNCING');

      pauseWrite!();
      const writeDone = await writeInFlight;
      expect(writeDone.status).toBe(200);
      expect(writeMasterCalls).toBe(1);

      // C. 联网刷开并发同 eventKey：硬件仅调用 1 次，重叠请求 409 MASTER_OPEN_IN_PROGRESS，/ops/:eventKey 在途返 in_progress、完结返 settled
      const openKey = randomUUID();
      const beforeLogs = (await api(hwApp, ownerCookie, 'GET', '/api/frontdesk/master-tags/logs?category=open')).body as MasterTagLogsPage;
      const openEnteredP = new Promise<void>((r) => {
        openEntered = r;
      });
      const openInFlight = api(hwApp, ownerCookie, 'POST', '/api/frontdesk/master-tags/swipe-open', {
        cardUid: 'AA11BB22',
        lockerCode: 'A001',
        lockerKind: 'clothes',
        reason: '并发防双开验证',
        eventKey: openKey,
      });
      await openEnteredP;

      const overlap = await api(hwApp, ownerCookie, 'POST', '/api/frontdesk/master-tags/swipe-open', {
        cardUid: 'AA11BB22',
        lockerCode: 'A001',
        lockerKind: 'clothes',
        reason: '并发防双开验证',
        eventKey: openKey,
      });
      expect(overlap.status).toBe(409);
      expect(overlap.body.error.code).toBe('MASTER_OPEN_IN_PROGRESS');

      const lookInFlight = (await api(hwApp, clerkCookie, 'GET', `/api/frontdesk/master-tags/ops/${openKey}`)).body as MasterTagOpLookupResult;
      expect(lookInFlight).toMatchObject({ found: true, state: 'in_progress' });

      pauseOpen!();
      const openDone = await openInFlight;
      expect(openDone.status, JSON.stringify(openDone.body)).toBe(200);
      expect(openDone.body).toMatchObject({ allowed: true, opened: true, replayed: false });
      expect(openCalls).toBe(1);

      // 原样重提（即便改由 masterTagId + source:'web' 刷新后重提）命中同一 requestHash 且不再调用硬件
      const replayDone = await api(hwApp, ownerCookie, 'POST', '/api/frontdesk/master-tags/swipe-open', {
        masterTagId: masterId,
        lockerCode: 'A001',
        lockerKind: 'clothes',
        source: 'web',
        reason: '并发防双开验证',
        eventKey: openKey,
      });
      expect(replayDone.status).toBe(200);
      expect(replayDone.body).toMatchObject({ opened: true, replayed: true, log: { id: openDone.body.log.id } });
      expect(openCalls).toBe(1);

      // 同 eventKey 换不同柜号重提 → 409 IDEMPOTENCY_CONFLICT，不调用硬件
      const mismatch = await api(hwApp, ownerCookie, 'POST', '/api/frontdesk/master-tags/swipe-open', {
        cardUid: 'AA11BB22',
        lockerCode: 'V001',
        lockerKind: 'clothes',
        reason: '并发防双开验证',
        eventKey: openKey,
      });
      expect(mismatch.status).toBe(409);
      expect(mismatch.body.error.code).toBe('IDEMPOTENCY_CONFLICT');
      expect(openCalls).toBe(1);

      // /ops/:eventKey 查回已结案且非管理员芯片号脱敏；独立日志仅展示最终 settled 一条，todayOpenCount 只增 1
      const lookSettled = (await api(hwApp, clerkCookie, 'GET', `/api/frontdesk/master-tags/ops/${openKey}`)).body as MasterTagOpLookupResult;
      expect(lookSettled).toMatchObject({ found: true, state: 'settled', result: { opened: true, log: { cardUid: '••••BB22' } } });
      const afterLogs = (await api(hwApp, ownerCookie, 'GET', '/api/frontdesk/master-tags/logs?category=open')).body as MasterTagLogsPage;
      expect(afterLogs.todayOpenCount).toBe(beforeLogs.todayOpenCount + 1);
      expect(afterLogs.items.filter((x) => x.reason === '并发防双开验证')).toHaveLength(1);

      // D. 模拟 Phase 1 占位已落库但 Phase 2 未完成（进程崩溃/落库失败）：重放返回 uncertain 且绝不二次开柜，日志可见
      const stuckKey = randomUUID();
      await ctx.sql`
        INSERT INTO master_tag_logs (
          store_id, master_tag_id, master_code, master_name, card_uid, event_type,
          locker_kind, locker_code, source, result, reason, operator_id, holder_name, event_key, business_date, detail
        ) VALUES (
          1, ${masterId}, 'M01', '前厅值班万能卡', 'AA11BB22', 'locker_swipe_open',
          'clothes', 'A002', 'reader', 'uncertain', '模拟崩溃残留', ${ctx.ownerId}, '', ${stuckKey},
          (SELECT business_date FROM master_tag_logs WHERE store_id = 1 ORDER BY id DESC LIMIT 1),
          ${ctx.sql.json({ phase: 'pending', hwMessage: '已向柜锁下发开锁指令，结果待确认' } as never)}
        )`;
      const stuckReplay = await api(hwApp, ownerCookie, 'POST', '/api/frontdesk/master-tags/swipe-open', {
        cardUid: 'AA11BB22',
        lockerCode: 'A002',
        lockerKind: 'clothes',
        reason: '模拟崩溃残留',
        eventKey: stuckKey,
      });
      expect(stuckReplay.status).toBe(200);
      expect(stuckReplay.body).toMatchObject({ allowed: true, opened: false, uncertain: true, replayed: true });
      expect(openCalls).toBe(1);
      const lookStuck = (await api(hwApp, ownerCookie, 'GET', `/api/frontdesk/master-tags/ops/${stuckKey}`)).body as MasterTagOpLookupResult;
      expect(lookStuck).toMatchObject({ found: true, state: 'uncertain' });
      const logsWithStuck = (await api(hwApp, ownerCookie, 'GET', '/api/frontdesk/master-tags/logs?category=open')).body as MasterTagLogsPage;
      expect(logsWithStuck.items.some((x) => x.reason === '模拟崩溃残留' && x.result === 'uncertain')).toBe(true);
    } finally {
      await hwApp.close();
      await bridge.close();
    }
  });
});
