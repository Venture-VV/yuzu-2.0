// 迁移 1022（按摩项目分类，店主 2026-12-18，docs/ITEM_ROOM_GROUPS.md）升级：
//   · 按在用、要技师的项目现在的分类建好项目分类，先后与「项目与房间」原来的行一样（按项目排在最前的那一个排）；
//   · 要技师的项目（停用的也算）照分类归进去，排房按的名字与升级前一样；不要技师的、空分类、超过 20 个字的不建；
//   · 项目原有的列一样不改，只填新加的 room_group_id。

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSql, type Sql } from '../src/server/db';
import { migrate } from '../src/server/migrate';
import { migrationsFrom, schemaBefore, TEST_DB } from './helpers';

let sql: Sql;

beforeAll(() => {
  sql = createSql(TEST_DB, { max: 4 });
});
afterAll(async () => {
  await sql.end({ timeout: 5 });
});

const LONG = '合成超长的项目分类名称一二三四五六七八九十';

describe('迁移 1022 · 按摩项目分类', () => {
  it('按在用、要技师的项目的分类建好项目分类并归好；别的列不动', async () => {
    await schemaBefore(sql, '1022_item_room_groups.sql');
    const add = async (name: string, category: string, sort: number, technicianRequired: boolean, active = true) =>
      (
        await sql<{ id: number }[]>`
        INSERT INTO service_items (name, category, price, technician_required, active, sort_order)
        VALUES (${name}, ${category}, 19800, ${technicianRequired}, ${active}, ${sort}) RETURNING id`
      )[0]!.id;
    const spa = await add('合成精油 SPA', ' 合成SPA身体 ', 30, true);
    const foot = await add('合成足疗', '合成足部疗愈', 20, true);
    const spa2 = await add('合成背部 SPA', '合成SPA身体', 10, true);
    const old = await add('合成停用的 SPA', '合成SPA身体', 5, true, false);
    const onlyInactive = await add('合成停用康疗', '合成康疗', 1, true, false);
    const water = await add('合成矿泉水', '合成零售', 1, false);
    const blank = await add('合成没分类', '  ', 1, true);
    const long = await add('合成长分类', LONG, 1, true);
    const mine = [spa, foot, spa2, old, onlyInactive, water, blank, long];
    const before = await sql`SELECT * FROM service_items WHERE id IN ${sql(mine)} ORDER BY id`;

    expect(await migrate(sql)).toEqual(migrationsFrom('1022_item_room_groups.sql'));

    const groups = await sql<{ id: number; name: string; sortOrder: number }[]>`SELECT id::int AS id, name, sort_order FROM item_room_groups ORDER BY sort_order, id`;
    const names = groups.map((g) => g.name);
    // 排在最前的项目：SPA身体 那一类最小的是 10（停用的 5 不算），足部疗愈是 20
    expect(names.indexOf('合成SPA身体')).toBeGreaterThanOrEqual(0);
    expect(names.indexOf('合成SPA身体')).toBeLessThan(names.indexOf('合成足部疗愈'));
    expect(names).not.toContain('合成康疗');
    expect(names).not.toContain('合成零售');
    expect(names).not.toContain(LONG);
    expect(names).not.toContain('');
    const id = (name: string) => groups.find((g) => g.name === name)!.id;

    const after = await sql<{ id: number; roomGroupId: number | null }[]>`SELECT id::int AS id, room_group_id::int AS room_group_id FROM service_items WHERE id IN ${sql(mine)} ORDER BY id`;
    const groupOf = new Map(after.map((r) => [r.id, r.roomGroupId]));
    expect([groupOf.get(spa), groupOf.get(spa2), groupOf.get(old)]).toEqual([id('合成SPA身体'), id('合成SPA身体'), id('合成SPA身体')]);
    expect(groupOf.get(foot)).toBe(id('合成足部疗愈'));
    expect([groupOf.get(onlyInactive), groupOf.get(water), groupOf.get(blank), groupOf.get(long)]).toEqual([null, null, null, null]);

    // 别的列一样不改（updated_at 也不动）
    const rows = await sql`SELECT * FROM service_items WHERE id IN ${sql(mine)} ORDER BY id`;
    expect(rows.map(({ roomGroupId: _, ...rest }) => rest)).toEqual(before);
    // 外键与索引在 1023
    const [fk] = await sql<{ validated: boolean }[]>`SELECT convalidated AS validated FROM pg_constraint WHERE conname = 'service_items_room_group_id_fkey'`;
    expect(fk!.validated).toBe(true);
    const [idx] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_indexes WHERE indexname = 'service_items_room_group_id_idx'`;
    expect(idx!.n).toBe(1);
  });
});
