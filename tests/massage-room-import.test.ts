// 合成价格表 → 预览、导入、生效 → 实际排房 → 批量登记。逐项限制和大堂例外不能只在页面生效。
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildWorkbook } from '../src/server/lib/xlsx';
import { readXlsx } from '../src/server/lib/xlsx-read';
import { priceSheet as exportSheet } from '../src/server/modules/price-catalog/sheet-io';
import { parsePriceCatalog } from '../src/server/modules/price-catalog/parse';
import { priceSheet } from './price-workbook';
import { api, setup, type TestContext } from './helpers';
import type { PriceCatalogSet, PriceImportPreview } from '../src/shared/price-catalog';
import type { Catalog } from '../src/shared/types';
import type { RoomCenterBoard } from '../src/shared/room-center';
import { massageFits } from '../src/shared/massage-rooms';
import { autoArrange, blankRow } from '../src/client/features/frontline/roomArrangeModel';

const cols = ['板块分类', '编号', '项目名称', '类型', '时长', '专业价', '资深价', '核心针对人群', '服务操作内容', '项目亮点'];
const workbook = (data: string[][], legacy = false) =>
  buildWorkbook([
    priceSheet('按摩及助浴价格', [
      legacy ? cols : [...cols, '支持房型'],
      ...data.map(([section, venue, types], i) => [section!, i + 1, '合成康美' + i, venue!, '60min', 198, '', '', '', '', types ?? '']),
    ]),
  ]);
const parse = (buf: Buffer) => parsePriceCatalog(readXlsx(buf), { only: 'massage' });
let ctx: TestContext;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => ctx.close());

it('旧表类型与新表支持房型，多种写法去重，未知和冲突要定位行列', () => {
  const old = parse(
    workbook(
      [
        ['加项', 'sPa 房/头疗房'],
        ['SPA', '房间'],
      ],
      true,
    ),
  );
  expect(old.issues.filter((i) => i.level === 'error')).toEqual([]);
  expect(old.entries[0]?.massageRoomTypes).toEqual(['SPA', '头疗']);
  expect(old.entries[1]?.massageRoomTypes).toBeUndefined();
  const wrong = parse(
    workbook([
      ['SPA', '房间', '按摩房'],
      ['加项', '房间', '头疗房、客房'],
      ['加项', '房间', '未知房'],
      ['助浴', '浴区', 'SPA房'],
    ]),
  );
  expect(wrong.issues.filter((i) => i.level === 'error').map((i) => [i.row, i.field])).toEqual([2, 3, 4, 5].map((n) => [n, '支持房型']));
  const entry = parse(workbook([['加项', '头疗房', '按摩房、踩背房/按摩房']])).entries[0]!;
  expect(entry.massageRoomTypes).toEqual(['按摩', '踩背']);
  expect(parse(buildWorkbook([exportSheet('massage', [entry], '合成')])).entries[0]?.massageRoomTypes).toEqual(entry.massageRoomTypes);
});

