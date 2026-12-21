// 店主 2026-12-21（docs/CRM_ROOM_FLOW.md 第 76 节）：棋牌房、轰趴房的开房登记与房内登记名单，秒级、不连数据库的那几条——
// 哪种空房开房用登记右栏、开房还差哪几样（没填齐开房灰着）、房里登记着谁（主手牌第一）、超过四位收起只列四位（主手牌收起展开都第一位）、
// 轰趴房里谁在做康美项目。服务端（开房一并登记几张、原样重提、拒绝的情形一张不开）见 tests/usage-room-open-guests.test.ts。

import { expect } from 'vitest';
import { test } from './steps';
import type { RoomCard, RoomGuestView } from '../src/shared/room-center';
import type { UsageDetail, UsageGuestView } from '../src/shared/usages';
import { guestsNote, openRegFits, openRegMissing, rosterFits, rosterOf, rosterShown, ROSTER_FOLD } from '../src/client/features/frontline/roomDeskRoster';

const AT = '2026-12-21T06:00:00.000Z';
const person = (visitId: number, tagCode: string, payer = false, leftAt: string | null = null): UsageGuestView => ({ visitId, tagCode, payer, joinedAt: AT, leftAt });
const usage = (o: Partial<UsageDetail> = {}) => ({ id: 1, visitId: 1, tagCode: 'A001', guests: 4, openedAt: AT, people: null, perPerson: false, ...o }) as unknown as UsageDetail;
const card = (businessType: string, o: Partial<RoomCard> & { wormhole?: unknown } = {}) =>
  ({ kind: 'party', spaceId: 9, hotel: null, businessType, department: 'kangmei', usagePerson: false, status: 'free', usage: null, guests: [], wormhole: null, ...o }) as unknown as RoomCard;
const ready = { tags: 2, guests: 3, primary: true, tierNeeded: false, tier: false, bookingNeeded: false, booking: false };

test('哪种空房开房用登记右栏（openRegFits）', async ({ step }) => {
  await step('空着、已预订的棋牌房、轰趴房、派对房、娱乐室用', () => {
    for (const t of ['棋牌房', '轰趴房', '派对房', '宠物轰趴房', '娱乐室']) expect(openRegFits(card(t)), t).toBe(true);
    expect(openRegFits(card('棋牌房', { status: 'booked' }))).toBe(true);
  });
  await step('开着、待清、维修的不用；按人按小时的（各自计时）、电竞房、虫洞、客房、技师房不用（照旧一句句问或照台位开）', () => {
    for (const status of ['in_use', 'dirty', 'maintenance'] as const) expect(openRegFits(card('棋牌房', { status })), status).toBe(false);
    expect(openRegFits(card('拼豆房', { usagePerson: true }))).toBe(false);
    expect(openRegFits(card('电竞房'))).toBe(false);
    expect(openRegFits(card('轰趴房', { wormhole: { stay: null } }))).toBe(false);
    expect(openRegFits(card('棋牌房', { hotel: { id: 1 } as unknown as RoomCard['hotel'] }))).toBe(false);
    expect(openRegFits(card('SPA', { kind: 'service' }))).toBe(false);
  });
});

test('开房还差哪几样（openRegMissing）：填齐了开房按钮才变成主色', async ({ step }) => {
  await step('什么都没填：手牌、人数、主手牌', () => {
    expect(openRegMissing({ ...ready, tags: 0, guests: null, primary: false })).toEqual(['客人手牌', '人数', '主手牌']);
  });
  await step('人数少于登记的手牌数也算没填好（待确认的默认做法）；按价格表只卖套餐的轰趴房还要选档；一小时内有预订的要勾一下', () => {
    expect(openRegMissing({ ...ready, tags: 3, guests: 2 })).toEqual(['人数']);
    expect(openRegMissing({ ...ready, tierNeeded: true })).toEqual(['档位']);
    expect(openRegMissing({ ...ready, bookingNeeded: true })).toEqual(['确认占用预订']);
  });
  await step('都填齐了：空的', () => {
    expect(openRegMissing(ready)).toEqual([]);
    expect(openRegMissing({ ...ready, tags: 1, guests: 1, tierNeeded: true, tier: true, bookingNeeded: true, booking: true })).toEqual([]);
  });
});

