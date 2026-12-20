// 浏览器用例的营业日切换点挪开（与 tests/business-day-pin.ts 同一做法，#925）。
// 一条浏览器用例要跑几十秒到几分钟：前面给技师上牌、结账，后面按「今天」派钟、看看板。碰上营业日切换
// （默认 06:00，北京 06:00 = UTC 22:00），后面那几步已经是下一个营业日，技师算「今天还没上牌」、看板上「今天」没有那张单，
// 用例跟着红（docs/VERIFICATION.md 第 6 节 2026-12-20，#923 的列车）。
// 每条用例开始前把切换点挪到离现在最远的整点，结束后改回原来的：同一条通道里别的文件共用这一台门店系统，一定改回。
// 切换点原来是 6 点时，挪的时候当前营业日不变：现在在 6 点前挪到 12 点，在 6–12 点挪到 0 点，在 12 点后挪到更早的整点。
import { request, test } from '@playwright/test';
import { minuteOfDay } from '../src/shared/business-date';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:8080';

/** 0–12 点里离此刻（门店时区）最远的整点 */
function farStartHour(timeZone: string, now = new Date()): number {
  const minute = minuteOfDay(now, timeZone);
  let best = 0;
  let bestGap = -1;
  for (let hour = 0; hour <= 12; hour += 1) {
    const d = Math.abs(minute - hour * 60);
    const gap = Math.min(d, 1440 - d);
    if (gap > bestGap) [best, bestGap] = [hour, gap];
  }
  return best;
}

async function ownerApi() {
  const api = await request.newContext({ baseURL: BASE });
  const r = await api.post('/api/auth/login', { data: { username: 'linlan', password: 'yuzu2026' } });
  if (!r.ok()) throw new Error(`店主登录失败（${r.status()}）`);
  return api;
}

async function setStartHour(api: Awaited<ReturnType<typeof ownerApi>>, hour: number) {
  const r = await api.put('/api/settings', { data: { businessDayStartHour: hour } });
  if (!r.ok()) throw new Error(`营业日切换点没改成 ${hour} 点（${r.status()}）：${await r.text()}`);
}

/** 在文件或 describe 顶上调：这里的每条用例跑的时候营业日切换点离现在最远，跑完改回原来的 */
export function pinBusinessDayAwayFromNow() {
  let saved: number | null = null;
  test.beforeEach(async () => {
    const api = await ownerApi();
    try {
      const { timezone } = (await (await api.get('/api/ping')).json()) as { timezone: string };
      const settings = await api.get('/api/settings');
      if (!settings.ok()) throw new Error(`读不到门店设置（${settings.status()}）`);
      saved = ((await settings.json()) as { businessDayStartHour: number }).businessDayStartHour;
      await setStartHour(api, farStartHour(timezone));
    } finally {
      await api.dispose();
    }
  });
  test.afterEach(async () => {
    if (saved === null) return;
    const api = await ownerApi();
    try {
      await setStartHour(api, saved);
      saved = null;
    } finally {
      await api.dispose();
    }
  });
}
