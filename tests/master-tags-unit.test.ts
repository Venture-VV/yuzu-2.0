// 万能卡手牌纯逻辑与模拟硬件单元测试（不连数据库）：
//   · 编号整理与格式校验、事件分类辅助函数；
//   · resolveScan / swipeOutcome 优先识别万能卡芯片号，避免误当成客人手牌；
//   · 模拟柜锁桥 /card/write-master 与 LockerController.writeMasterCard；
//   · 独立实时日志按门店隔离的长轮询唤醒机制。

import { afterEach, expect, vi } from 'vitest';
import { test } from './steps';
import { createLockerController } from '../src/server/devices/locker-controller';
import { MockLockerHardware, startMockLockerBridge } from '../src/server/devices/mock-locker-bridge';
import { sanitizeMasterTagLog } from '../src/server/modules/frontdesk/master-tags';
import { waitForMasterTagLogChange, wakeMasterTagLogWatchers } from '../src/server/modules/frontdesk/master-tags-live';
import { resolveScan, type TagByCard } from '../src/shared/frontdesk-risk';
import {
  isMasterOpenEvent,
  maskMasterCardUid,
  MASTER_TAG_CODE_PATTERN,
  MASTER_TAG_LOG_EVENTS,
  MASTER_TAG_LOG_SOURCES,
  masterTagLabel,
  normalizeMasterTagCode,
  type MasterTagLogItem,
} from '../src/shared/master-tags';
import { swipeOutcome } from '../src/client/features/frontline/deskCard';
import {
  buildMasterSwipeReplayPayload,
  canReplayMasterSwipe,
  isMasterSwipePending,
  lookupMasterSwipe,
  MASTER_SWIPE_NOT_SAVED,
  masterSwipePending,
  replayMasterSwipe,
  startMasterSwipe,
  type MasterSwipePending,
} from '../src/client/features/frontdesk/masterSwipePending';

test('万能卡编号、扫描识别、模拟写卡与实时唤醒（纯单元）', async ({ step }) => {
  await step('编号整理与事件分类纯函数', () => {
    expect(normalizeMasterTagCode('  ｍ01 ')).toBe('M01');
    expect(MASTER_TAG_CODE_PATTERN.test('M01')).toBe(true);
    expect(MASTER_TAG_CODE_PATTERN.test('WN_01-A')).toBe(true);
    expect(MASTER_TAG_CODE_PATTERN.test('中文')).toBe(false);
    expect(MASTER_TAG_LOG_EVENTS).toContain('locker_swipe_open');
    expect(MASTER_TAG_LOG_SOURCES).toContain('bridge');
    expect(isMasterOpenEvent('locker_swipe_open')).toBe(true);
    expect(isMasterOpenEvent('locker_remote_open')).toBe(true);
    expect(isMasterOpenEvent('card_uid_changed')).toBe(false);
    expect(masterTagLabel({ code: 'M01', name: '值班经理卡' })).toBe('M01（值班经理卡）');
    expect(masterTagLabel({ code: 'M02', name: '' })).toBe('M02');
  });

  await step('resolveScan 与 swipeOutcome 优先认出万能卡且不误当客人手牌', async () => {
    const masterBrief = { id: 9, code: 'M01', name: '前厅万能卡', active: true };
    const lookup = async (uid: string): Promise<TagByCard> => (uid === 'AA11BB22' ? { found: false, cardUid: uid, masterTag: masterBrief } : { found: false, cardUid: uid });
    const r = await resolveScan('aa:11:bb:22', { lookup, isTagCode: () => true, tagFallback: true });
    expect(r).toEqual({ kind: 'master', cardUid: 'AA11BB22', masterTag: masterBrief });
    expect(swipeOutcome(r, 'aa:11:bb:22', 'keyboard')).toEqual({
      kind: 'master',
      hit: { cardUid: 'AA11BB22', masterTag: masterBrief, raw: 'aa:11:bb:22', via: 'keyboard' },
    });
  });

  await step('模拟柜锁硬件与 http 柜锁桥支持 /card/write-master 写万能卡全锁柜权限', async () => {
    const hw = new MockLockerHardware({ uid: 'CAFE0001', code: null, locks: [] });
    const bridge = await startMockLockerBridge({ token: 'm'.repeat(32), hardware: hw });
    try {
      const ctl = createLockerController({
        driver: 'http',
        bridgeUrl: bridge.url,
        bridgeToken: 'm'.repeat(32),
        capabilities: ['open', 'doors', 'card', 'select'],
        autoRelease: false,
        storeId: 1,
      });
      const wrong = await ctl.writeMasterCard('M01', 'DEAD9999');
      expect(wrong.ok).toBe(false);
      const ok = await ctl.writeMasterCard('M01', 'CAFE0001');
      expect(ok).toMatchObject({ ok: true, uncertain: false, uid: 'CAFE0001' });
      const read = await ctl.readCard();
      expect(read).toMatchObject({ ok: true, uid: 'CAFE0001', code: 'M01', locks: [{ kind: 'other', no: 'ALL' }] });
    } finally {
      await bridge.close();
    }
  });

  await step('实时日志长轮询按门店唤醒：门店 1 写入即时唤醒门店 1，不误唤醒门店 2', async () => {
    let s1Woke = false;
    let s2Woke = false;
    const p1 = waitForMasterTagLogChange(1, 5_000).then(() => {
      s1Woke = true;
    });
    const p2 = waitForMasterTagLogChange(2, 120).then(() => {
      s2Woke = true;
    });
    const t0 = Date.now();
    wakeMasterTagLogWatchers(1);
    await p1;
    expect(s1Woke).toBe(true);
    expect(Date.now() - t0).toBeLessThan(100);
    expect(s2Woke).toBe(false);
    await p2;
    expect(s2Woke).toBe(true);
  });
});

