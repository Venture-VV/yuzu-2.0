// 上一组可能刚关过餐饮。在自己的合成库里开启所需功能，保留原值，失败时也要还原。
import { expect, request, test as base, type APIRequestContext } from '@playwright/test';
import type { DiningAdmin } from '../src/shared/dining';

export const DEMO_PASSWORD = 'yuzu2026';

async function ownerRequest(): Promise<APIRequestContext> {
  const api = await request.newContext({ baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080' });
  try {
    const target = await api.get('/api/public/info');
    expect(target.ok()).toBe(true);
    const info = (await target.json()) as { env: string; instance: string };
    expect(['development', 'test']).toContain(info.env);
    expect(['dev', 'test']).toContain(info.instance);
    const r = await api.post('/api/auth/login', { data: { username: 'linlan', password: DEMO_PASSWORD } });
    if (!r.ok()) throw new Error(`店主登录失败（${r.status()}）`);
    return api;
  } catch (error) {
    await api.dispose();
    throw error;
  }
}

export function diningTest(options: { trackServed?: boolean; tablesEnabled?: boolean } = {}) {
  return base.extend<Record<never, never>, { diningOwner: APIRequestContext }>({
    diningOwner: [
      async ({}, use) => {
        const owner = await ownerRequest();
        try {
          const state = await owner.get('/api/admin/dining');
          expect(state.ok()).toBe(true);
          const { rules } = (await state.json()) as DiningAdmin;
          const wanted = { enabled: true, ...options };
          const keys = (Object.keys(wanted) as (keyof typeof wanted)[]).filter((k) => rules[k] !== wanted[k]);
          const change = async (values: typeof wanted) => {
            if (!keys.length) return;
            const data = Object.fromEntries(keys.map((key) => [key, values[key]]));
            expect((await owner.put('/api/admin/dining/rules', { data })).ok(), '切换合成库餐饮设置').toBe(true);
          };
          try {
            await change(wanted);
            await use(owner);
          } finally {
            await change(rules);
          }
        } finally {
          await owner.dispose();
        }
      },
      { scope: 'worker', auto: true },
    ],
  });
}
