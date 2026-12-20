// 差评公示实时同步、整改回执与系统版本更新实时同步（员工小程序 1.19.0）单元测试。

import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { CsMe, CsPendingAlert, CsReviewRow } from '../../src/shared/cs-reviews';
import {
  CS_ALERT_POLL_MS,
  applyCsMeSnapshot,
  clearCsAlertsOnClosed,
  computeAlignedDelay,
  confirmCsAlert,
  csServerNowMs,
  currentCsAlertState,
  isCsAlertBlockedRoute,
  resetCsAlertForTest,
  syncCsAlerts,
  watchCsAlert,
  watchCsRectifyFocus,
} from '../src/utils/cs-alert';
import { saveToken } from '../src/utils/api';
import { buildCsReplyOp, clearCsMediaCache, csDeptNames, csDeptTrackSummary, csMessageStatus, filterCsRows, loadCsList, signCsImages } from '../src/utils/cs-reviews';
import { entryGroups } from '../src/utils/entries';
import { pageOfLink } from '../src/utils/links';
import { updateMe } from '../src/utils/session';
import { todoRows } from '../src/utils/today';
import { buildSignature, checkMiniProgramUpdate, displayAppVersion, resetVersionStateForTest, syncServerBuild, watchBuild } from '../src/utils/version';
import { installFakeWx } from './fake-wx';

describe('差评公示：入口、跳转、待办与筛选', () => {
  it('工作台「功能模块」包含差评公示入口，可用关键词搜索', () => {
    const groups = entryGroups(['csReviewsHub']);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.entries[0]).toMatchObject({ key: 'csReviewsHub', label: '差评公示', icon: 'csReviews', page: '/pages/cs-board/index' });
    expect(entryGroups(['csReviewsHub'], '整改').flatMap((g) => g.entries.map((e) => e.key))).toEqual(['csReviewsHub']);
    expect(entryGroups([], '差评')).toEqual([]);
  });

  it('站内通知路由：WCP 后台评查与公示链接均可直达小程序详情或公示栏', () => {
    expect(pageOfLink('/crm/cs-board?review=42')).toBe('/pages/cs-review/index?id=42');
    expect(pageOfLink('/admin/cs-reviews/review?review=42')).toBe('/pages/cs-review/index?id=42');
    expect(pageOfLink('/crm/cs-reviews/review?review=9')).toBe('/pages/cs-review/index?id=9');
    expect(pageOfLink('/crm/cs-board')).toBe('/pages/cs-board/index');
    expect(pageOfLink('/admin/cs-reviews')).toBe('/pages/cs-board/index');
  });

  it('首页紧急待办：部门负责人有待整改回复差评时排在紧急待办并直达筛选页', () => {
    const rows = todoRows({
      pendingPunchAt: null,
      approvalsTodo: 0,
      ccUnread: 0,
      missedPunch: false,
      unsignedPayslips: [],
      csPendingReply: 2,
    });
    expect(rows).toEqual([
      {
        key: 'csReply',
        icon: 'csReviews',
        text: '2 条本部门差评待你整改回复',
        sub: '回复后自动更改消息状态并回传复核',
        page: '/pages/cs-board/index?scope=mine&only=pending',
        urgent: true,
      },
    ]);
  });

  it('消息状态徽章、多部门展示、多部门筛选与幂等整改回复单构造', () => {
    const base = {
      id: 10,
      deptKey: 'front',
      deptName: '前厅部、出品部',
      departments: [
        { key: 'front', name: '前厅部' },
        { key: 'kitchen', name: '出品部' },
      ],
      status: 'checking',
      needsReply: true,
      replyOverdue: false,
      replyToCheck: false,
      overdue: false,
    } as unknown as CsReviewRow;
    expect(csDeptNames(base)).toBe('前厅部、出品部');
    expect(csMessageStatus(base)).toEqual({ label: '待整改回复', tone: 'warn' });
    expect(csMessageStatus({ ...base, replyOverdue: true })).toEqual({ label: '超时未回复', tone: 'danger' });
    expect(csMessageStatus({ ...base, needsReply: false, replyToCheck: true })).toEqual({ label: '已回复 · 待复核', tone: 'info' });
    expect(csMessageStatus({ ...base, status: 'closed', needsReply: false })).toEqual({ label: '已闭环', tone: 'success' });

    const other = { ...base, id: 11, deptKey: 'eng', deptName: '工程部', departments: [{ key: 'eng', name: '工程部' }], needsReply: false } as unknown as CsReviewRow;
    expect(filterCsRows([base, other], { mineDepts: ['kitchen'], onlyMine: true, onlyPendingReply: true }).map((r) => r.id)).toEqual([10]);

    const op = buildCsReplyOp(7, 10, '  已完成整改培训  ', '2026-12-20', [101]);
    expect(op).toMatchObject({
      staffId: 7,
      kind: 'cs_review_reply',
      ref: 10,
      path: '/cs-reviews/10/reply',
      body: { note: '已完成整改培训', planDate: '2026-12-20', imageIds: [101] },
    });
    expect(typeof op.key).toBe('string');
    expect(op.key.length).toBeGreaterThan(10);

    // 多部门部分回复与当前负责人待办状态区分
    expect(csMessageStatus({ ...base, myNeedsReply: true, needsReply: true, replyToCheck: true })).toEqual({ label: '待你整改回复', tone: 'warn' });
    expect(csMessageStatus({ ...base, myNeedsReply: false, needsReply: true, replyToCheck: true })).toEqual({ label: '部分已回复 · 待整改', tone: 'warn' });
    expect(
      csDeptTrackSummary({
        deptTracks: [
          { deptKey: 'front', deptName: '前厅部', headId: 1, headName: '张主管', hasHead: true, readAt: '2026-12-20T01:00:00Z', repliedAt: '2026-12-20T01:10:00Z', repliedByName: '张主管' },
          { deptKey: 'kitchen', deptName: '出品部', headId: 2, headName: '李主管', hasHead: true, readAt: null, repliedAt: null, repliedByName: null },
        ],
        headCcs: [],
        headCc: null,
      }),
    ).toBe('多部门留痕 · 查看 1/2 · 整改 1/2');
  });

  it('服务端筛选参数拼装（mine/onlyPendingReply/depts）与图片签名 7 分钟缓存复用', async () => {
    const fake = installFakeWx();
    clearCsMediaCache();
    saveToken('tok-list', 7);
    fake.reply({ status: 200, data: { items: [], nextCursor: null } });
    await loadCsList({ mine: true, onlyPendingReply: true, status: 'open', limit: 50 });
    expect(fake.sent[0]!.url).toContain('/cs-reviews?limit=50&mine=1&onlyPendingReply=1&status=open');

    // 图片签名复用缓存：第二次 20 秒轮询不重复打 /media
    fake.reply(
      { status: 200, data: { url: '/api/staffmp/media/t1' } },
      { status: 200, data: { url: '/api/staffmp/media/f1' } },
    );
    const first = await signCsImages([{ id: 501, url: '/api/oa/attachments/501', thumbUrl: '/api/oa/attachments/501/thumb' }]);
    const second = await signCsImages([{ id: 501, url: '/api/oa/attachments/501', thumbUrl: '/api/oa/attachments/501/thumb' }]);
    expect(first).toEqual(second);
    expect(fake.sent.filter((r) => r.url.endsWith('/media'))).toHaveLength(2);
    clearCsMediaCache();
  });
});

