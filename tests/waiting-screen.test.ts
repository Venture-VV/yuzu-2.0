// 技师板块第 2 批（docs/TECH_1216.md 第 4 节）：候钟大屏的分列、倒计时变色、列尾、字幕与播报（src/shared/waiting-screen.ts）。
// 秒级，不连数据库；时刻都是合成的门店系统时刻。
import { expect } from 'vitest';
import { test } from './steps';
import type { TechBoardSession, TechBoardTech, TechBoardView } from '../src/shared/tech-board';
import { countdownText, DEFAULT_WAITING_RULES, laneFootText, waitingRulesOf, planCues, prepClockOf, waitingLanes, waitingTicker, type CueMemory, type WaitingCue } from '../src/shared/waiting-screen';

const T0 = Date.parse('2026-12-16T12:00:00Z');
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString();
const MIN = 60;

const tech = (over: Partial<TechBoardTech>): TechBoardTech => ({ id: 1, techNo: '01', name: '小雅', kind: '足疗', status: 'idle', position: 1, ...over });
const session = (over: Partial<TechBoardSession>): TechBoardSession => ({
  id: 1,
  technicianId: 1,
  itemName: '足疗 60 分钟',
  status: 'waiting',
  room: 'A201',
  area: null,
  startedAt: null,
  plannedEnd: null,
  minutes: 60,
  clocks: 1,
  calledAt: at(0),
  prepUntil: null,
  mobile: null,
  ...over,
});
const view = (techs: TechBoardTech[], sessions: TechBoardSession[], serverSec = 0): TechBoardView => ({
  serverTime: at(serverSec),
  businessDate: '2026-12-16',
  techs,
  sessions,
  next: null,
  latestCall: null,
  kinds: ['足疗', '按摩', 'SPA'],
  items: [],
  areas: [],
});

test('倒计时：在哪一步、什么颜色', async ({ step }) => {
  await step('手机端派了没接：接单，截止照服务端；剩 1 分钟以内橙、到点红；超时没接（expired）红', () => {
    const s = session({ mobile: { status: 'pending', acceptDeadline: at(5 * MIN), startDeadline: null } });
    expect(prepClockOf(s, T0 + 2 * MIN * 1000)).toMatchObject({ stage: 'accept', tone: 'ok', leftMs: 3 * MIN * 1000 });
    expect(prepClockOf(s, T0 + 4 * MIN * 1000 + 1000).tone).toBe('warn');
    expect(prepClockOf(s, T0 + 5 * MIN * 1000).tone).toBe('late');
    const ex = session({ mobile: { status: 'expired', acceptDeadline: at(5 * MIN), startDeadline: null } });
    expect(prepClockOf(ex, T0 + MIN * 1000)).toMatchObject({ stage: 'accept', tone: 'late' });
  });
  await step('手机端接了：起钟，截止照服务端；剩 2 分钟以内橙', () => {
    const s = session({ mobile: { status: 'accepted', acceptDeadline: at(5 * MIN), startDeadline: at(12 * MIN) } });
    expect(prepClockOf(s, T0 + 9 * MIN * 1000)).toMatchObject({ stage: 'start', tone: 'ok' });
    expect(prepClockOf(s, T0 + 10 * MIN * 1000).tone).toBe('warn');
    expect(prepClockOf(s, T0 + 12 * MIN * 1000 + 1).tone).toBe('late');
  });
  await step('没开手机端（JF5）：第一次叫号 + 10 分钟；准备期派的照准备截止', () => {
    const s = session({ calledAt: at(30) });
    expect(prepClockOf(s, T0).deadline).toBe(T0 + 30_000 + 10 * MIN * 1000);
    expect(prepClockOf(session({ prepUntil: at(6 * MIN) }), T0).deadline).toBe(T0 + 6 * MIN * 1000);
    // 没开手机端的到房时限照服务端给的 arriveMinutes（#735：店里没开接钟的用叫号超时），手机端接了的照起钟时限
    const arrive5 = waitingRulesOf(null, 5);
    expect(prepClockOf(session({}), T0, arrive5).deadline).toBe(T0 + 5 * MIN * 1000);
    expect(prepClockOf(session({ mobile: { status: 'accepted', acceptDeadline: null, startDeadline: at(10 * MIN) } }), T0, arrive5).deadline).toBe(T0 + 10 * MIN * 1000);
    // 重叫过的从最后一次叫号重新算（同服务端，主线会话 12-17 定）
    expect(prepClockOf(session({ calledAt: at(0), lastCalledAt: at(4 * MIN) }), T0).deadline).toBe(T0 + 14 * MIN * 1000);
    // 服务端给了起算点的照它（接着前一钟派的从前一钟下钟算，与钟房看板、起钟超时同一个，技师板块收尾）
    expect(prepClockOf(session({ calledAt: at(0), lastCalledAt: at(0), arriveFrom: at(7 * MIN) }), T0, arrive5).deadline).toBe(T0 + 12 * MIN * 1000);
  });
  await step('倒计时的字', () => {
    expect(countdownText(252_000)).toBe('4:12');
    expect(countdownText(-185_000)).toBe('超 3:05');
    expect(countdownText(0)).toBe('超 0:00');
  });
});

