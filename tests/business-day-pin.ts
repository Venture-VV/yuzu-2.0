// 用例库的营业日切换点挪到离现在最远的整点（0–12 点里挑）。
// 记录的时刻用的是数据库与门店系统的真实时间；用例在 beforeAll 里取一次「今天」、给技师上牌，
// 跑到后面的用例时可能已经过了切换（默认 06:00，北京 06:00 = UTC 22:00），营业日成了下一天，后面的用例跟着红。
// 挪开以后跑完整个文件也碰不到切换（tests/patrol.test.ts 起的做法；docs/VERIFICATION.md 第 6 节 2026-12-15）。
import { minuteOfDay } from '../src/shared/business-date';
import { api, type TestContext } from './helpers';

/** 0–12 点里离此刻（门店时区）最远的整点 */
export function farStartHour(timeZone: string, now = new Date()): number {
  const minuteNow = minuteOfDay(now, timeZone);
  const distance = (h: number) => {
    const d = (((minuteNow - h * 60) % 1440) + 1440) % 1440;
    return Math.min(d, 1440 - d);
  };
  return Array.from({ length: 13 }, (_, h) => h).sort((a, b) => distance(b) - distance(a))[0]!;
}

/** 把这个用例库的营业日切换点挪到离现在最远的整点；返回挪到的钟点。要在取「今天」、上牌之前调 */
export async function pinBusinessDayAwayFromNow(ctx: TestContext): Promise<number> {
  const startHour = farStartHour(ctx.config.timezone);
  const r = await api(ctx.app, ctx.owner, 'PUT', '/api/settings', { businessDayStartHour: startHour });
  if (r.status !== 200) throw new Error(`营业日切换点没改成：${r.status} ${JSON.stringify(r.body)}`);
  return startHour;
}