describe('差评跨页/当页强制提醒与零漂移同步（cs-alert.ts）', () => {
  const makeMe = (id: number) => ({
    staff: { id, username: `lead_${id}`, displayName: `主管${id}`, empNo: 'E01', role: 'clerk', position: 'front.lead', positionName: '前厅负责人' },
    store: { id: 1, name: '汤崎总店', code: 'TQ01' },
    entries: ['today', 'csReviewsHub'],
    mustChangePassword: false,
    needsPosition: false,
    build: { version: '8.5.134', commit: 'abc1234', instance: 'test' },
  });

  const makeAlert = (reviewId: number, sendId: number, myDeptNames = '出品部'): CsPendingAlert => ({
    reviewId,
    sendId,
    deptNames: '前厅部、出品部',
    myDeptNames,
    excerpt: '客人反映出品偏凉，需要立即核查整改',
    occurredOn: '2026-12-20',
    createdAt: '2026-12-20T08:00:00.000Z',
    kind: 'submit',
  });

  it('单调锚点漂移补偿：连续 1000 个周期抖动耗时下累计漂移严格为 0ms（< 0.5ms）', () => {
    const anchor = 1000;
    for (let k = 0; k < 1000; k++) {
      // 模拟每次渲染/回调耗时 0.3ms ~ 18.7ms 的随机抖动
      const jitter = ((k * 73) % 190) / 10;
      const now = anchor + k * CS_ALERT_POLL_MS + jitter;
      const { delayMs, nextTick } = computeAlignedDelay(anchor, now, CS_ALERT_POLL_MS);
      const scheduledAt = now + delayMs;
      const theoretical = anchor + (k + 1) * CS_ALERT_POLL_MS;
      expect(nextTick).toBe(k + 1);
      expect(Math.abs(scheduledAt - theoretical)).toBeLessThan(0.5);
    }
  });

  it('跨页首帧 0ms 同步恢复、强制确认留痕（「我已知晓」/「立即整改」）、失败不放行与陈旧回包屏障', async () => {
    const fake = installFakeWx();
    resetCsAlertForTest();
    const vibrated = vi.fn();
    const navCalls: string[] = [];
    (globalThis as unknown as { wx: Record<string, unknown> }).wx.vibrateLong = vibrated;
    (globalThis as unknown as { wx: Record<string, unknown> }).wx.navigateTo = (o: { url: string }) => {
      navCalls.push(o.url);
    };
    (globalThis as unknown as { getCurrentPages?: () => { route: string; data?: Record<string, unknown> }[] }).getCurrentPages = () => [{ route: 'pages/workbench/index' }];

    saveToken('tok-alert', 88);
    updateMe(makeMe(88) as never);

    expect(isCsAlertBlockedRoute('pages/login/index')).toBe(true);
    expect(isCsAlertBlockedRoute('pages/workbench/index')).toBe(false);

    const a1 = makeAlert(101, 201, '前厅部');
    const a2 = makeAlert(102, 202, '前厅部');
    const serverIso = new Date(Date.now() + 2500).toISOString();
    const csMePayload: CsMe = {
      deptKey: 'front',
      deptName: '前厅部',
      headOf: ['front'],
      canManage: false,
      enabled: true,
      pendingReplyCount: 2,
      unreadNoticeCount: 2,
      pendingAlerts: [a1, a2],
      serverNow: serverIso,
    };

    const states: number[] = [];
    const off = watchCsAlert((s) => states.push(s.total));

    // 首次同步：弹窗激活并只振动 1 次；服务端权威时钟偏移对齐
    fake.reply({ status: 200, data: csMePayload });
    const synced = await syncCsAlerts(true);
    expect(synced.active?.reviewId).toBe(101);
    expect(synced.total).toBe(2);
    expect(vibrated).toHaveBeenCalledTimes(1);
    expect(Math.abs(csServerNowMs() - Date.parse(serverIso))).toBeLessThan(200);

    // 模拟刷新页面/跨页冷挂载：重置内存态但保留本地缓存，首帧同步读取 0ms 直接命中弹窗
    resetCsAlertForTest();
    const restored = currentCsAlertState();
    expect(restored.active?.reviewId).toBe(101);
    expect(restored.total).toBe(2);

    // 网络失败确认「我已知晓」：必须留在弹窗并报错，绝不跳过留痕放行
    fake.reply({ status: 500, data: { error: { code: 'ERR', message: '网络抖动' } } });
    expect(await confirmCsAlert('ack')).toBe(false);
    expect(currentCsAlertState().active?.reviewId).toBe(101);
    expect(currentCsAlertState().error).toContain('网络抖动');

    // 重试确认「我已知晓」成功：落库留痕 action=ack 并切到队列下一条 a2
    fake.reply(
      { status: 200, data: { marked: 1 } },
      // confirmCsAlert 成功后后台触发一次 syncCsAlerts(true)，模拟服务端旧快照仍含 a1（陈旧回包屏障必须挡住不闪回）
      { status: 200, data: csMePayload },
    );
    expect(await confirmCsAlert('ack')).toBe(true);
    const seenReq = fake.sent.find((r) => r.url.endsWith('/cs-reviews/101/seen') && (r.data as { action?: string })?.action === 'ack');
    expect(seenReq).toBeDefined();
    expect((seenReq!.data as { sendId?: number }).sendId).toBe(201);
    expect(currentCsAlertState().active?.reviewId).toBe(102);

    // 再次套用含 a1 的陈旧快照：ackedKeys 屏障确保 a1 绝不复活闪回
    applyCsMeSnapshot(csMePayload);
    expect(currentCsAlertState().active?.reviewId).toBe(102);
    expect(currentCsAlertState().total).toBe(1);

    // 确认第二条选择「立即整改」：落库 action=rectify 并自动跳入差评详情聚焦回复区
    fake.reply(
      { status: 200, data: { marked: 1 } },
      { status: 200, data: { ...csMePayload, pendingAlerts: [], unreadNoticeCount: 0 } },
    );
    expect(await confirmCsAlert('rectify')).toBe(true);
    expect(currentCsAlertState().active).toBeNull();
    expect(navCalls).toEqual(['/pages/cs-review/index?id=102&focus=reply']);

    // 当页已在目标差评详情页时选择「立即整改」：直接触发当页聚焦回调而不重复压栈
    const focused: number[] = [];
    const offFocus = watchCsRectifyFocus((rid) => focused.push(rid));
    (globalThis as unknown as { getCurrentPages?: () => { route: string; data?: Record<string, unknown> }[] }).getCurrentPages = () => [
      { route: 'pages/cs-review/index', data: { id: 103 } },
    ];
    applyCsMeSnapshot({ ...csMePayload, pendingAlerts: [makeAlert(103, 203, '前厅部')] });
    fake.reply(
      { status: 200, data: { marked: 1 } },
      { status: 200, data: { ...csMePayload, pendingAlerts: [] } },
    );
    expect(await confirmCsAlert('rectify')).toBe(true);
    expect(focused).toEqual([103]);
    expect(navCalls).toHaveLength(1);

    // 应用开关关闭 503 CS_REVIEWS_CLOSED：立即清空弹窗与过期计数
    applyCsMeSnapshot({ ...csMePayload, pendingAlerts: [makeAlert(104, 204, '前厅部')] });
    expect(currentCsAlertState().active?.reviewId).toBe(104);
    clearCsAlertsOnClosed();
    expect(currentCsAlertState().active).toBeNull();
    expect(currentCsAlertState().pendingReplyCount).toBe(0);
    expect(currentCsAlertState().enabled).toBe(false);

    expect(states.length).toBeGreaterThan(0);
    off();
    offFocus();
    resetCsAlertForTest();
  });
});