test('分列：每个工种一列本工种排位，只上准备和没上钟的', async ({ step }) => {
  const techs = [
    tech({ id: 1, techNo: '05', name: '小雅', position: 2 }),
    tech({ id: 2, techNo: '18', name: '小美', position: 1 }),
    tech({ id: 3, techNo: '12', name: '阿杰', status: 'waiting', position: 3 }),
    tech({ id: 4, techNo: '09', name: '老周', status: 'serving', position: 4 }),
    tech({ id: 5, techNo: '27', name: '婷婷', status: 'rest', position: null }),
    tech({ id: 6, techNo: '31', name: '小林', status: 'serving', position: 5 }),
    tech({ id: 7, techNo: '41', name: 'Lily', kind: 'SPA', position: 1 }),
    tech({ id: 8, techNo: '50', name: '停牌的', status: 'suspended', position: null }),
  ];
  const sessions = [
    session({ id: 11, technicianId: 3, mobile: { status: 'pending', acceptDeadline: at(5 * MIN), startDeadline: null } }),
    session({ id: 12, technicianId: 4, status: 'serving', startedAt: at(-50 * MIN), plannedEnd: at(8 * MIN) }),
    session({ id: 13, technicianId: 6, status: 'serving', startedAt: at(-10 * MIN), plannedEnd: at(50 * MIN) }),
  ];
  const lanes = waitingLanes(view(techs, sessions), T0);
  await step('有在岗技师的工种才出列，照工种清单的先后；两列以上时最左加一列「总排位」（第 4 批，kind = null）', () => {
    expect(lanes.map((l) => l.title)).toEqual(['总排位', '足疗', 'SPA']);
    expect(lanes.map((l) => l.kind)).toEqual([null, '足疗', 'SPA']);
  });
  await step('排队的按排位重新数 1、2…；准备中的另在上面、带倒计时；在钟上、暂离、停牌的不上卡', () => {
    const foot = lanes[1]!;
    expect(foot.queue.map((c) => [c.techNo, c.rank])).toEqual([
      ['18', 1],
      ['05', 2],
    ]);
    expect(foot.prep.map((c) => [c.techNo, c.prep!.clock.stage])).toEqual([['12', 'accept']]);
    const shown = [...foot.queue, ...foot.prep].map((c) => c.techNo);
    for (const no of ['09', '27', '31', '50']) expect(shown).not.toContain(no);
  });
  await step('列尾：上钟人数、10 分钟内回队的、暂离人数（JF10）', () => {
    const foot = lanes[1]!;
    expect(foot.serving).toBe(2);
    expect(foot.soon).toEqual([{ techNo: '09', name: '老周', minutes: 8 }]);
    expect(laneFootText(foot)).toBe('上钟 2 · 即将回队 09 老周 8 分 · 暂离 1');
    expect(laneFootText(lanes[2]!)).toBe('上钟 0');
  });
  await step('没设工种的归「未分工种」一列（与钟房看板、缺技师同一个叫法）', () => {
    const l = waitingLanes(view([tech({ id: 9, kind: '' })], []), T0);
    expect(l.map((x) => x.title)).toEqual(['未分工种']);
  });
});

