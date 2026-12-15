// 加钟要挂的那一条明细（从 clockroom.ts 拆出来，那个文件到了 1500 行的治理上限）：钟房加钟（clockroom-routes.ts）与房态中心续钟、
// 包房终端加钟（room-center-ops.ts extendRoom）共用。只读、不加锁——挂账的事务里锁住钟单以后还会再核对一次。

import type { PriceTier } from '@shared/catalog';
import { extensionTier } from '@shared/clockroom';
import { TECH_TIER_LABELS, type CallType } from '@shared/technicians';
import type { Db } from '../db';
import { conflict, notFound } from '../lib/errors';
import { currentStoreId } from '../lib/store-context';
import { loadClockroomRules } from './clockroom';

/**
 * 加钟要挂的那一条明细：同一位客人、同一个项目、同一个价格档（按钟单第一条明细）、原技师；上钟方式按规则（加钟记为点钟，或照原来的）。
 * 只读地核对钟单在上钟中——挂账的事务里锁住钟单以后还会再核对一次。钟房的加钟与房态中心的续钟共用。
 * 档位（店主 2026-12-15「客人做的专业就只能按自己做的项目价格加」）：跟原钟单走（extensionTier），不跟技师此刻的等级；
 * 项目现在没有这一档的加不了（原来是按项目的默认档加，会把专业的客人按别的档收）。originalTier 是原钟单的档位，房态中心另选项目加钟时照它定新项目的档。
 * remapTier: false 只给升级前留下的请求认摘要用：照原钟单的档位原样带上，不换档、不核对
 */
export async function extensionLine(db: Db, sessionId: number, quantity: number, opts: { remapTier?: boolean } = {}) {
  const [s] = await db<{ visitId: number; itemId: number; itemName: string; technicianId: number; callType: CallType; status: string; tier: PriceTier | null }[]>`
    SELECT s.visit_id, s.item_id, i.name AS item_name, s.technician_id, s.call_type, s.status,
           (SELECT l.tier FROM bill_lines l WHERE l.session_id = s.id ORDER BY l.id LIMIT 1) AS tier
    FROM technician_sessions s JOIN service_items i ON i.id = s.item_id
    WHERE s.id = ${sessionId} AND s.store_id = ${currentStoreId()}`;
  if (!s) throw notFound('钟单不存在');
  if (s.status !== 'serving') throw conflict('SESSION_NOT_SERVING', '只有上钟中的钟单可以加钟');
  const rules = await loadClockroomRules(db);
  const callType: CallType = rules.extensionAsDesignated ? 'designated' : s.callType;
  // 上钟以后项目的价格档可能变了（全品类价目表把原有的双价项目换成「专业 / 优选」两档，PC28）：原来是「标准」的改按「专业」加
  // （价目表把专业价写在标准档上，同一个价）；别的档没了的拒绝，不改按别的档收
  let tier = s.tier ?? undefined;
  if (tier && opts.remapTier !== false) {
    const tiers = (await db<{ tier: PriceTier }[]>`SELECT tier FROM service_item_prices WHERE item_id = ${s.itemId}`).map((r) => r.tier);
    const kept = extensionTier(tier, tiers);
    if (!kept) {
      throw conflict(
        'EXTEND_TIER_GONE',
        `「${s.itemName}」现在没有${TECH_TIER_LABELS[tier]}档价格了，加钟要按客人原来做的${TECH_TIER_LABELS[tier]}档计价：请后台在价目里补上这一档，或按「加项目」另挂`,
      );
    }
    tier = kept;
  }
  return {
    visitId: Number(s.visitId),
    originalTier: s.tier,
    line: { itemId: Number(s.itemId), quantity, tier, technicianId: Number(s.technicianId), callType },
  };
}
