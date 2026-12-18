// 房间价格表 5d-5「单间设置也能批量导入」（店主 2026-12-17：「这些房间的配置项应该都做到批量导入里面 不然我还有一个一个填」，
// docs/ROOM_PRICE_TABLE.md 第 6.4 节，JG51）：价格表导出、导入的同一个工作簿里第二张表「单间设置」，一间房一行。
//   · 导出：每间在用的房一行，填现在的值（显示名、几人间、楼层、区域、餐饮 / 水吧 / 果吧、不参加自动排房）；「属于哪一行」只读参考；
//   · 导入（与第一张表同一次预览、同一个事务、同一个操作编号、同一份摘要，锁里重算）：
//     没有这一张 → 单间设置一律不动；表里没列的房不动；只改已经在用的房（房只在第一张表的房号里建、停）；
//     显示名空着 = 用房号；几人间空着 = 跟这一行；点单三格都空 = 跟这一行，只填了一部分的空格照这一行现在的值；
//     楼层空着 = 不改；区域空着 = 不改（改了楼层、区域空着的清成不分区域），写「不分区域」= 清掉；不参加自动排房空着 = 不改；
//     楼层、区域要是空间台账里在用的名字，对不上、房号不在第一张表的、同一房号写了两次的 → 要先改表，整份不写；
//     这次新建、恢复的房（还不在用）这一张先不改，标黄提示下次导入再改。
//   · 写法照单间设置对话框（room-price-rooms.ts saveRoomSpace）：spaces 一行改显示名、几人间、楼层区域、点单开关，版本号加 1；
//     不参加自动排房照 room-center-futian.ts saveAutoExcluded：房态规则（settings）里那份清单加上、去掉这几间。
// 锁（docs/LOCKING.md「房间价格表」）：表里有不参加自动排房的，导入先取规则锁（lockSettings）再取台账锁——与休闲娱乐一键建同一个方向；
//   空间行由导入按 id 升序锁住，这里只在锁里重读、写。
import { ORDER_SWITCHES, ORDER_SWITCH_LABELS, effectiveOrderSwitches, type OrderSwitch } from '@shared/room-orders';
import { MAX_AUTO_EXCLUDED, normalizeRoomCenterRules, ROOM_CENTER_RULES_KEY } from '@shared/room-center-rules';
import { MAX_ROOM_DISPLAY_NAME, NO_ZONE, ROOM_SETTINGS_COLUMNS, ROOM_SETTINGS_SHEET, type RoomPriceTableView, type RoomSettingChange } from '@shared/room-groups';
import type { Db, Tx } from '../db';
import { writeAudit } from '../lib/audit';
import type { OpContext } from '../lib/context';
import { unprocessable } from '../lib/errors';
import { readSheet } from '../lib/sheet-read';
import { currentStoreId } from '../lib/store-context';
import { upsertSetting } from '../lib/store-settings';
import type { WbCell, WbSheet } from '../lib/xlsx';
import { loadRoomCenterRules, loadStoredRoomCenterRules } from './room-center-fees';

type Col = (typeof ROOM_SETTINGS_COLUMNS)[number];
export interface SettingsRow {
  row: number;
  cells: Record<Col, string>;
}
export interface SettingsSheet {
  rows: SettingsRow[];
}

const YES = '是';
const NO = '否';
const yesNo = (v: boolean) => (v ? YES : NO);

