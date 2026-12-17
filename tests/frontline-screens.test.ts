// 大屏新版（src/client/features/frontline/screenDeskModel.ts，需求方 2026-12-01）：播报记录后面「到没到」、休息区屏顶上的最新叫号、
// 叫了还没到的排序、输入框认技师号 / 音量 / 楼层 / 秒数、像卡号的一串（这一页不认刷卡）。秒级，不连数据库。
// 候钟大屏（技师第 2 批）的分列、倒计时、字幕、播报另见 tests/waiting-screen.test.ts。
import { describe, expect } from 'vitest';
import { test } from './steps';
import type { BoardSession, BoardTechnician, ClockroomBoard } from '../src/shared/clockroom';
import type { GuideFloor } from '../src/shared/guide';
import type { ClockCall } from '../src/shared/technician-admin';
import type { TechBoardView } from '../src/shared/tech-board';
import { callArrival, findFloor, findTech, latestWaitingCall, looksLikeCard, parseSeconds, parseVolume, stepScreen, topCall, waitingSessions } from '../src/client/features/frontline/screenDeskModel';

const T0 = Date.parse('2026-12-02T10:00:00Z');
const at = (min: number) => new Date(T0 + min * 60_000).toISOString();

const session = (over: Partial<BoardSession>): BoardSession =>
  ({
    id: 1,
    technicianId: 1,
    techNo: 'D01',
    techName: '演示技师·林',
    tagCode: 'A8061',
    itemName: '足疗 60 分钟',
    status: 'waiting',
    createdAt: at(0),
    startedAt: null,
    space: null,
    ...over,
  }) as BoardSession;
const call = (over: Partial<ClockCall>): ClockCall => ({
  id: 1,
  at: at(0),
  kind: 'dispatch',
  technicianId: 1,
  sessionId: 1,
  text: '请 D01 号 演示技师·林，准备上钟',
  staffName: '林岚',
  sessionStatus: null,
  arrivedAt: null,
  ...over,
});
const board = (sessions: BoardSession[], calls: ClockCall[]): ClockroomBoard => ({ sessions, calls, technicians: [], serverTime: at(10) }) as unknown as ClockroomBoard;

test('播报记录后面写到没到（店主 TC-24）', async ({ step }) => {
  await step('还没到：从第一次叫号算，满 5 分钟标红；重叫的那一条也从第一次算', () => {
    const b = board([session({})], [call({ id: 1, at: at(0) }), call({ id: 2, at: at(4), kind: 'manual' })]);
    expect(callArrival(b, b.calls[1]!, T0 + 4 * 60_000)).toEqual({ text: '还没到，已叫 4 分钟', tone: 'warn', late: false });
    expect(callArrival(b, b.calls[1]!, T0 + 5 * 60_000)).toEqual({ text: '还没到，已叫 5 分钟', tone: 'bad', late: true });
  });
  await step('派钟时的自动叫号滚出看板（只带最近 10 分钟）以后，剩下的手动重叫不重新起算：从派钟时刻算（Codex 审查 849d2e8）', () => {
    const b = board([session({ createdAt: at(0) })], [call({ id: 7, at: at(12), kind: 'manual' })]);
    expect(callArrival(b, b.calls[0]!, T0 + 12 * 60_000)).toEqual({ text: '还没到，已叫 12 分钟', tone: 'bad', late: true });
  });
  await step('已到房：写用了几分钟；钟单不在看板上写「钟已结束」；不带钟单的不写', () => {
    const b = board([session({ status: 'serving', startedAt: at(3) })], [call({ at: at(0) }), call({ id: 2, sessionId: 9 }), call({ id: 3, sessionId: null })]);
    expect(callArrival(b, b.calls[0]!, T0)).toMatchObject({ text: '已到房，用了 3 分钟', tone: 'ok' });
    expect(callArrival(b, b.calls[1]!, T0)).toMatchObject({ text: '钟已结束', tone: 'off' });
    expect(callArrival(b, b.calls[2]!, T0)).toBeNull();
  });
});

test('8.3.44 服务端带了钟单的状态与到房时刻（大屏接口第 4 项）', async ({ step }) => {
  await step('钟单下了、不在看板上也写得出用了几分钟；没到房就退了的写「钟已结束」；服务端说还在等的照旧从第一次叫号算', () => {
    const b = board([], [call({ id: 1, at: at(0), sessionStatus: 'done', arrivedAt: at(3) }), call({ id: 2, sessionStatus: 'cancelled' }), call({ id: 3, at: at(1), sessionStatus: 'waiting' })]);
    expect(callArrival(b, b.calls[0]!, T0 + 90 * 60_000)).toMatchObject({ text: '已到房，用了 3 分钟', tone: 'ok' });
    expect(callArrival(b, b.calls[1]!, T0)).toMatchObject({ text: '钟已结束', tone: 'off' });
    expect(callArrival(b, b.calls[2]!, T0 + 7 * 60_000)).toEqual({ text: '还没到，已叫 6 分钟', tone: 'bad', late: true });
  });
  await step('重叫那一条：到房的用时从这一次叫号算', () => {
    const b = board([session({ status: 'serving', startedAt: at(9) })], [call({ id: 2, at: at(6), kind: 'manual', sessionStatus: 'serving', arrivedAt: at(9) })]);
    expect(callArrival(b, b.calls[0]!, T0 + 10 * 60_000)).toMatchObject({ text: '已到房，用了 3 分钟' });
  });
});