test('房内登记名单（rosterOf、rosterShown、rosterFits）', async ({ step }) => {
  await step('没加过人：只有开单那一位，他就是主手牌；看不到使用单的为空', () => {
    expect(rosterOf(card('棋牌房', { usage: usage() })).map((e) => [e.tagCode, e.primary])).toEqual([['A001', true]]);
    expect(rosterOf(card('棋牌房'))).toEqual([]);
  });
  await step('主手牌换成后登记的那位：排第一；已经移出的不列；别的按登记先后', () => {
    const u = usage({ people: [person(1, 'A001'), person(2, 'A002', false, AT), person(3, 'A003'), person(4, 'A004', true), person(5, 'A005')] });
    expect(rosterOf(card('棋牌房', { usage: u })).map((e) => e.tagCode)).toEqual(['A004', 'A001', 'A003', 'A005']);
  });
  await step('超过四位收起只列四位，主手牌收起、展开都在第一位；四位以内不收', () => {
    const u = usage({ people: [person(1, 'A001'), person(2, 'A002'), person(3, 'A003'), person(4, 'A004'), person(5, 'A005'), person(6, 'A006', true)] });
    const list = rosterOf(card('棋牌房', { usage: u }));
    const folded = rosterShown(list, false);
    expect(ROSTER_FOLD).toBe(4);
    expect([folded.shown.map((e) => e.tagCode), folded.hidden]).toEqual([['A006', 'A001', 'A002', 'A003'], 2]);
    const open = rosterShown(list, true);
    expect([open.shown.map((e) => e.tagCode), open.hidden]).toEqual([['A006', 'A001', 'A002', 'A003', 'A004', 'A005'], 0]);
    expect(rosterShown(list.slice(0, 4), false)).toEqual({ shown: list.slice(0, 4), hidden: 0 });
  });
  await step('轰趴房里在做康美项目的：写他在做什么（没做完的钟、候排），安排康美项目时不再选他', () => {
    const g = {
      visitId: 3,
      tagCode: 'A003',
      sessions: [
        { itemName: '大堂按摩', techNo: '12', techName: '小林', status: 'waiting' },
        { itemName: '足疗', techNo: '8', techName: '', status: 'done' },
      ],
      pending: null,
    } as unknown as RoomGuestView;
    const u = usage({ people: [person(1, 'A001', true), person(3, 'A003')] });
    const [lead, doing] = rosterOf(card('轰趴房', { usage: u, guests: [g] }));
    expect(lead).toMatchObject({ tagCode: 'A001', busy: false, doing: [] });
    expect(doing).toMatchObject({ tagCode: 'A003', busy: true, doing: [{ itemName: '大堂按摩', text: '大堂按摩 · 12 号小林 · 等技师到房' }] });
  });
  await step('列名单的房：开着的开房计时房；按人按小时、电竞房、没开的不列', () => {
    expect(rosterFits(card('棋牌房', { usage: usage() }))).toBe(true);
    expect(rosterFits(card('轰趴房', { usage: usage() }))).toBe(true);
    expect(rosterFits(card('拼豆房', { usage: usage({ perPerson: true }) }))).toBe(false);
    expect(rosterFits(card('电竞房', { usage: usage() }))).toBe(false);
    expect(rosterFits(card('棋牌房'))).toBe(false);
  });
});

test('人数框旁边平时不写，少了、超了才提醒（guestsNote，店主 2026-12-21：「人数1-99有点夸张了……输入的人数过大再显示提醒」）', async ({ step }) => {
  await step('没填、填得正好、核定人数以内：什么都不写（不再常显「1 到 99 位」「不少于几位」）', () => {
    expect(guestsNote(null, 2, 5)).toBeNull();
    expect(guestsNote(2, 2, 5)).toBeNull();
    expect(guestsNote(5, 2, 5)).toBeNull();
    expect(guestsNote(30, 0, null)).toBeNull();
  });
  await step('少于登记的手牌数：写要至少几位（开房按钮灰着）', () => {
    expect(guestsNote(1, 3, 5)).toEqual({ tone: 'bad', text: '登记了 3 张手牌，人数至少 3' });
  });
  await step('超过核定人数：只提醒，照样能开、不多收（FJ34）', () => {
    expect(guestsNote(9, 2, 5)).toEqual({ tone: 'warn', text: '超过核定 5 人，照样能开，不多收' });
  });
});