/** 读第二张表；文件里没有这一张（或是 CSV）为 null */
export function readRoomSettings(f: { csv?: string; xlsxBase64?: string }): SettingsSheet | null {
  if (f.csv !== undefined || !f.xlsxBase64) return null;
  let has = false;
  const isHeader = (cells: string[]) => cells.includes('房号') && cells.includes('显示名');
  const sheet = readSheet(f, {
    sheetName: ROOM_SETTINGS_SHEET,
    findHeader: isHeader,
    headerScan: 5,
    onWorkbook: (book) => {
      has = book.sheets.some((ws) => ws.name.trim() === ROOM_SETTINGS_SHEET);
    },
  });
  if (!has) return null;
  if (!isHeader(sheet.header)) throw unprocessable('IMPORT_KIND', `「${ROOM_SETTINGS_SHEET}」那一张认不出表头：要有「房号」「显示名」。请用价格表「导出」的那一份改好再导回来`);
  const at = new Map(sheet.header.map((h, i) => [h, i]));
  const rows: SettingsRow[] = [];
  for (const r of sheet.rows) {
    const cells = Object.fromEntries(ROOM_SETTINGS_COLUMNS.map((c) => [c, at.has(c) ? (r.cells[at.get(c)!] ?? '').normalize('NFKC').trim() : ''])) as Record<Col, string>;
    if (!cells['房号']) continue;
    cells['房号'] = cells['房号'].toUpperCase();
    rows.push({ row: r.row, cells });
  }
  return { rows };
}

/** 第一张表导入以后这间房在哪一行、主表给它的显示名 */
export interface MainRoom {
  categoryId: number | null;
  /** 这一行表里写的人数（空着为 null） */
  capacity: number | null;
}

/** 这次第一张表新建、恢复的房：建好以后是什么样（恢复的有原来那一行的编号，新建的建好以后按房号找） */
export interface FreshRoom {
  spaceId: number | null;
  displayName: string;
  capacity: number;
  /** 新建放哪一层；第一张表还要选楼层的为 null（那时整份已经拦下） */
  floorId: number | null;
}

interface SpaceNow {
  id: number;
  code: string;
  active: boolean;
  displayName: string;
  capacity: number;
  floorId: number;
  zoneId: number | null;
  orderOutlets: OrderSwitch[] | null;
  businessType: string;
}

/** 写一间房：照单间设置对话框的几格；excluded 为 null 不改 */
export interface SettingsWrite {
  /** 这次新建的房为 0：写的时候按房号找刚建好的那一间 */
  spaceId: number;
  code: string;
  displayName: string;
  capacity: number;
  floorId: number;
  zoneId: number | null;
  orderOutlets: OrderSwitch[] | null;
  /** 只有显示名、几人间、楼层区域、点单开关有变化时为 true */
  spaceChanged: boolean;
  excluded: boolean | null;
}

export interface SettingsPlan {
  changes: RoomSettingChange[];
  blocked: { code: string; row: number; reason: string }[];
  warns: { row: number; level: 'warn'; message: string }[];
  writes: SettingsWrite[];
}

const outletText = (o: OrderSwitch[] | null) => (o === null ? '跟这一行' : o.length ? o.map((x) => ORDER_SWITCH_LABELS[x]).join('、') : '都关了');

/**
 * 算第二张表要改什么（只读；导入在锁里用同一个函数重算）。
 * main：第一张表导入以后每个房号在哪一行；renamed：第一张表这次给的显示名（改名的、新建带中文名的）；fresh：这次新建、恢复的房（建好以后的样子）
 */