test('多工种与总排位（第 4 批）：兼做的在几列都有、带「兼」；卡片写总第几；字幕、播报不重复', async ({ step }) => {
  // 总队：01 足疗、02 按摩、03 足疗兼按摩、04 按摩；05 足疗兼按摩，派了没接
  const techs = [
    tech({ id: 1, techNo: '01', kind: '足疗', position: 1, totalPosition: 1, kindPositions: { 足疗: 1 } }),
    tech({ id: 2, techNo: '02', kind: '按摩', position: 1, totalPosition: 2, kindPositions: { 按摩: 1 } }),
    tech({ id: 3, techNo: '03', kind: '足疗', extraKinds: ['按摩'], position: 2, totalPosition: 3, kindPositions: { 足疗: 2, 按摩: 2 } }),
    tech({ id: 4, techNo: '04', kind: '按摩', position: 3, totalPosition: 4, kindPositions: { 按摩: 3 } }),
    tech({ id: 5, techNo: '05', kind: '足疗', extraKinds: ['按摩'], status: 'waiting', position: 3, totalPosition: 5, kindPositions: { 足疗: 3, 按摩: 4 } }),
  ];
  const sessions = [session({ id: 21, technicianId: 5, mobile: { status: 'pending', acceptDeadline: at(5 * MIN), startDeadline: null } })];
  const v = view(techs, sessions);
  const lanes = waitingLanes(v, T0);
  await step('最左是总排位；工种列收主工种和兼做的人，按本工种排位', () => {
    expect(lanes.map((l) => l.title)).toEqual(['总排位', '足疗', '按摩']);
    expect(lanes[0]!.queue.map((c) => [c.techNo, c.rank, c.secondary])).toEqual([
      ['01', 1, false],
      ['02', 2, false],
      ['03', 3, false],
      ['04', 4, false],
    ]);
    expect(lanes[1]!.queue.map((c) => [c.techNo, c.rank, c.totalRank, c.secondary])).toEqual([
      ['01', 1, 1, false],
      ['03', 2, 3, false],
    ]);
    expect(lanes[2]!.queue.map((c) => [c.techNo, c.rank, c.totalRank, c.secondary])).toEqual([
      ['02', 1, 2, false],
      ['03', 2, 3, true],
      ['04', 3, 4, false],
    ]);
    // 准备中的兼做技师在几列都有，兼做那一列带「兼」
    expect(lanes.map((l) => l.prep.map((c) => [c.techNo, c.secondary]))).toEqual([[['05', false]], [['05', false]], [['05', true]]]);
  });
  await step('同一张钟单在几列里都有：字幕、播报只出一条；总排位那一列不念「下一位」', () => {
    expect(waitingTicker(v, lanes, T0).filter((x) => x.key.endsWith(':21'))).toHaveLength(1);
    const first = planCues(null, lanes);
    // 4 分 30 秒后剩不到 1 分钟：「请接单」只念一次（三列里都有这张钟单）
    const later = waitingLanes(view(techs, sessions, 270), T0 + 270_000);
    const { due } = planCues(first.memory, later);
    expect(due.filter((c) => c.key === 'accept-soon:21')).toHaveLength(1);
    expect(first.memory.firsts.has('总排位')).toBe(false);
  });
  await step('只有一个工种：不另加总排位列（和那一列一样）', () => {
    expect(waitingLanes(view([tech({ id: 1 }), tech({ id: 2, techNo: '02', position: 2 })], []), T0).map((l) => l.title)).toEqual(['足疗']);
  });
});

