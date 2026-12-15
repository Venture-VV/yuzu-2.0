// 补单没填手工单号时记的单号（src/shared/backfill.ts 的 supplementSlipNo）：BD-月日-时分。
// 8.3.43 房态补单在服务端算，按门店时区，不看服务器进程的时区；补单表的单号只许字母、数字、短横线。
import { expect } from 'vitest';
import { test } from './steps';
import { SLIP_NO_PATTERN, supplementSlipNo } from '../src/shared/backfill';

test('补单的默认单号', async ({ step }) => {
  await step('传了门店时区按门店时区写月日、时分（跨日、跨年也按门店那一天）', () => {
    expect(supplementSlipNo(new Date('2026-12-04T07:14:30Z'), 'Asia/Shanghai')).toBe('BD-1204-1514');
    expect(supplementSlipNo(new Date('2026-12-31T16:30:00Z'), 'Asia/Shanghai')).toBe('BD-0101-0030');
    expect(supplementSlipNo(new Date('2026-12-04T15:59:00Z'), 'Asia/Shanghai')).toBe('BD-1204-2359');
    // 别的门店时区照传进去的写，和用例进程（UTC）的时区无关
    expect(supplementSlipNo(new Date('2026-12-04T07:14:30Z'), 'Etc/GMT+10')).toBe('BD-1203-2114');
  });
  await step('写出来的都过得了补单表的单号约束', () => {
    for (const at of ['2026-01-01T00:00:00Z', '2026-06-15T12:34:00Z', '2026-12-31T23:59:00Z']) {
      expect(supplementSlipNo(new Date(at), 'Asia/Shanghai')).toMatch(SLIP_NO_PATTERN);
      expect(supplementSlipNo(new Date(at), 'Etc/GMT+10')).toMatch(SLIP_NO_PATTERN);
    }
  });
});