function createMemoryStorage(opts: { failSet?: boolean } = {}) {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (opts.failSet) throw new Error('QuotaExceededError');
        map.set(k, v);
      },
      removeItem: (k: string) => {
        map.delete(k);
      },
    },
  };
}

const jsonResp = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const PING_OK = { ok: true, version: '8.5.161', commit: '', instance: 'test', client: null, time: new Date().toISOString() };

afterEach(() => {
  masterSwipePending.resetMemory();
  vi.unstubAllGlobals();
});

test('万能卡芯片号脱敏与非管理员日志净化（PR #938 安全 P1）', async ({ step }) => {
  await step('maskMasterCardUid 对长短芯片号正确脱敏且不保留完整 UID', () => {
    expect(maskMasterCardUid(null)).toBeNull();
    expect(maskMasterCardUid('')).toBeNull();
    expect(maskMasterCardUid('AA11BB22')).toBe('••••BB22');
    expect(maskMasterCardUid('04A1B2C3D4')).toBe('••••C3D4');
    expect(maskMasterCardUid('1234')).toBe('••••');
  });

  await step('sanitizeMasterTagLog 对非管理员脱敏 cardUid、reason 与 detail 中的明文 UID，管理员原样保留', () => {
    const raw: MasterTagLogItem = {
      id: 10,
      masterTagId: 1,
      masterCode: 'M01',
      masterName: '值班万能卡',
      cardUid: 'CC33DD44',
      eventType: 'card_uid_changed',
      lockerKind: null,
      lockerCode: null,
      lockerZone: null,
      lockerTagId: null,
      visitId: null,
      visitNo: null,
      source: 'web',
      result: 'ok',
      reason: '更换芯片号：AA11BB22 → CC33DD44',
      operatorName: '店主',
      holderName: '店主',
      happenedAt: '2026-12-22T08:00:00.000Z',
      createdAt: '2026-12-22T08:00:00.000Z',
      businessDate: '2026-12-22',
      detail: { before: 'AA11BB22', after: 'CC33DD44', releasedCardUid: 'EE55FF66', bridgeUid: '04A1B2C3' },
    };
    const forClerk = sanitizeMasterTagLog(raw, false);
    expect(forClerk.cardUid).toBe('••••DD44');
    expect(forClerk.reason).not.toContain('AA11BB22');
    expect(forClerk.reason).not.toContain('CC33DD44');
    expect(forClerk.reason).toContain('••••BB22');
    expect(forClerk.reason).toContain('••••DD44');
    expect(forClerk.detail).toEqual({
      before: '••••BB22',
      after: '••••DD44',
      releasedCardUid: '••••FF66',
      bridgeUid: '••••B2C3',
    });

    const forManager = sanitizeMasterTagLog(raw, true);
    expect(forManager).toEqual(raw);
  });
});

