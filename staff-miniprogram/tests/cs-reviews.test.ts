// 差评公示实时同步、整改回执与系统版本更新实时同步（员工小程序 1.19.0）单元测试。

import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { CsReviewRow } from '../../src/shared/cs-reviews';
import { buildCsReplyOp, csDeptNames, csMessageStatus, filterCsRows } from '../src/utils/cs-reviews';
import { entryGroups } from '../src/utils/entries';
import { pageOfLink } from '../src/utils/links';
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
