// 万能卡手牌纯逻辑与模拟硬件单元测试（不连数据库）：
//   · 编号整理与格式校验、事件分类辅助函数；
//   · resolveScan / swipeOutcome 优先识别万能卡芯片号，避免误当成客人手牌；
//   · 模拟柜锁桥 /card/write-master 与 LockerController.writeMasterCard；
//   · 独立实时日志按门店隔离的长轮询唤醒机制。

import { expect } from 'vitest';
import { test } from './steps';
import { createLockerController } from '../src/server/devices/locker-controller';
import { MockLockerHardware, startMockLockerBridge } from '../src/server/devices/mock-locker-bridge';
import { waitForMasterTagLogChange, wakeMasterTagLogWatchers } from '../src/server/modules/frontdesk/master-tags-live';
import { resolveScan, type TagByCard } from '../src/shared/frontdesk-risk';
import { isMasterOpenEvent, MASTER_TAG_CODE_PATTERN, MASTER_TAG_LOG_EVENTS, MASTER_TAG_LOG_SOURCES, masterTagLabel, normalizeMasterTagCode } from '../src/shared/master-tags';
import { swipeOutcome } from '../src/client/features/frontline/deskCard';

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