test('万能卡刷开前端「结果待确认」持久化、复用原 eventKey 与查回恢复（PR #938 审查 P1）', async ({ step }) => {
  await step('isMasterSwipePending 严格校验闭合字段格式，拒绝伪造或损坏条目', () => {
    const valid: MasterSwipePending = {
      eventKey: '11111111-1111-4111-8111-111111111111',
      storeId: 1,
      staffId: 2,
      staffName: '值班经理',
      masterTagId: 5,
      masterLabel: 'M01（值班卡）',
      lockerCode: 'A001',
      lockerKind: 'clothes',
      source: 'reader',
      reason: '客人忘带手牌',
      at: new Date().toISOString(),
    };
    expect(isMasterSwipePending(valid)).toBe(true);
    expect(isMasterSwipePending({ ...valid, eventKey: 'not-a-uuid' })).toBe(false);
    expect(isMasterSwipePending({ ...valid, lockerCode: '../admin' })).toBe(false);
    expect(isMasterSwipePending({ ...valid, storeId: 0 })).toBe(false);
    expect(isMasterSwipePending({ ...valid, lockerKind: 'unknown' })).toBe(false);
  });

  await step('localStorage 写入失败时阻断发送且绝不调用 fetch', async () => {
    const mem = createMemoryStorage({ failSet: true });
    vi.stubGlobal('localStorage', mem.storage);
    const fetchSpy = vi.fn(async () => jsonResp(200, PING_OK));
    vi.stubGlobal('fetch', fetchSpy);

    const out = await startMasterSwipe({
      storeId: 1,
      staffId: 1,
      staffName: '店主',
      masterTagId: 1,
      masterLabel: 'M01',
      cardUid: 'AA11BB22',
      lockerCode: 'A001',
      lockerKind: 'clothes',
      source: 'reader',
      reason: '测试',
    });
    expect(out).toEqual({ outcome: 'rejected', message: MASTER_SWIPE_NOT_SAVED });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  await step('5xx 结果不确定时保留原 eventKey 且不把明文 cardUid 写入 localStorage；同会话原样重提严格复用同一 eventKey', async () => {
    const mem = createMemoryStorage();
    vi.stubGlobal('localStorage', mem.storage);
    const sentPayloads: Record<string, unknown>[] = [];
    let callIdx = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/ping') return jsonResp(200, PING_OK);
        if (url === '/api/frontdesk/master-tags/swipe-open') {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          sentPayloads.push(parsed);
          callIdx += 1;
          if (callIdx === 1) return jsonResp(500, { error: { code: 'INTERNAL', message: '服务暂不可用' } });
          return jsonResp(200, {
            allowed: true,
            opened: true,
            uncertain: false,
            replayed: true,
            message: '已开启 A001',
            log: { id: 1 },
          });
        }
        return jsonResp(404, {});
      }),
    );

    const first = await startMasterSwipe({
      storeId: 1,
      staffId: 7,
      staffName: '经理',
      masterTagId: 3,
      masterLabel: 'M01',
      cardUid: 'SECRETUID99',
      lockerCode: 'A001',
      lockerKind: 'clothes',
      source: 'reader',
      reason: '应急开柜',
    });
    expect(first.outcome).toBe('uncertain');
    // 本机存储保留待确认记录且绝不包含明文芯片号
    const rawStored = mem.map.get('yuzu.frontdesk.masterSwipe.pending') ?? '';
    expect(rawStored).not.toContain('SECRETUID99');
    const savedList = masterSwipePending.list();
    expect(savedList).toHaveLength(1);
    const saved = savedList[0]!;
    expect(sentPayloads[0]!.eventKey).toBe(saved.eventKey);

    // 原样重提复用同一个 eventKey 与原 cardUid，成功后自动清除待确认记录
    const retry = await replayMasterSwipe(saved, { staffId: 7, canManage: true });
    expect(retry.outcome).toBe('settled');
    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[1]!.eventKey).toBe(sentPayloads[0]!.eventKey);
    expect(sentPayloads[1]!.cardUid).toBe('SECRETUID99');
    expect(masterSwipePending.list()).toHaveLength(0);
  });

  await step('刷新页面后（内存原件清空）：仍可按原 eventKey 查回结案，同经办经理可凭 masterTagId 复用原 eventKey 重提，非本人或重提遭拒先查回不误删', async () => {
    const mem = createMemoryStorage();
    vi.stubGlobal('localStorage', mem.storage);
    const pending: MasterSwipePending = {
      eventKey: '22222222-2222-4222-8222-222222222222',
      storeId: 1,
      staffId: 9,
      staffName: '店长',
      masterTagId: 5,
      masterLabel: 'M01',
      lockerCode: 'V001',
      lockerKind: 'clothes',
      source: 'reader',
      reason: '核对',
      at: new Date().toISOString(),
    };
    expect(masterSwipePending.add(pending, 'UID9999')).toBe(true);
    // 模拟刷新页面：清空内存原件，仅保留 localStorage
    masterSwipePending.resetMemory();

    // 换人或无管理权限不可直接重提；原经办经理可凭 masterTagId 复用同一 eventKey
    expect(canReplayMasterSwipe(pending, { staffId: 10, canManage: true })).toBe(false);
    expect(canReplayMasterSwipe(pending, { staffId: 9, canManage: false })).toBe(false);
    expect(buildMasterSwipeReplayPayload(pending, { staffId: 9, canManage: true })).toEqual({
      masterTagId: 5,
      lockerCode: 'V001',
      lockerKind: 'clothes',
      source: 'web',
      reason: '核对',
      eventKey: '22222222-2222-4222-8222-222222222222',
    });

    // 重提遇 409 拒绝且查回未找到时：仍保留待确认记录，绝不盲删
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/ping') return jsonResp(200, PING_OK);
        if (url === '/api/frontdesk/master-tags/swipe-open') return jsonResp(409, { error: { code: 'CONFLICT', message: '状态冲突' } });
        if (url.startsWith('/api/frontdesk/master-tags/ops/')) return jsonResp(200, { found: false });
        return jsonResp(404, {});
      }),
    );
    const rejectedRetry = await replayMasterSwipe(pending, { staffId: 9, canManage: true });
    expect(rejectedRetry.outcome).toBe('uncertain');
    expect(masterSwipePending.list()).toHaveLength(1);

    // 查回返回 in_progress 保留；返回 settled 自动移除
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/ping') return jsonResp(200, PING_OK);
        if (url.startsWith('/api/frontdesk/master-tags/ops/')) {
          return jsonResp(200, { found: true, state: 'in_progress', result: { allowed: true, opened: false, uncertain: true, replayed: true, message: '下发中', log: { id: 2 } } });
        }
        return jsonResp(404, {});
      }),
    );
    const inProg = await lookupMasterSwipe(pending.eventKey);
    expect(inProg).toMatchObject({ found: true, state: 'in_progress' });
    expect(masterSwipePending.list()).toHaveLength(1);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/ping') return jsonResp(200, PING_OK);
        if (url.startsWith('/api/frontdesk/master-tags/ops/')) {
          return jsonResp(200, { found: true, state: 'settled', result: { allowed: true, opened: true, uncertain: false, replayed: true, message: '已开启', log: { id: 3 } } });
        }
        return jsonResp(404, {});
      }),
    );
    const settled = await lookupMasterSwipe(pending.eventKey);
    expect(settled).toMatchObject({ found: true, state: 'settled' });
    expect(masterSwipePending.list()).toHaveLength(0);
  });
});
