// 新版收银台换到原地址之前补的（8.3.21，docs/FRONTLINE_MERGE.md）里的纯逻辑（src/client/features/frontline/cashierDeskModel.ts）：
// ① 发放签赠发给手牌上的会员（giftMemberOf）：散客没有；冻结的会员列出来但不能发；没档阶的按 0；
// ② 补的几条命令（结账记录、找客人、发放签赠）在「/」命令里，不占 F1–F12，F 键位照 demo 不变。秒级，不连数据库。

import { expect } from 'vitest';
import { test } from './steps';
import type { VisitDetail } from '../src/shared/frontdesk';
import { CMDS, giftMemberOf } from '../src/client/features/frontline/cashierDeskModel';

const member = (over: Partial<NonNullable<VisitDetail['member']>> = {}): NonNullable<VisitDetail['member']> => ({
  id: 7,
  memberNo: 'M0007',
  name: '林会员',
  phone: '13800001234',
  gender: null,
  status: 'active',
  principalBalance: 10000,
  bonusBalance: 500,
  ...over,
});
const grade = (g: number) => ({ grade: g }) as unknown as NonNullable<VisitDetail['memberGrade']>;

test('giftMemberOf：发放签赠发给手牌上的会员', async ({ step }) => {
  await step('散客（手牌上没有会员）没有可发的人', () => expect(giftMemberOf({ member: null, memberGrade: null })).toBeNull());

  await step('会员：卡号、姓名、手机、档阶照抄，在用的能发', () =>
    expect(giftMemberOf({ member: member(), memberGrade: grade(4) })).toEqual({ id: 7, memberNo: 'M0007', name: '林会员', phone: '13800001234', grade: 4, usable: true }),
  );

  await step('冻结的会员照样列出来、但不能发；没有档阶的按 0；没留手机号的照抄 null', () =>
    expect(giftMemberOf({ member: member({ status: 'frozen', phone: null }), memberGrade: null })).toEqual({ id: 7, memberNo: 'M0007', name: '林会员', phone: null, grade: 0, usable: false }),
  );
});

test('补的命令不改 demo 的 F 键位', async ({ step }) => {
  await step('结账记录、找客人、发放签赠都在命令里，没有 F 键', () => {
    for (const [id, name] of [
      ['records', '结账记录'],
      ['find', '找客人'],
      ['gift', '发放签赠'],
    ] as const) {
      const c = CMDS.find((x) => x.id === id);
      expect(c, id).toMatchObject({ name, key: '' });
    }
  });
  await step('F 键还是原来的键位、在最前面；F2 促销藏起来了，F2 给了外出（收银台改版 CX59 G1；外出改版 AW5，店主 2026-12-13）', () => {
    expect(CMDS.slice(0, 12).map((c) => c.key)).toEqual(['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12']);
    // F2 只有外出一条（促销没接上，照旧藏着；上线时另找键，AW5）
    expect(CMDS.filter((c) => c.key === 'F2').map((c) => c.id)).toEqual(['away']);
    expect(CMDS.find((c) => c.key === 'F9')?.name).toBe('打单'); // 8.3.27 I04 打单并锁单；XD8（店主 2026-12-20）起和仅打单、锁单并成一条，F9 先问
    expect(CMDS.find((c) => c.key === 'F12')?.name).toBe('结账');
  });
});
