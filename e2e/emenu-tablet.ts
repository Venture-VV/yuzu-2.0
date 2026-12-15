// 平板点餐的进门步骤（电子菜单第 E4 批起，docs/EMENU_MENUS.md 第 7 节）：旧起始页（客人自己填手牌、桌号、人数）删了，
// 平板打开是锁着的选桌页 → 服务员输点单密码解锁 → 选这一餐的菜单 → 点空桌交给客人 → 欢迎页填手牌、人数（桌号带上）→ 菜单。
// 拦在浏览器里的合成用例用 mockDesk 补上选桌页的几个接口（一份菜单、几张空桌），再用 enterViaDesk 走一遍；
// 选桌页本身（分区、清台、改人数……）的用例在 e2e/emenu-desk.spec.ts。
import { expect, type BrowserContext, type Page } from '@playwright/test';
import type { TabletMenus, TabletTables } from '../src/shared/emenu-menus';

/** 合成接口里服务员的点单密码 */
export const DESK_PIN = '246810';

const DESK_PATHS = /^\/api\/emenu\/(menus|tables|staff-check|tables\/\d+\/(open|resume|clear|edit))$/;

/**
 * 补上选桌页的合成接口：这一餐一份菜单（id 7）、空桌 tables（默认 A01，id 从 1 起）；点单密码 DESK_PIN 才解锁；开台一律成。
 * 要在用例自己的 `**\/api/emenu/**` 拦截之后注册（后注册的先匹配），只接选桌页这几条，别的照旧落到用例自己的拦截。
 * 返回开台请求的记录。
 */
export async function mockDesk(target: Page | BrowserContext, tables: string[] = ['A01']): Promise<Record<string, unknown>[]> {
  const opens: Record<string, unknown>[] = [];
  const menus: TabletMenus = { meal: { key: 'lunch', name: '午餐', until: 870 }, menus: [{ id: 7, name: '大厅', nameEn: '' }] };
  const list: TabletTables = {
    menuId: 7,
    tables: tables.map((name, i) => ({
      id: i + 1,
      name,
      group: /^[a-z]/i.test(name) ? name[0]!.toUpperCase() : '其他',
      state: 'free',
      area: '大厅',
      buffet: false,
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
          json: { sessionId: 900 + Number(open[1]), tableName: name, guests: body.guests, buffet: false, tag: body.visitId ? { visitId: body.visitId, code: body.tagCode } : null },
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

/** 解锁、点空桌交给客人：停在欢迎页（还没点「开始点餐」） */
export async function handTable(page: Page, table = 'A01', pin = DESK_PIN): Promise<void> {
  await unlockDesk(page, pin);
  await page.getByTestId(`emenu-desk-table-${table}`).click();
  await expect(page.getByTestId('emenu-start')).toBeVisible();
}

/** 欢迎页 → 客人输手牌、人数 → 进菜单（桌号是服务员选的，带上了） */
export async function fillWelcome(page: Page, { tag = '8060', guests = '2' }: { tag?: string; guests?: string } = {}): Promise<void> {
  await page.getByTestId('emenu-start').click();
  for (const d of tag) await page.getByTestId(`emenu-key-${d}`).click();
  await page.getByTestId('emenu-field-guests').click();
  for (const d of guests) await page.getByTestId(`emenu-key-${d}`).click();
  await page.getByTestId('emenu-ask-go').click();
  await expect(page.getByTestId('emenu-header')).toBeVisible();
}

/** 选桌页走一遍进菜单：解锁 → 点空桌 → 欢迎页填手牌、人数 */
export async function enterViaDesk(page: Page, opts: { table?: string; tag?: string; guests?: string; pin?: string } = {}): Promise<void> {
  await handTable(page, opts.table, opts.pin);
  await fillWelcome(page, opts);
}

/** 工作台的预览（/emenu?studio=<码>）没有选桌页：直接是欢迎页，手牌、桌号、人数都填（不找真的客人） */
export async function enterPreview(page: Page): Promise<void> {
  await page.getByTestId('emenu-start').click();
  for (const d of '8060') await page.getByTestId(`emenu-key-${d}`).click();
  await page.getByTestId('emenu-field-table').click();
  await page.getByTestId('emenu-key-clear').click();
  for (const d of '01') await page.getByTestId(`emenu-key-${d}`).click();
  await page.getByTestId('emenu-field-guests').click();
  await page.getByTestId('emenu-key-2').click();
  await page.getByTestId('emenu-ask-go').click();
  await expect(page.getByTestId('emenu-header')).toBeVisible();
}