export async function planRoomSettings(
  db: Db,
  sheet: SettingsSheet,
  ctx: { table: RoomPriceTableView; main: Map<string, MainRoom>; renamed: Map<string, string>; fresh: Map<string, FreshRoom>; canRules: boolean },
): Promise<SettingsPlan> {
  const plan: SettingsPlan = { changes: [], blocked: [], warns: [], writes: [] };
  const store = currentStoreId();
  const floors = await db<{ id: number; code: string; name: string }[]>`SELECT id, code, name FROM floors WHERE store_id = ${store} AND active ORDER BY sort_order, code`;
  const zones = await db<{ id: number; floorId: number; name: string }[]>`
    SELECT z.id, z.floor_id, z.name FROM zones z JOIN floors f ON f.id = z.floor_id WHERE f.store_id = ${store} AND z.active ORDER BY z.id`;
  const floorName = new Map(floors.map((f) => [Number(f.id), f.name]));
  const zoneName = new Map(zones.map((z) => [Number(z.id), z.name]));
  const floorOf = (v: string) => floors.find((f) => f.name.trim() === v) ?? floors.find((f) => f.code.trim().toUpperCase() === v.toUpperCase());
  const codes = [...new Set(sheet.rows.map((r) => r.cells['房号']))];
  const spaces = new Map(
    (codes.length
      ? await db<SpaceNow[]>`
          SELECT id, code, active, display_name, capacity, floor_id, zone_id, order_outlets, business_type
          FROM spaces WHERE store_id = ${store} AND deleted_at IS NULL AND code IN ${db(codes)}`
      : []
    ).map((s) => [s.code, s]),
  );
  const restoredIds = [...ctx.fresh.values()].flatMap((x) => (x.spaceId === null ? [] : [x.spaceId]));
  const restored = new Map(
    (restoredIds.length
      ? await db<SpaceNow[]>`
          SELECT id, code, active, display_name, capacity, floor_id, zone_id, order_outlets, business_type FROM spaces WHERE store_id = ${store} AND id IN ${db(restoredIds)}`
      : []
    ).map((x) => [Number(x.id), x]),
  );
  const excludedNow = new Set((await loadRoomCenterRules(db)).autoExcluded);
  const rowOutlets = new Map([...ctx.table.groups.flatMap((g) => g.rows), ...ctx.table.ungrouped].map((r) => [r.categoryId, r.more.orderOutlets]));
  const seen = new Map<string, number>();
  for (const { row, cells } of sheet.rows) {
    const code = cells['房号'];
    const block = (reason: string) => plan.blocked.push({ code, row, reason: `「${ROOM_SETTINGS_SHEET}」第 ${row} 行：${reason}` });
    if (seen.has(code)) {
      block(`${code} 在第 ${seen.get(code)} 行也写了，一间房只写一行`);
      continue;
    }
    seen.set(code, row);
    const main = ctx.main.get(code);
    if (!main) {
      block(`${code} 不在第一张表的房号里：房间只在第一张表建、停，这一张只改已有房间的设置`);
      continue;
    }
    // 这次新建、恢复的房：照建好、恢复以后的样子比（同一个事务里建好就写）
    const fresh = ctx.fresh.get(code);
    let s: SpaceNow | undefined;
    if (fresh) {
      const was = fresh.spaceId === null ? undefined : restored.get(fresh.spaceId);
      if (was) s = { ...was, active: true };
      else if (fresh.floorId !== null)
        s = { id: 0, code, active: true, displayName: fresh.displayName, capacity: fresh.capacity, floorId: fresh.floorId, zoneId: null, orderOutlets: null, businessType: '' };
      else continue; // 第一张表还要选楼层：整份已经拦下
    } else s = spaces.get(code);
    if (!s?.active) {
      block(`${code} 在台账里不在用，请先在第一张表把它写进某一行`);
      continue;
    }
    // 显示名：空着 = 用房号；第一张表也改了这间的显示名、两边不一样的要先改表
    const name = cells['显示名'] || code;
    if ([...name].length > MAX_ROOM_DISPLAY_NAME) {
      block(`显示名最多 ${MAX_ROOM_DISPLAY_NAME} 个字`);
      continue;
    }
    const mainName = ctx.renamed.get(code);
    if (mainName !== undefined && (mainName || code) !== name) {
      block(`${code} 的显示名两张表不一样（第一张「${mainName || code}」、这一张「${name}」），请改成一样`);
      continue;
    }
    // 几人间：空着 = 跟这一行
    let capacity: number;
    if (!cells['几人间']) capacity = main.capacity ?? 1;
    else if (/^\d+$/.test(cells['几人间']) && Number(cells['几人间']) >= 1 && Number(cells['几人间']) <= 99) capacity = Number(cells['几人间']);
    else {
      block(`几人间要写 1–99 的整数（空着 = 跟这一行），现在是「${cells['几人间']}」`);
      continue;
    }
    // 楼层、区域：空着不改；改了楼层、区域空着的清成不分区域
    let floorId = Number(s.floorId);
    if (cells['楼层']) {
      const f = floorOf(cells['楼层']);
      if (!f) {
        block(`楼层「${cells['楼层']}」不在空间台账里（在用的有：${floors.map((x) => x.name).join('、') || '无'}），请先在空间台账建好或改成已有的名字`);
        continue;
      }
      floorId = Number(f.id);
    }
    let zoneId: number | null = s.zoneId === null ? null : Number(s.zoneId);
    if (cells['区域'] === NO_ZONE) zoneId = null;
    else if (cells['区域']) {
      const z = zones.find((x) => Number(x.floorId) === floorId && x.name.trim() === cells['区域']);
      if (!z) {
        block(
          `区域「${cells['区域']}」不在 ${floorName.get(floorId) ?? '这一层'} 里（空间台账里这一层在用的有：${
            zones
              .filter((x) => Number(x.floorId) === floorId)
              .map((x) => x.name)
              .join('、') || '无'
          }；不要区域写「${NO_ZONE}」）`,
        );
        continue;
      }
      zoneId = Number(z.id);
    } else if (floorId !== Number(s.floorId)) zoneId = null;
    // 点单：三格都空 = 跟这一行；填了一部分的，空的照这一行现在的值
    const switches = { restaurant: cells['餐饮'], water: cells['水吧'], fruit: cells['果吧'] } as Record<OrderSwitch, string>;
    const badSwitch = ORDER_SWITCHES.find((o) => switches[o] !== '' && switches[o] !== YES && switches[o] !== NO);
    if (badSwitch) {
      block(`${ORDER_SWITCH_LABELS[badSwitch]}要写「是」「否」或空着，现在是「${switches[badSwitch]}」`);
      continue;
    }
    let orderOutlets: OrderSwitch[] | null = null;
    if (ORDER_SWITCHES.some((o) => switches[o] !== '')) {
      const rowNow = effectiveOrderSwitches(main.categoryId === null ? null : (rowOutlets.get(main.categoryId) ?? null), null, s.businessType);
      orderOutlets = ORDER_SWITCHES.filter((o) => (switches[o] === '' ? rowNow.includes(o) : switches[o] === YES));
    }
    // 不参加自动排房：空着不改
    const ex = cells['不参加自动排房'];
    if (ex !== '' && ex !== YES && ex !== NO) {
      block(`不参加自动排房要写「是」「否」或空着，现在是「${ex}」`);
      continue;
    }
    const excludedBefore = s.id !== 0 && excludedNow.has(Number(s.id));
    const excluded = ex === '' ? null : ex === YES;
    // 改「不参加自动排房」与房态规则同一道门（settings.manage）；照原样（导出再导回）不算改
    if (excluded !== null && excluded !== excludedBefore && !ctx.canRules) {
      block(`${code} 改「不参加自动排房」要有店铺设置权限（与房态规则同一道门）：请让有权限的人导入，或这一格照原样、空着`);
      continue;
    }
    const add = (field: RoomSettingChange['field'], before: string, after: string) => {
      if (before !== after) plan.changes.push({ code, row, field, before, after, ...(fresh ? { fresh: true as const } : {}) });
    };
    // 第一张表改了显示名的，那一处已经列在「改了哪些格子」里，这里不重复
    if (mainName === undefined) add('显示名', s.displayName, name);
    add('几人间', s.capacity === null ? '' : String(s.capacity), String(capacity)); // 台账里空着的（RF37 补人数之前的老房）照「（空）」写，不写成 null
    add('楼层', floorName.get(Number(s.floorId)) ?? '', floorName.get(floorId) ?? '');
    add('区域', s.zoneId === null ? NO_ZONE : (zoneName.get(Number(s.zoneId)) ?? ''), zoneId === null ? NO_ZONE : (zoneName.get(zoneId) ?? ''));
    add('点单开关', outletText(s.orderOutlets), outletText(orderOutlets));
    if (excluded !== null) add('不参加自动排房', yesNo(excludedBefore), yesNo(excluded));
    const spaceChanged =
      (mainName === undefined && s.displayName !== name) ||
      Number(s.capacity) !== capacity ||
      Number(s.floorId) !== floorId ||
      (s.zoneId === null ? null : Number(s.zoneId)) !== zoneId ||
      JSON.stringify(s.orderOutlets) !== JSON.stringify(orderOutlets);
    if (spaceChanged || (excluded !== null && excluded !== excludedBefore))
      plan.writes.push({ spaceId: Number(s.id), code, displayName: mainName === undefined ? name : mainName || code, capacity, floorId, zoneId, orderOutlets, spaceChanged, excluded });
  }
  const excludedAfter = new Set<number | string>(excludedNow);
  for (const w of plan.writes) {
    if (w.excluded === true) excludedAfter.add(w.spaceId || `new:${w.code}`);
    else if (w.excluded === false) excludedAfter.delete(w.spaceId);
  }
  if (excludedAfter.size > MAX_AUTO_EXCLUDED && excludedAfter.size > excludedNow.size)
    plan.blocked.push({ code: '', row: 0, reason: `「${ROOM_SETTINGS_SHEET}」：不参加自动排房的房间最多 ${MAX_AUTO_EXCLUDED} 间，这样写有 ${excludedAfter.size} 间` });
  return plan;
}

