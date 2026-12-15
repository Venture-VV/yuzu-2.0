import type { AppConfig } from '../config';
import type { createSql, Sql } from '../db';
import { migrate } from '../migrate';
import { ensureMembershipLive } from '../modules/membership';
import { backfillPriceItemCodes, backfillStoreLinkedCodes } from '../modules/price-catalog';
import { syncProductLibrary } from '../modules/product-library';

/** 导入、作废旧账要用店主账号经办 */
export async function ownerOperator(sql: ReturnType<typeof createSql>, username: string, what: string) {
  const [actor] = await sql<{ id: number; role: string; active: boolean }[]>`SELECT id, role, active FROM staff WHERE username = ${username}`;
  if (!actor || !actor.active) throw new Error(`账号「${username}」不存在或已停用`);
  if (actor.role !== 'owner') throw new Error(`${what}只能由店主账号经办`);
  return { id: Number(actor.id) };
}

/** 迁移，并做只做一次的上线处理（会员体系 v2：已有会员按累计充值定档，v0.7.23）；应用启动时同样先做 */
export async function prepareDb(sql: Sql, config: AppConfig, log?: (msg: string) => void): Promise<string[]> {
  const applied = await migrate(sql, log);
  const live = await ensureMembershipLive({ sql, config });
  if (live) (log ?? console.log)(`会员体系 v2 上线：${live.graded} 位已有会员按累计充值定档（营业日 ${live.businessDate}）`);
  // 价目表项目编码（2026-12-09 需求 11）：迁移后给还没编码的条目补一次，有编码的不动；与启动时那一次是同一个函数
  await backfillPriceItemCodes(sql, log ?? console.log);
  await backfillStoreLinkedCodes(sql, log ?? console.log);
  // 商品库：内置类目补齐、还没建档的商品建档（与启动时那一次是同一个函数）
  await syncProductLibrary(sql, log ?? console.log);
  return applied;
}
