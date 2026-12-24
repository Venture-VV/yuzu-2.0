// 部门看自己的设备（店主 2026-12-25，docs/DEPT_ASSETS.md 第 4 节）：资产卡片归「资产与易耗」管，这里只给能看这个部门的人列出来，
// 不带原值（部门的员工看不到采购价）。报废的不列。

import type { FastifyInstance } from 'fastify';
import type { DeptAsset } from '@shared/dept-assets';
import type { Db } from '../../db';
import { guardAny } from '../../auth/guard';
import type { Deps } from '../../lib/context';
import { idParam, parse } from '../../lib/validate';
import { assertVisibleDept } from './dept-stock';

export async function listDeptAssets(db: Db, departmentId: number): Promise<DeptAsset[]> {
  const rows = await db<DeptAsset[]>`
    SELECT id, asset_no, name, category, status, place_id, location, keeper, acquired_on::text AS acquired_on, version
    FROM asset_cards WHERE department_id = ${departmentId} AND status <> 'scrapped' ORDER BY name, asset_no LIMIT 2000`;
  return rows.map((r) => ({ ...r, id: Number(r.id), placeId: r.placeId === null ? null : Number(r.placeId) }));
}

export function registerDeptAssetRoutes(app: FastifyInstance, deps: Deps) {
  app.get('/api/erp/dept-stock/:id/assets', { preHandler: guardAny('deptStock.operate', 'deptStock.audit') }, async (req) => {
    const { id } = parse(idParam, req.params);
    await assertVisibleDept(deps.sql, req.actor, id);
    return listDeptAssets(deps.sql, id);
  });
}