/** 表里有没有写「不参加自动排房」（写了的导入要先取规则锁，见文件开头） */
export const touchesAutoExcluded = (sheet: SettingsSheet | null) => !!sheet?.rows.some((r) => r.cells['不参加自动排房'] !== '');

/** 照算好的写（导入的事务里、空间行与规则锁都已锁住、刚重算过） */
export async function writeRoomSettings(tx: Tx, plan: SettingsPlan, ctx: OpContext, note: string): Promise<void> {
  const at = ctx.at ?? new Date();
  // 这次新建的房：第一张表刚在同一个事务里建好，按房号找那一间
  for (const w of plan.writes.filter((x) => x.spaceId === 0)) {
    const [row] = await tx<{ id: number }[]>`
      SELECT id FROM spaces WHERE store_id = ${currentStoreId()} AND code = ${w.code} AND active AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`;
    if (!row) throw new Error(`单间设置：刚建的 ${w.code} 没找到`);
    w.spaceId = Number(row.id);
  }
  for (const w of plan.writes.filter((x) => x.spaceChanged))
    await tx`
      UPDATE spaces SET display_name = ${w.displayName}, capacity = ${w.capacity}, floor_id = ${w.floorId}, zone_id = ${w.zoneId},
             order_outlets = ${w.orderOutlets}, version = version + 1, updated_at = ${at}
      WHERE id = ${w.spaceId}`;
  const flips = plan.writes.filter((w) => w.excluded !== null);
  if (flips.length) {
    const before = await loadStoredRoomCenterRules(tx);
    const set = new Set(before.autoExcluded);
    for (const w of flips) {
      if (w.excluded) set.add(w.spaceId);
      else set.delete(w.spaceId);
    }
    const next = [...set].sort((a, b) => a - b);
    if (JSON.stringify(next) !== JSON.stringify([...before.autoExcluded].sort((a, b) => a - b))) {
      const after = normalizeRoomCenterRules({ ...before, autoExcluded: next });
      await upsertSetting(tx, ROOM_CENTER_RULES_KEY, after, ctx.actor.id);
      await writeAudit(tx, { staffId: ctx.actor.id, action: 'settings_updated', targetType: 'settings', detail: { key: ROOM_CENTER_RULES_KEY, before, after, note }, ip: ctx.ip });
    }
  }
  if (plan.changes.length)
    await writeAudit(tx, {
      staffId: ctx.actor.id,
      action: 'room_price_table',
      targetType: 'space',
      detail: { summary: `${note}：单间设置改 ${new Set(plan.changes.map((c) => c.code)).size} 间`, changes: plan.changes },
      ip: ctx.ip,
    });
}

