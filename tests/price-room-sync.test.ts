// 重点观察：全品类价目表导入分类存疑确认、切换生效自动同步「按摩项目分类」与「房间 → 项目与房间」（保留首选），
// 以及在房间面板 / 单项单独设 / 改归类后双向回写价目表并实时影响排房；到期 2027-02-19；来源 PR #868
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { buildWorkbook } from '../src/server/lib/xlsx';
import type { ItemRoomGroupsAdmin } from '../src/shared/item-room-groups';
import type { PriceActivateResult, PriceCatalogSet, PriceImportPreview } from '../src/shared/price-catalog';
import type { RoomCategoriesAdmin, RoomCenterBoard } from '../src/shared/room-center';
import type { Catalog } from '../src/shared/types';
import { api, setup, type TestContext } from './helpers';
import { priceSheet } from './price-workbook';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => ctx.close());

it('导入存疑拦截 → 人工确认分类并生效同步「按摩项目分类」与「房间 → 项目与房间」（保留首选）→ 面板放宽/收窄与单项单独设双向生效', async () => {
  // 1. 预先建立部分旧「按摩项目分类」与原有「首选」设置，模拟门店真实存量状态
  for (const name of ['康疗', 'SPA', '面护', '大堂按摩', '足浴包房', 'SPA头疗', '助浴']) {
    expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/item-room-groups', { name })).status).toBe(200);
  }
  const catsBefore = (await api<RoomCategoriesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/room-categories')).body.categories;
  const spaCat = catsBefore.find((c) => c.businessTypes.includes('SPA'))!;
  const footCat = catsBefore.find((c) => c.businessTypes.includes('足浴'))!;
  const massageCat = catsBefore.find((c) => c.businessTypes.includes('按摩'))!;
  const hallCat = catsBefore.find((c) => c.source === 'hall')!;
  // 预设 SPA 房的首选为「面护」；足浴房只做「足浴包房」
  expect(
    (
      await api(ctx.app, ctx.owner, 'PUT', '/api/admin/room-item-matrix', {
        types: [
          { categoryId: spaCat.id, categories: ['SPA', '面护'], preferred: ['面护'] },
          { categoryId: footCat.id, categories: ['足浴包房'], preferred: ['足浴包房'] },
        ],
      })
    ).status,
  ).toBe(200);

  // 2. 上传新版表格（含新板块「康养」、SPA 拆分「头疗入静」、足疗拆分「大堂/足浴」与「足浴」、面护、助浴）
  const sheet = priceSheet(
    'Sheet1',
    [
      ['板块分类', '编号', '项目名称', '类型', '时长', '专业价', '资深价', '核心针对人群', '服务操作内容', '项目亮点', '核心定位', '思路', '支持房型'],
      ['康养', 1, '同步古法中式', 'SPA 按摩 头疗房间', '60min', 380, '', '', '', '', '', '', 'SPA 按摩 头疗房间'],
      ['SPA', 2, '同步瑞典1', 'SPA 按摩 头疗房间', '70min', 680, 780, '', '', '', '', '', 'SPA 按摩 头疗房间'],
      [null, 3, '同步瑞典2', 'SPA 按摩 头疗房间', '70min', 680, 780, '', '', '', '', '', 'SPA 按摩 头疗房间'],
      [null, 4, '同步瑞典3', 'SPA 按摩 头疗房间', '70min', 680, 780, '', '', '', '', '', 'SPA 按摩 头疗房间'],
      [null, 5, '同步瑞典4', 'SPA 按摩 头疗房间', '70min', 680, 780, '', '', '', '', '', 'SPA 按摩 头疗房间'],
      [null, 6, '同步头疗入静', '头疗房间', '120', 1280, 1480, '', '', '', '', '', '头疗房间'],
      ['面护', 7, '同步法尔曼', 'SPA 按摩 头疗房间', '50min', 780, 980, '', '', '', '', '', 'SPA 按摩 头疗房间'],
      ['足疗', 8, '同步足部疗愈', '大堂/足浴房间', '40min', 300, 380, '', '', '', '', '', '大堂/足浴房间'],
      [null, 9, '同步伊索足浴', '足浴房间', '60min', 500, 580, '', '', '', '', '', '足浴房间'],
      ['助浴', 10, '同步经络搓背', '浴区', '45min', 300, '男/女', '', '', '', '', '', '浴区'],
    ],
    ['A3:A7', 'A9:A10'],
  );
  const file = { fileName: '同步验证表.xlsx', sheet: 'massage', xlsxBase64: buildWorkbook([sheet]).toString('base64') };
  const url = '/api/admin/price-catalog';

  const preview = await api<PriceImportPreview & { digest: string }>(ctx.app, ctx.owner, 'POST', url + '/import/preview', file);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body.errorCount).toBe(0);
  expect(preview.body.roomSync).toBeTruthy();
  expect(preview.body.roomSync!.ambiguousCount).toBeGreaterThanOrEqual(4);

  const matchOf = (name: string) => preview.body.roomSync!.items.find((i) => i.name === name)!;
  expect(matchOf('同步法尔曼').ambiguous).toBe(false);
  expect(matchOf('同步古法中式')).toMatchObject({ ambiguous: true, suggestedGroup: '康养' });
  expect(matchOf('同步头疗入静')).toMatchObject({ ambiguous: true, suggestedGroup: 'SPA头疗' });
  expect(matchOf('同步足部疗愈')).toMatchObject({ ambiguous: true, suggestedGroup: '大堂按摩' });
  expect(matchOf('同步伊索足浴')).toMatchObject({ ambiguous: true, suggestedGroup: '足浴包房' });

  // 未确认存疑项时显式拒绝
  const unconfirmed = await api(ctx.app, ctx.owner, 'POST', url + '/import', {
    ...file,
    previewDigest: preview.body.digest,
    opKey: randomUUID(),
    roomSyncConfirmed: false,
  });
  expect(unconfirmed.status).toBe(422);
  expect(unconfirmed.body.error?.code).toBe('ROOM_GROUP_UNCONFIRMED');

  // 3. 人工确认分类（把「同步古法中式」确认新建「康养」，其余照建议确认）→ 导入草稿 → 切换生效
  const assignments = Object.fromEntries(preview.body.roomSync!.items.map((i) => [i.entryKey, i.suggestedGroup]));
  const draft = await api<PriceCatalogSet>(ctx.app, ctx.owner, 'POST', url + '/import', {
    ...file,
    previewDigest: preview.body.digest,
    opKey: randomUUID(),
    roomGroupAssignments: assignments,
    roomSyncConfirmed: true,
  });
  expect(draft.status, JSON.stringify(draft.body)).toBe(201);

  const act = await api<PriceActivateResult>(ctx.app, ctx.owner, 'POST', url + '/activate', {
    draftId: draft.body.id,
    countReason: '验证分类与房间面板同步',
    opKey: randomUUID(),
  });
  expect(act.status, JSON.stringify(act.body)).toBe(200);
  expect(act.body.roomSync?.createdGroups).toContain('康养');
  expect(act.body.roomSync?.assignedItems).toBe(10);
  expect(act.body.roomSync?.preservedPreferred).toBeGreaterThanOrEqual(2);

  // 核对「按摩项目分类」已自动新建「康养」并归好全部项目
  const groupsAfter = (await api<ItemRoomGroupsAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/item-room-groups')).body;
  expect(groupsAfter.groups.map((g) => g.name)).toContain('康养');
  const groupNameOf = (itemName: string) => {
    const it = groupsAfter.items.find((i) => i.name === itemName)!;
    return groupsAfter.groups.find((g) => g.id === it.groupId)?.name ?? null;
  };
  expect(groupNameOf('同步古法中式')).toBe('康养');
  expect(groupNameOf('同步头疗入静')).toBe('SPA头疗');
  expect(groupNameOf('同步足部疗愈')).toBe('大堂按摩');
  expect(groupNameOf('同步伊索足浴')).toBe('足浴包房');
  expect(groupNameOf('同步法尔曼')).toBe('面护');

  // 核对「房间 → 项目与房间」面板同步结果 + 保留了原有「首选」
  const matrixAfter = (await api<RoomCategoriesAdmin>(ctx.app, ctx.owner, 'GET', '/api/admin/room-categories')).body;
  expect(matrixAfter.itemCategories[String(massageCat.id)]).toEqual(expect.arrayContaining(['康养', 'SPA', '面护', '大堂按摩']));
  expect(matrixAfter.itemCategories[String(massageCat.id)]).not.toContain('足浴包房');
  expect(matrixAfter.itemCategories[String(massageCat.id)]).not.toContain('助浴');
  expect(matrixAfter.itemCategories[String(spaCat.id)]).toEqual(expect.arrayContaining(['康养', 'SPA', '面护', '大堂按摩']));
  expect(matrixAfter.itemCategories[String(footCat.id)]).toEqual(expect.arrayContaining(['大堂按摩', '足浴包房']));
  expect(matrixAfter.itemCategories[String(footCat.id)]).not.toContain('面护');
  expect(matrixAfter.itemCategories[String(hallCat.id)]).toContain('大堂按摩');
  // 原有「首选」完整保留
  expect(matrixAfter.itemPreferred[String(spaCat.id)]).toContain('面护');
  expect(matrixAfter.itemPreferred[String(footCat.id)]).toContain('足浴包房');

  // 4. 准备空间与手牌，验证双向同步（房间面板放宽/收窄立即生效并回写价目表）
  const csv = [
    '楼层,区域字母,编码,业态,容量(人),建议显示名,面积,编码图原始标注,备注',
    'L3,F,F601,足浴,2,同步足浴房,,F601,',
    'L3,S,S601,SPA,2,同步SPA房,,S601,',
    'L3,M,M601,按摩,2,同步按摩房,,M601,',
  ].join('\r\n');
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/admin/spaces/imports', { kind: 'spaces', fileName: 'sync-rooms.csv', csv, encoding: 'UTF-8', clientKey: randomUUID() })).status).toBe(201);
  expect((await api(ctx.app, ctx.owner, 'POST', '/api/frontdesk/tags/batch', { prefix: 'S', from: 1, to: 4, width: 3, zone: 'female' })).status).toBe(200);
  for (const tagCode of ['S001', 'S002', 'S003', 'S004']) {
    expect((await api(ctx.app, ctx.clerk, 'POST', '/api/frontdesk/checkins', { clientKey: randomUUID(), guests: [{ tagCode, zone: 'female' }] })).status).toBe(201);
  }

  const rooms = (await api<RoomCenterBoard>(ctx.app, ctx.owner, 'GET', '/api/room-center')).body.rooms;
  const footRoom = rooms.find((r) => r.code === 'F601')!;
  const spaRoom = rooms.find((r) => r.code === 'S601')!;
  const massageRoom = rooms.find((r) => r.code === 'M601')!;
  const catalogBefore = (await api<Catalog>(ctx.app, ctx.owner, 'GET', '/api/catalog')).body.items;
  const facial = catalogBefore.find((i) => i.name === '同步法尔曼')!;
  const headSpa = catalogBefore.find((i) => i.name === '同步头疗入静')!;
  const lobbyFoot = catalogBefore.find((i) => i.name === '同步足部疗愈')!;

  const arrange = (tagCode: string, spaceId: number, itemId: number) =>
    api(ctx.app, ctx.owner, 'POST', '/api/room-center/arrange-batch', {
      clientKey: randomUUID(),
      start: 'later',
      rows: [{ tagCode, spaceId, itemId, callType: 'rotation', awaitTech: true, expectedTotal: 78000 }],
    });

  // 刚生效时：「面护」不能进足浴房 F601
  expect((await arrange('S001', footRoom.spaceId!, facial.id)).body.error?.code).toBe('ROOM_NOT_FOR_ITEM');

  // 反向同步（放宽）：在「房间 → 项目与房间」把足浴房加上「面护」，并把 SPA 房去掉「大堂按摩」
  const footAllowed = [...(matrixAfter.itemCategories[String(footCat.id)] ?? []), '面护'];
  const spaAllowed = (matrixAfter.itemCategories[String(spaCat.id)] ?? []).filter((g) => g !== '大堂按摩');
  expect(
    (
      await api(ctx.app, ctx.owner, 'PUT', '/api/admin/room-item-matrix', {
        types: [
          { categoryId: footCat.id, categories: footAllowed, preferred: ['足浴包房'] },
          { categoryId: spaCat.id, categories: spaAllowed, preferred: ['面护'] },
        ],
      })
    ).status,
  ).toBe(200);

  // 核对「同步法尔曼」支持房型已双向回写包含「足浴」，并且无需跨房型覆盖即可直接排进 F601！
  const catalogMid = (await api<Catalog>(ctx.app, ctx.owner, 'GET', '/api/catalog')).body.items;
  expect(catalogMid.find((i) => i.id === facial.id)!.massageRoomTypes).toContain('足浴');
  const activeSet = (await api<PriceCatalogSet>(ctx.app, ctx.owner, 'GET', `${url}/sets/${act.body.active!.id}`)).body;
  expect(activeSet.entries.find((e) => e.name === '同步法尔曼')!.massageRoomTypes).toContain('足浴');
  expect((await arrange('S001', footRoom.spaceId!, facial.id)).status).toBe(200);

  // 核对 SPA 房在面板收窄去掉「大堂按摩」后，大堂项目「同步足部疗愈」在 SPA 房被正常拦住
  const lobbyBlockedInSpa = await arrange('S002', spaRoom.spaceId!, lobbyFoot.id);
  expect(lobbyBlockedInSpa.status).toBe(422);
  expect(lobbyBlockedInSpa.body.error?.code).toBe('ROOM_NOT_FOR_ITEM');

  // 5. 反向同步（单项「单独设」）：把「同步头疗入静」单独勾上按摩房 → 立即回写支持房型且可直接排进 M601
  expect((await api(ctx.app, ctx.owner, 'PUT', `/api/items/${headSpa.id}/rooms`, { roomCategoryIds: [massageCat.id], roomSpaceIds: [] })).status).toBe(200);
  const catalogAfterSingle = (await api<Catalog>(ctx.app, ctx.owner, 'GET', '/api/catalog')).body.items;
  expect(catalogAfterSingle.find((i) => i.id === headSpa.id)!.massageRoomTypes).toContain('按摩');
  expect((await arrange('S003', massageRoom.spaceId!, headSpa.id)).status).toBe(200);
});
