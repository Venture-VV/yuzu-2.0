// 平板点餐的进门步骤（电子菜单第 E4 批起，docs/EMENU_MENUS.md 第 7 节）：旧起始页（客人自己填手牌、桌号、人数）删了，
// 平板打开是锁着的选桌页 → 服务员输点单密码解锁 → 选这一餐的菜单 → 点空桌、开台框里填人数（收费区的桌连手牌）开台
// → 交给客人：欢迎页是氛围大图，点一下进菜单（店主 2026-12-16 MU43，原来是客人在欢迎页填手牌、人数）。
// 拦在浏览器里的合成用例用 mockDesk 补上选桌页的几个接口（一份菜单、几张空桌），再用 enterViaDesk 走一遍；
// 选桌页本身（分区、清台、改人数……）的用例在 e2e/emenu-desk.spec.ts。
import { expect, type BrowserContext, type Page } from '@playwright/test';
import type { TabletMenus, TabletTables } from '../src/shared/emenu-menus';

/** 合成接口里服务员的点单密码 */
export const DESK_PIN = '246810';

const DESK_PATHS = /^\/api\/emenu\/(menus|tables|staff-check|tables\/\d+\/(open|resume|clear|edit))$/;

/**
 * 补上选桌页的合成接口：这一餐一份菜单（id 7）、空桌 tables（默认 A01，id 从 1 起）；点单密码 DESK_PIN 才解锁；开台一律成。
 * buffet 里的桌在自助位置（开台框里不出手牌那一格，开成自助桌）。
 * 要在用例自己的 `**\/api/emenu/**` 拦截之后注册（后注册的先匹配），只接选桌页这几条，别的照旧落到用例自己的拦截
 * （开台框核对手牌的 `/api/emenu/guest` 也落到用例自己的拦截）。返回开台请求的记录。
 */
export async function mockDesk(target: Page | BrowserContext, tables: string[] = ['A01'], { buffet = [] }: { buffet?: string[] } = {}): Promise<Record<string, unknown>[]> {
  const opens: Record<string, unknown>[] = [];
  const menus: TabletMenus = { meal: { key: 'lunch', name: '午餐', until: 870 }, menus: [{ id: 7, name: '大厅', nameEn: '' }] };
  const list: TabletTables = {
    menuId: 7,
    tables: tables.map((name, i) => ({
      id: i + 1,
      name,
      group: /^[a-z]/i.test(name) ? name[0]!.toUpperCase() : '其他',
      state: 'free',
      area: buffet.includes(name) ? '自助区' : '大厅',
      buffet: buffet.includes(name),
      guests: null,
      tags: [],
      since: null,
      orders: 0,
    })),
  };
  await target.route(
    (url) => DESK_PATHS.test(url.pathname),
    (route, request) => {
      const path = new URL(request.url()).pathname;
      if (path === '/api/emenu/menus') return route.fulfill({ json: menus });
      if (path === '/api/emenu/tables') return route.fulfill({ json: list });
      if (path === '/api/emenu/staff-check') {
        const pin = (request.postDataJSON() as { pin?: string }).pin;
        return pin === DESK_PIN ? route.fulfill({ json: { ok: true, displayName: '服务员' } }) : route.fulfill({ status: 403, json: { error: { code: 'PIN_INVALID', message: '点单密码不正确' } } });
      }
      const open = /^\/api\/emenu\/tables\/(\d+)\/open$/.exec(path);
      if (open) {
        const body = request.postDataJSON() as Record<string, unknown>;
        opens.push(body);
        const name = list.tables[Number(open[1]) - 1]?.name ?? 'A01';
        return route.fulfill({
          json: { sessionId: 900 + Number(open[1]), tableName: name, guests: body.guests, buffet: buffet.includes(name), tag: body.visitId ? { visitId: body.visitId, code: body.tagCode } : null },
        });
      }
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: '没有' } } });
    },
  );
  return opens;
}

/** 锁着的选桌页 → 输点单密码解锁 */
export async function unlockDesk(page: Page, pin = DESK_PIN): Promise<void> {
  await expect(page.getByTestId('emenu-desk-locked')).toBeVisible();
  await page.getByTestId('emenu-desk-pin').fill(pin);
  await page.getByTestId('emenu-desk-unlock').click();
  await expect(page.getByTestId('emenu-desk')).toBeVisible();
}

/** 开台框（MU43）：填人数，收费区的桌连手牌（自助位置没有那一格），点「开台，交给客人」 */
export async function fillOpen(page: Page, { tag = '8060', guests = '2' }: { tag?: string; guests?: string } = {}): Promise<void> {
  await expect(page.getByTestId('emenu-desk-open')).toBeVisible();
  await page.getByTestId('emenu-desk-open-guests').fill(guests);
  if (await page.getByTestId('emenu-desk-open-tag').isVisible()) await page.getByTestId('emenu-desk-open-tag').fill(tag);
  await page.getByTestId('emenu-desk-open-ok').click();
}

/** 解锁、点空桌、开台框里填人数（收费区的桌连手牌）开台：停在交给客人的欢迎页（还没点） */
export async function handTable(page: Page, { table = 'A01', tag = '8060', guests = '2', pin = DESK_PIN }: { table?: string; tag?: string; guests?: string; pin?: string } = {}): Promise<void> {
  await unlockDesk(page, pin);
  await page.getByTestId(`emenu-desk-table-${table}`).click();
  await fillOpen(page, { tag, guests });
  await expect(page.getByTestId('emenu-start')).toBeVisible();
}

/** 欢迎页（氛围大图）点一下进菜单：客人什么都不用填（MU43） */
export async function tapWelcome(page: Page): Promise<void> {
  await page.getByTestId('emenu-start').click();
  await expect(page.getByTestId('emenu-header')).toBeVisible();
}

/** 选桌页走一遍进菜单：解锁 → 点空桌开台（人数、手牌）→ 欢迎页点一下 */
export async function enterViaDesk(page: Page, opts: { table?: string; tag?: string; guests?: string; pin?: string } = {}): Promise<void> {
  await handTable(page, opts);
  await tapWelcome(page);
}

/** 工作台的预览（/emenu?studio=<码>）没有选桌页：直接是欢迎页，与客人一样点一下进菜单（样例客人 A8060、桌 A01，不找真的客人） */
export async function enterPreview(page: Page): Promise<void> {
  await tapWelcome(page);
}