/** 导出第二张表：每间在用的房一行，填现在的值；是 / 否 几格带下拉 */
export async function roomSettingsSheet(db: Db, table: RoomPriceTableView): Promise<WbSheet> {
  const store = currentStoreId();
  const floors = await db<{ id: number; name: string }[]>`SELECT id, name FROM floors WHERE store_id = ${store} AND active ORDER BY sort_order, code`;
  const zones = await db<{ id: number; name: string }[]>`SELECT z.id, z.name FROM zones z JOIN floors f ON f.id = z.floor_id WHERE f.store_id = ${store}`;
  const allFloors = await db<{ id: number; name: string }[]>`SELECT id, name FROM floors WHERE store_id = ${store}`;
  const floorName = new Map(allFloors.map((f) => [Number(f.id), f.name]));
  const zoneName = new Map(zones.map((z) => [Number(z.id), z.name]));
  const rows: { cells: (WbCell | string | number | null)[] }[] = [{ cells: ROOM_SETTINGS_COLUMNS.map((h, i): WbCell => ({ v: h, style: i === 1 ? 'optional' : 'required' })) }];
  // 与第一张表导出的行一致（归了组、设了收法的；没设收法、还没归组的不在第一张表里，这里也不列，免得原样导回说「不在第一张表」）
  for (const r of table.groups.flatMap((g) => g.rows.filter((x) => x.plan).map((x) => ({ x, group: g.name }))))
    for (const m of r.x.rooms) {
      const o = m.orderOutlets;
      rows.push({
        cells: [
          { v: m.code, style: 'body' },
          { v: r.group ? `${r.group} / ${r.x.name}` : r.x.name, style: 'note' },
          { v: m.displayName, style: 'body' },
          { v: m.capacity, style: 'body' },
          { v: floorName.get(m.floorId) ?? '', style: 'body' },
          { v: m.zoneId === null ? '' : (zoneName.get(m.zoneId) ?? ''), style: 'body' },
          ...ORDER_SWITCHES.map((s): WbCell => ({ v: o === null ? '' : yesNo(o.includes(s)), style: 'body' })),
          { v: yesNo(m.autoExcluded), style: 'body' },
        ],
      });
    }
  const last = rows.length;
  const floorList = floors.map((f) => f.name);
  return {
    name: ROOM_SETTINGS_SHEET,
    widths: [10, 26, 16, 8, 10, 12, 7, 7, 7, 14],
    rows,
    freezeRows: 1,
    validations: [
      { sqref: `G2:J${Math.max(2, last)}`, list: [YES, NO], prompt: '是 / 否；点单三格都空着 = 跟这一行；不参加自动排房空着 = 不改', error: '请写「是」「否」或空着' },
      ...(floorList.join(',').length <= 250 && floorList.length
        ? [{ sqref: `E2:E${Math.max(2, last)}`, list: floorList, prompt: '空间台账里在用的楼层；空着 = 不改', error: '请选空间台账里已有的楼层' }]
        : []),
      { sqref: `C2:C${Math.max(2, last)}`, prompt: '空着 = 用房号' },
      { sqref: `D2:D${Math.max(2, last)}`, prompt: '空着 = 跟这一行的人数' },
      { sqref: `F2:F${Math.max(2, last)}`, prompt: `空着 = 不改；写「${NO_ZONE}」清掉区域` },
    ],
  };
}