test('底部字幕：超时在前、快超时、新派单', async ({ step }) => {
  const techs = [
    tech({ id: 1, techNo: '07', name: '小慧', status: 'waiting' }),
    tech({ id: 2, techNo: '12', name: '阿杰', status: 'waiting' }),
    tech({ id: 3, techNo: '05', name: '小雅', status: 'waiting' }),
  ];
  const sessions = [
    session({ id: 1, technicianId: 1, calledAt: at(-11 * MIN), room: 'A203' }),
    session({ id: 2, technicianId: 2, calledAt: at(-4.5 * MIN), mobile: { status: 'pending', acceptDeadline: at(30), startDeadline: null } }),
    session({ id: 3, technicianId: 3, calledAt: at(-MIN) }),
  ];
  const v = view(techs, sessions);
  await step('一条条：超时的、剩几秒的、3 分钟内派的', () => {
    const items = waitingTicker(v, waitingLanes(v, T0), T0);
    expect(items.map((i) => i.tone)).toEqual(['late', 'warn', 'new']);
    expect(items[0]!.text).toBe('07 号小慧 起钟超时，请立即到A203');
    expect(items[1]!.text).toBe('12 号阿杰 还剩 0:30 接单 · A201');
    expect(items[2]!.text).toBe('新派单 05 号小雅 · 足疗 60 分钟 · A201');
  });
  await step('派了 3 分钟以上、还没到快超时的不在字幕里', () => {
    const later = T0 + 3 * MIN * 1000;
    const quiet = view([techs[2]!], [sessions[2]!]);
    expect(waitingTicker(quiet, waitingLanes(quiet, later), later)).toEqual([]);
  });
});