describe('系统版本更新实时同步（version.ts）', () => {
  it('检测到门店系统 version 或 commit 更新时自动清缓存、通知页面并触发小程序包检查', () => {
    const fake = installFakeWx();
    resetVersionStateForTest();
    let readyCb: (() => void) | null = null;
    const applyUpdate = vi.fn();
    (globalThis as unknown as { wx: Record<string, unknown> }).wx.getUpdateManager = () => ({
      onCheckForUpdate: () => undefined,
      onUpdateReady: (cb: () => void) => {
        readyCb = cb;
      },
      onUpdateFailed: () => undefined,
      applyUpdate,
    });
    (globalThis as unknown as { wx: Record<string, unknown> }).wx.showModal = (opts: { success?: () => void }) => {
      opts.success?.();
    };

    fake.storage.set('wcp_learn_folders', [{ id: 1 }]);
    const seen: string[] = [];
    const off = watchBuild((b) => seen.push(b.current));

    expect(buildSignature({ version: '8.4.206', commit: 'abc1234' })).toBe('8.4.206@abc1234');
    // 首次写入不触发变更事件
    expect(syncServerBuild({ version: '8.4.206', commit: 'abc1234' }, { silent: true })).toMatchObject({ changed: false, current: '8.4.206@abc1234' });
    expect(seen).toEqual([]);
    expect(fake.storage.has('wcp_learn_folders')).toBe(true);

    // 相同版本不重复触发
    expect(syncServerBuild({ version: '8.4.206', commit: 'abc1234' }, { silent: true })).toMatchObject({ changed: false });
    expect(seen).toEqual([]);

    // 服务端发版后 version/commit 变更：清理过期缓存、广播事件、检查小程序更新
    expect(syncServerBuild({ version: '8.4.207', commit: 'def5678' }, { silent: true })).toMatchObject({
      changed: true,
      previous: '8.4.206@abc1234',
      current: '8.4.207@def5678',
    });
    expect(seen).toEqual(['8.4.207@def5678']);
    expect(fake.storage.has('wcp_learn_folders')).toBe(false);

    // 模拟小程序新包下载完毕：弹窗确认后调用 applyUpdate 立即重启生效
    expect(checkMiniProgramUpdate(true)).toBe(true);
    expect(readyCb).not.toBeNull();
    readyCb!();
    expect(applyUpdate).toHaveBeenCalledTimes(1);
    off();
  });

  it('小程序版本号展示与同步脚本跟随系统主版本（yuzu vX.Y.Z）', () => {
    expect(displayAppVersion('8.5.3', '8.5.3')).toBe('v8.5.3');
    expect(displayAppVersion('v8.5.3', '8.5.2')).toBe('v8.5.3');
    expect(displayAppVersion('', '8.5.3')).toBe('v8.5.3（开发版）');
    expect(displayAppVersion('', '')).toBe('开发版');

    const script = resolve(dirname(fileURLToPath(import.meta.url)), '../scripts/sync-version.mjs');
    const out = execFileSync(
      'node',
      [
        '--input-type=module',
        '-e',
        `import { resolveSystemVersion, applyVersionToJson } from ${JSON.stringify(script)};
         const v = resolveSystemVersion(JSON.stringify({ name: 'yuzu', version: '8.5.3' }));
         const next = JSON.parse(applyVersionToJson(JSON.stringify({ name: 'tangqi-staff-miniprogram', version: '1.19.0', packages: { '': { version: '1.19.0' } } }), v, { lockfile: true }));
         console.log(JSON.stringify({ v, pkg: next.version, lock: next.packages[''].version }));`,
      ],
      { encoding: 'utf8' },
    );
    expect(JSON.parse(out.trim())).toEqual({ v: '8.5.3', pkg: '8.5.3', lock: '8.5.3' });
  });
});