describe('8.3.44 休息区屏顶上一行与格子用 /api/tech-board 带的（大屏接口第 5–7 项）', () => {
  const view = (over: Partial<TechBoardView>) => ({ sessions: [], ...over }) as TechBoardView;
  const latestCall = { sessionId: 1, text: '请 D03 号 演示技师，到 203 房上钟', at: at(4), firstCalledAt: at(0), recalled: true, itemName: '足疗 60 分钟', tagCode: 'A8061', room: '203' };
  test('服务端时间与待上钟次数', async ({ step }) => {
    await step('服务端给了 latestCall 就用它（只看轮播的岗位也有）；给了 null 是现在没有叫号', () => {
      expect(topCall(view({ latestCall }), null)).toEqual({ text: latestCall.text, itemName: '足疗 60 分钟', tagCode: 'A8061', firstCalledAt: at(0), recalled: true });
      expect(topCall(view({ latestCall: null }), null)).toBeNull();
    });
    await step('升级前的服务端没有这一项：读得到排位的照旧从排位算，读不到的为 undefined（页面写「暂未开放」）', () => {
      const old = { sessions: [] } as unknown as TechBoardView;
      const b = board([session({ id: 1 })], [call({ id: 1, sessionId: 1, at: at(0) })]);
      expect(topCall(old, b)).toMatchObject({ text: '请 D01 号 演示技师·林，准备上钟', tagCode: 'A8061', recalled: false });
      expect(topCall(old, null)).toBeUndefined();
      expect(topCall(null, null)).toBeUndefined();
    });
  });
});

test('休息区屏顶上的最新叫号（店主 TC-35）与叫了还没到的', async ({ step }) => {
  await step('最新一次叫号叫的还没到才放；到了的跳过；带「重叫过」', () => {
    const b = board(
      [session({ id: 1 }), session({ id: 2, technicianId: 2, techNo: 'D02', status: 'serving', startedAt: at(2) })],
      [call({ id: 1, sessionId: 1, at: at(0) }), call({ id: 2, sessionId: 1, at: at(1), kind: 'manual' }), call({ id: 3, sessionId: 2, at: at(2) })],
    );
    const hit = latestWaitingCall(b)!;
    expect(hit.call.id).toBe(2);
    expect(hit.session.id).toBe(1);
    expect(hit.recalled).toBe(true);
    expect(latestWaitingCall(board([session({ status: 'serving' })], [call({})]))).toBeNull();
  });
  await step('叫了还没到的：叫得最早的在前；看板里没有叫号的从派钟时刻算', () => {
    const b = board([session({ id: 1, createdAt: at(5) }), session({ id: 2, createdAt: at(1) }), session({ id: 3, status: 'serving' })], [call({ sessionId: 1, at: at(6) })]);
    expect(waitingSessions(b).map((s) => s.id)).toEqual([2, 1]);
  });
});

test('输入框', async ({ step }) => {
  const techs = [{ techNo: 'D03' }, { techNo: 'S81' }, { techNo: '18' }] as BoardTechnician[];
  await step('认技师号：大小写、全角、少写 0、带「号」都行；对不上为 null', () => {
    expect(findTech(techs, 'd3')?.techNo).toBe('D03');
    expect(findTech(techs, 'Ｓ８１')?.techNo).toBe('S81');
    expect(findTech(techs, '18号')?.techNo).toBe('18');
    expect(findTech(techs, 'D99')).toBeNull();
    expect(findTech(techs, 'E2ECD00001')).toBeNull();
  });
  await step('音量 0–100；楼层 L2 / 2F / 2 / 二层；秒数 5–300', () => {
    expect(parseVolume('80')).toBe(80);
    expect(parseVolume('音量 0')).toBe(0);
    expect(parseVolume('101')).toBeNull();
    expect(parseVolume('1270000001')).toBeNull();
    const floors = [
      { code: 'L3', title: '三层平面图' },
      { code: 'L2', title: '二层' },
    ] as GuideFloor[];
    for (const v of ['L2', 'l2', '2F', '2', '二层', '二楼', '二层']) expect(findFloor(floors, v)).toBe(1);
    expect(findFloor(floors, '三层平面图')).toBe(0);
    expect(findFloor(floors, 'L9')).toBe(-1);
    expect(parseSeconds('20', 5, 300)).toBe(20);
    expect(parseSeconds('20秒', 5, 300)).toBe(20);
    expect(parseSeconds('3', 5, 300)).toBeNull();
    expect(parseSeconds('1270000001', 5, 300)).toBeNull();
  });
  await step('像卡号的一串（8 位以上字母数字）：这一页不认刷卡', () => {
    expect(looksLikeCard('E2ECD00001')).toBe(true);
    expect(looksLikeCard('1270000001')).toBe(true);
    expect(looksLikeCard('D03')).toBe(false);
    expect(looksLikeCard('足疗 60 分钟')).toBe(false);
  });
  await step('看得到的屏里换下一块（Tab、↑↓）', () => {
    expect(stepScreen(['call', 'rest', 'guide'], 'guide', 1)).toBe('call');
    expect(stepScreen(['rest', 'guide'], 'call', -1)).toBe('guide');
  });
});