test('播报：排队念、念过的不再念、刚打开不补念', async ({ step }) => {
  const rules = DEFAULT_WAITING_RULES;
  const run = (memory: CueMemory | null, v: TechBoardView, sec: number) => planCues(memory, waitingLanes(v, T0 + sec * 1000, rules), rules);
  const texts = (due: WaitingCue[]) => due.map((c) => c.text);
  // 到了截止、系统扫检处理过（没改派，钟单还在他名下）手机端状态变 expired
  const accepting = (sec: number) =>
    view(
      [tech({ id: 2, techNo: '12', name: '阿杰', status: 'waiting' })],
      [session({ id: 2, technicianId: 2, mobile: { status: sec >= 5 * MIN ? 'expired' : 'pending', acceptDeadline: at(5 * MIN), startDeadline: null } })],
      sec,
    );

  await step('页面刚打开：已经快超时的只记下、不念', () => {
    const first = run(null, accepting(4.5 * MIN), 4.5 * MIN);
    expect(first.due).toEqual([]);
    const again = run(first.memory, accepting(4.6 * MIN), 4.6 * MIN);
    expect(again.due).toEqual([]);
  });
  await step('接单剩 1 分钟念一次，再取到也不重复；超时念「超时没接」一次', () => {
    let m = run(null, accepting(3 * MIN), 3 * MIN).memory;
    const soon = run(m, accepting(4 * MIN + 5), 4 * MIN + 5);
    expect(texts(soon.due)).toEqual(['12 号阿杰，还有 1 分钟，请接单']);
    m = soon.memory;
    const still = run(m, accepting(4 * MIN + 10), 4 * MIN + 10);
    expect(still.due).toEqual([]);
    const late = run(still.memory, accepting(5 * MIN + 5), 5 * MIN + 5);
    expect(texts(late.due)).toEqual(['12 号阿杰超时没接']);
    expect(run(late.memory, accepting(5 * MIN + 10), 5 * MIN + 10).due).toEqual([]);
  });
  await step('时间窗过了才取到的不补（5 秒一取正好跨过「剩 1 分钟」，直接到超时）', () => {
    const m = run(null, accepting(3 * MIN), 3 * MIN).memory;
    expect(texts(run(m, accepting(5 * MIN + 1), 5 * MIN + 1).due)).toEqual(['12 号阿杰超时没接']);
  });
  await step('到点了、系统还没处理（还是待接）先不念「超时没接」：处理后要么改派、要么排到队尾，各念各的', () => {
    const pending = view(
      [tech({ id: 2, techNo: '12', name: '阿杰', status: 'waiting' })],
      [session({ id: 2, technicianId: 2, mobile: { status: 'pending', acceptDeadline: at(5 * MIN), startDeadline: null } })],
      5 * MIN + 2,
    );
    const m = run(null, accepting(4.5 * MIN), 4.5 * MIN).memory;
    expect(run(m, pending, 5 * MIN + 2).due).toEqual([]);
  });
  await step('系统改派（第 3 批）：念「超时没接，改派 n 号」一次；刚打开时已有的不补', () => {
    const v = view([tech({ id: 3, techNo: '18', name: '小美', status: 'waiting' })], [session({ id: 5, technicianId: 3 })]);
    const lanes = waitingLanes(v, T0, rules);
    const r = { id: 77, at: at(0), from: '12 号 阿杰', to: '18 号 小美', shortage: false };
    const m0 = planCues(null, lanes, rules, [r]).memory;
    expect(planCues(m0, lanes, rules, [r]).due).toEqual([]);
    const m1 = planCues(null, lanes, rules, []).memory;
    const said = planCues(m1, lanes, rules, [r]);
    expect(texts(said.due)).toEqual(['12 号 阿杰超时没接，改派 18 号 小美，请接单']);
    expect(planCues(said.memory, lanes, rules, [r]).due).toEqual([]);
    // 没人可派（转缺技师）的不另念改派，缺人由缺技师那一条念
    expect(planCues(m1, lanes, rules, [{ ...r, id: 78, to: null, shortage: true }]).due).toEqual([]);
  });
  await step('起钟：剩 2 分钟念一次；超时每 3 分钟 1 次，最多 3 次', () => {
    const v = (sec: number) => view([tech({ id: 1, techNo: '07', name: '小慧', status: 'waiting' })], [session({ id: 1, technicianId: 1, room: 'A203' })], sec);
    let m = run(null, v(0), 0).memory;
    const said: string[] = [];
    for (let sec = 5; sec <= 25 * MIN; sec += 5) {
      const r = run(m, v(sec), sec);
      m = r.memory;
      said.push(...texts(r.due));
    }
    expect(said).toEqual(['07 号小慧，请尽快到 A203 起钟', '07 号小慧已超时，请立即到 A203', '07 号小慧已超时，请立即到 A203', '07 号小慧已超时，请立即到 A203']);
  });
  await step('同时来几条：超时的排在快超时的前面，一条条念（不叠音由浏览器朗读排队）', () => {
    const techs = [tech({ id: 1, techNo: '07', name: '小慧', status: 'waiting' }), tech({ id: 2, techNo: '12', name: '阿杰', status: 'waiting' })];
    const v = (sec: number) =>
      view(techs, [session({ id: 1, technicianId: 1, room: null }), session({ id: 2, technicianId: 2, mobile: { status: 'pending', acceptDeadline: at(10 * MIN + 30), startDeadline: null } })], sec);
    const m = run(null, v(7 * MIN), 7 * MIN).memory;
    expect(texts(run(m, v(10 * MIN + 1), 10 * MIN + 1).due)).toEqual(['07 号小慧已超时，请立即起钟', '12 号阿杰，还有 1 分钟，请接单']);
  });
  await step('某工种第一位换人念「下一位，请准备」；刚打开、没变的不念；关掉不念', () => {
    const before = view([tech({ id: 1, techNo: '05', name: '小雅', position: 1 }), tech({ id: 2, techNo: '18', name: '小美', position: 2 })], []);
    const after = view([tech({ id: 1, techNo: '05', name: '小雅', status: 'waiting', position: 1 }), tech({ id: 2, techNo: '18', name: '小美', position: 2 })], [session({ id: 9, technicianId: 1 })]);
    const m = run(null, before, 0).memory;
    expect(run(m, before, 5).due).toEqual([]);
    expect(texts(run(m, after, 5).due)).toEqual(['足疗下一位，18 号小美，请准备']);
    const off = { ...rules, firstChange: false };
    expect(planCues(m, waitingLanes(after, T0, off), off).due).toEqual([]);
  });
  await step('缺技师（第 1 批）：客人等满 5 分钟念一次；同一段缺人不重复，换了一段再念', () => {
    const v = (sec: number, since = at(0)) => ({ ...view([tech({ id: 1, status: 'serving' })], [], sec), shortage: [{ kind: '足疗', short: 1, since }] });
    let m = run(null, v(4 * MIN), 4 * MIN).memory;
    expect(run(m, v(4.5 * MIN), 4.5 * MIN).due).toEqual([]);
    const said = run(m, v(5 * MIN), 5 * MIN);
    expect(texts(said.due)).toEqual(['足疗缺 1 位，客人已等 5 分钟']);
    m = said.memory;
    expect(run(m, v(6 * MIN), 6 * MIN).due).toEqual([]);
    expect(texts(run(m, v(20 * MIN, at(14 * MIN)), 20 * MIN).due)).toEqual(['足疗缺 1 位，客人已等 6 分钟']);
  });
  await step('设置里的开关与时限（第 3 批钟房提醒）：关了的不念；起钟超时照设置隔几分钟、最多几次', () => {
    const alerts = {
      acceptMinutes: 5,
      acceptWarnMinutes: 1,
      startMinutes: 10,
      startWarnMinutes: 2,
      startRepeatMinutes: 5,
      startRepeatTimes: 2,
      announce: { newDispatch: true, nearDeadline: false, timeout: true, shortage: false, firstChanged: true },
    };
    const r = waitingRulesOf(alerts);
    expect(r).toMatchObject({ acceptWarnSeconds: 60, startWarnSeconds: 120, nearDeadline: false, shortage: false });
    expect(waitingRulesOf(null)).toEqual(DEFAULT_WAITING_RULES);
    const v = (sec: number) => view([tech({ id: 1, techNo: '07', name: '小慧', status: 'waiting' })], [session({ id: 1, technicianId: 1, room: 'A203' })], sec);
    let m = planCues(null, waitingLanes(v(0), T0, r), r).memory;
    const said: string[] = [];
    for (let sec = 5; sec <= 25 * MIN; sec += 5) {
      const x = planCues(m, waitingLanes(v(sec), T0 + sec * 1000, r), r);
      m = x.memory;
      said.push(...texts(x.due));
    }
    expect(said).toEqual(['07 号小慧已超时，请立即到 A203', '07 号小慧已超时，请立即到 A203']);
  });
});

test('字幕与列：缺技师', async ({ step }) => {
  await step('缺人的工种列带缺几位、等了几分钟；字幕排最前，等满 5 分钟标红', () => {
    const v = { ...view([tech({ id: 1 }), tech({ id: 2, kind: '按摩', status: 'serving' })], []), shortage: [{ kind: '按摩', short: 2, since: at(-6 * MIN) }] };
    const lanes = waitingLanes(v, T0);
    expect(lanes.find((l) => l.title === '按摩')!.short).toEqual({ count: 2, minutes: 6, since: at(-6 * MIN) });
    expect(lanes.find((l) => l.title === '足疗')!.short).toBeNull();
    const items = waitingTicker(v, lanes, T0);
    expect(items[0]).toEqual({ key: 'short:按摩', tone: 'late', text: '按摩 缺 2 位，客人已等 6 分钟' });
  });
});
