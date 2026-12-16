// CX97（店主 2026-12-16，秒级，不连数据库）：团员结账以后门票停在哪儿的那一句（`leaveTicketText`）。
// 平常「门票停在此刻」；反结账重结的门票已按第一次结账那一刻计（不往后挪），写出那一刻（门店时区，不按进程时区）。
import { expect } from 'vitest';
import { test } from './steps';
import { leaveTicketText } from '../src/shared/group-reception';

const TZ = 'Asia/Shanghai';
// 2026-12-14 16:27（北京时间）= 08:27Z
const FIRST = '2026-12-14T08:27:00.000Z';

test('leaveTicketText：团员结账以后门票停在哪儿', async ({ step }) => {
  await step('没有反结账重结的：门票停在此刻（一张、几张都一样）', () => {
    expect(leaveTicketText([{ tagCode: 'B8191', ticketFixedAt: null }], TZ)).toBe('门票停在此刻');
    expect(leaveTicketText([{ tagCode: 'B8191' }, { tagCode: 'B8193', ticketFixedAt: null }], TZ)).toBe('门票停在此刻');
  });
  await step('一张反结账重结的：写第一次结账那一刻，按门店时区（进程是 UTC，也写 16:27 不写 08:27）', () => {
    expect(leaveTicketText([{ tagCode: 'B8192', ticketFixedAt: FIRST }], TZ)).toBe('门票按第一次结账 12-14 16:27 计');
  });
  await step('跨零点：门店时区的日子（UTC 还是前一天）', () => {
    expect(leaveTicketText([{ tagCode: 'B8192', ticketFixedAt: '2026-12-14T16:30:00.000Z' }], TZ)).toBe('门票按第一次结账 12-15 00:30 计');
  });
  await step('几张一起：都反结账重结的列每张；有的是有的不是，两样都写', () => {
    expect(
      leaveTicketText(
        [
          { tagCode: 'B8192', ticketFixedAt: FIRST },
          { tagCode: 'B8193', ticketFixedAt: '2026-12-14T09:05:00.000Z' },
        ],
        TZ,
      ),
    ).toBe('门票按第一次结账计（B8192 12-14 16:27、B8193 12-14 17:05）');
    expect(
      leaveTicketText(
        [
          { tagCode: 'B8191', ticketFixedAt: null },
          { tagCode: 'B8192', ticketFixedAt: FIRST },
        ],
        TZ,
      ),
    ).toBe('门票停在此刻（反结账重结的按第一次结账计：B8192 12-14 16:27）');
  });
});
