// 店主 2026-12-15「休闲娱乐开了台位，完成之后只能是待清，不能再继续更改台位的状态」：台位不在房态页上（docs/CRM_ROOM_FLOW.md 第 20 节），
// 清洁完成、查房完成、标待清、维修、恢复就在台位页按 F9 / F10 / F11 做（src/client/features/frontline/leisureDeskModel.ts 的 tableStateActs）。
// 秒级，不连数据库；服务端（台位清洁完成直接空闲、一键分配不分台位）见 tests/room-inspect.test.ts。

import { expect } from 'vitest';
import { test } from './steps';
import { tableStateActs, type DeskStatus, type TableStateAct, type TableStateKey } from '../src/client/features/frontline/leisureDeskModel';

const acts = (st: DeskStatus, canHousekeep = true) => Object.fromEntries(tableStateActs(st, canHousekeep).map((a) => [a.key, a])) as Record<TableStateKey, TableStateAct>;

test('休闲娱乐 · 台位改房态（F9 / F10 / F11）', async ({ step }) => {
  await step('待清：F9 清洁完成；F10 不能标（已经是待清）；F11 维修', () => {
    const a = acts('dirty');
    expect(a.F9).toMatchObject({ name: '清洁完成', action: 'cleaned', on: true });
    expect(a.F10).toMatchObject({ action: null, on: false, why: '空闲、待查的台才能标待清' });
    expect(a.F11).toMatchObject({ name: '维修', action: 'maintenance', on: true });
  });
  await step('待查（升级前就转了待查的台）：F9 查房完成；F10 标回待清', () => {
    const a = acts('inspect');
    expect(a.F9).toMatchObject({ name: '查房完成', action: 'inspected', on: true });
    expect(a.F10).toMatchObject({ name: '标回待清', action: 'dirty', on: true });
  });
  await step('维修：F9 恢复使用；F11 改维修信息；F10 不能标', () => {
    const a = acts('maintenance');
    expect(a.F9).toMatchObject({ name: '恢复使用', action: 'restore', on: true });
    expect(a.F11).toMatchObject({ name: '改维修信息', action: 'maintenance', on: true });
    expect(a.F10.on).toBe(false);
  });
  await step('空闲：F10 标待清、F11 维修能做；F9 用不上', () => {
    const a = acts('free');
    expect(a.F9).toMatchObject({ action: null, on: false, why: '待清、待查、维修的台才用得上' });
    expect(a.F10).toMatchObject({ name: '标待清', action: 'dirty', on: true });
    expect(a.F11.on).toBe(true);
  });
  await step('在用：三样都不能做，写结束计时以后', () => {
    const a = acts('in_use');
    expect([a.F9.on, a.F10.on, a.F11.on]).toEqual([false, false, false]);
    expect(a.F9.why).toContain('结束计时');
    expect(a.F11.why).toContain('结束计时');
  });
  await step('没有「客房打扫、维修」权限：能做的那几样也不亮，写要什么权限；顺序固定 F9、F10、F11', () => {
    const list = tableStateActs('dirty', false);
    expect(list.map((x) => x.key)).toEqual(['F9', 'F10', 'F11']);
    expect(list[0]).toMatchObject({ name: '清洁完成', action: null, on: false, why: '要「客房打扫、维修」权限' });
    expect(list[2]).toMatchObject({ action: null, on: false, why: '要「客房打扫、维修」权限' });
  });
});