it('现行表对接、前后端限制一致，错误整批回滚，三位同房一次出单，重提不重复', async () => {
  const file = {
    fileName: '合成.xlsx',
    sheet: 'massage',
    xlsxBase64: workbook([
      ['SPA', '房间'],
      ['大堂按摩', '大堂/房间'],
      ['加项', '房间', '足浴房'],
      ['头疗房', '房间'],
      ['护理', '浴区'],
    ]).toString('base64'),
  };
  const url = '/api/admin/price-catalog';
  const p = await api<PriceImportPreview & { digest: string }>(ctx.app, ctx.owner, 'POST', url + '/import/preview', file);
  expect(p.body.errorCount).toBe(0);
  const draft = await api<PriceCatalogSet>(ctx.app, ctx.owner, 'POST', url + '/import', { ...file, previewDigest: p.body.digest, opKey: randomUUID() });
  expect(draft.status).toBe(201);
  expect(draft.body.entries.find((e) => e.section === '加项')?.massageRoomTypes).toEqual(['足浴']);
  const activate = await api(ctx.app, ctx.owner, 'POST', url + '/activate', { draftId: draft.body.id, countReason: '合成的排房演练', opKey: randomUUID() });
  expect(activate.status, JSON.stringify(activate.body.error)).toBe(200);
  const items = (await api<Catalog>(ctx.app, ctx.owner, 'GET', '/api/catalog')).body.items;
  const [spa, lobby, extra, head, bath] = [0, 1, 2, 3, 4].map((i) => items.find((it) => it.name === '合成康美' + i)!);
  expect(extra!.massageRoomTypes).toEqual(['足浴']);
  for (const [item, allowed] of [
    [spa!, ['SPA']],
    [lobby!, ['SPA', '按摩', '踩背', '头疗', '足浴', '投影足浴', '休息大厅', '轰趴房']],
    [extra!, ['足浴']],
    [head!, ['头疗']],
    [bath!, []],
  ] as const) {
    const types = ['SPA', '按摩', '踩背', '头疗', '足浴', '投影足浴', '休息大厅', '轰趴房', '客房', '电竞房', '娱乐室', '虫洞'];
    expect(types.filter((t) => massageFits(item, t))).toEqual(allowed);
  }
  const csv = [
    '楼层,区域字母,编码,业态,容量(人),建议显示名,面积,编码图原始标注,备注',
    'L3,S,S301,SPA,3,合成SPA,,S301,',
    'L3,M,M301,按摩,3,合成按摩,,M301,',
    'L3,P,P301,派对房,3,合成轰趴房,,P301,',
  ].join('\r\n');
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/imports', { kind: 'spaces', fileName: 'spaces.csv', csv, encoding: 'UTF-8', clientKey: randomUUID() })).status).toBe(201);
  const board = async () => (await api<RoomCenterBoard>(ctx.app, ctx.clerk, 'GET', '/api/room-center')).body.rooms;
  const rooms = await board();
  const s = rooms.find((r) => r.code === 'S301')!,
    m = rooms.find((r) => r.code === 'M301')!;
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'W', from: 1, to: 4, width: 3, zone: 'female' })).status).toBe(200);
  const tags = ['W001', 'W002', 'W003'];
  for (const tagCode of [...tags, 'W004'])
    expect((await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode, zone: 'female' }] })).status).toBe(201);
  const party = rooms.find((r) => r.code === 'P301')!;
  const partyPath = `/api/room-center/rooms/${party.spaceId}`;
  const local = { ...blankRow('local'), tag: 'W004', itemId: lobby!.id };
  expect(autoArrange([local], { items, rooms: [party], now: Date.now(), defaultMinutes: 60, capacityCheck: true }, { excluded: new Set() }).seats.size).toBe(0);
  const addLocal = () =>
    api(ctx.app, ctx.clerk, 'POST', partyPath + '/register', {
      clientKey: randomUUID(),
      tagCode: 'W004',
      itemId: lobby!.id,
      quantity: 1,
      tier: 'standard',
      start: 'later',
      awaitTech: true,
      callType: 'rotation',
      expectedTotal: 19800,
    });
  expect((await addLocal()).body.error?.code).toBe('PARTY_NOT_OPEN');
  const rows = tags.map((tag, i) => ({ ...blankRow(tag), tag, itemId: i === 0 ? lobby!.id : spa!.id }));
  const plan = autoArrange(rows, { items, rooms, now: Date.now(), defaultMinutes: 60, capacityCheck: true }, { excluded: new Set() });
  expect(tags.map((t) => plan.seats.get(t)?.room.code)).toEqual(['S301', 'S301', 'S301']);
  const body = {
    clientKey: randomUUID(),
    start: 'later',
    rows: rows.map((r) => ({ spaceId: s.spaceId, tagCode: r.tag, itemId: r.itemId, callType: 'rotation', autoRoom: true, awaitTech: true, expectedTotal: 19800 })),
  };
  const submit = (req: unknown) => api(ctx.app, ctx.clerk, 'POST', '/api/room-center/arrange-batch', req);
  const bad = await submit({ ...body, clientKey: randomUUID(), rows: body.rows.map((r, i) => (i === 2 ? { ...r, spaceId: m.spaceId } : r)) });
  expect(bad.body.error?.code, JSON.stringify(bad.body.error)).toBe('ROOM_NOT_FOR_ITEM');
  expect((await board()).every((r) => !r.guests.length)).toBe(true);
  const ok = await submit(body);
  expect(ok.status, JSON.stringify(ok.body.error)).toBe(200);
  expect((await submit(body)).status).toBe(200);
  expect(
    (await board())
      .find((r) => r.code === 'S301')!
      .guests.map((g) => g.tagCode)
      .sort(),
  ).toEqual(tags);
  const open = await api(ctx.app, ctx.clerk, 'POST', partyPath + '/usage', { clientKey: randomUUID(), tagCode: 'W004', guests: 1, note: '' });
  expect(open.status, JSON.stringify(open.body.error)).toBe(200);
  const added = await addLocal();
  expect(added.status, JSON.stringify(added.body.error)).toBe(200);
  expect((await board()).find((r) => r.code === 'P301')?.guests.map((g) => g.tagCode)).toEqual(['W004']);
});
