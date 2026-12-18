// 康美部的房内项目操作。仅适用技师房、休息床位和已开的轰趴房。钟房的通用接口及退项目、补单权限不变。
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import { z } from 'zod';
import { can } from '@shared/permissions';
import { hostsTechnicians, partyHostsItems, roomKindOf, type RoomCard } from '@shared/room-center';
import { guardAny } from '../auth/guard';
import { ctxOf, type Actor, type Deps } from '../lib/context';
import { forbidden, notFound } from '../lib/errors';
import { idParam, parse } from '../lib/validate';
import { currentStoreId } from '../lib/store-context';
import { loadUsageRules } from './usages';
import { loadRoomCenterRules } from './room-center-fees';
import { startSession, finishSession } from './clockroom';
import { arriveCore } from './clockroom-arrive';
import { changeSessionItem } from './clockroom-change';
import { settleQuietly } from './room-waits';

export const roomSessionCard = (r: Pick<RoomCard, 'kind' | 'businessType' | 'wormhole' | 'usageOpen'>) =>
  hostsTechnicians(r.kind, r.businessType, !!r.wormhole) || (!!r.usageOpen && partyHostsItems(r.kind, r.businessType, !!r.wormhole));

export function roomSessionGuard(deps: Deps): preHandlerAsyncHookHandler[] {
  return [
    guardAny('technician.dispatch', 'room.session'),
    async (req) => {
      if (can(req.actor, 'technician.dispatch') && can(req.actor, 'frontdesk.operate')) return;
      if (!can(req.actor, 'room.session')) throw forbidden();
      const { id } = parse(idParam, req.params);
      const [sp] = await deps.sql<{ businessType: string; usageOpen: boolean }[]>`
      SELECT s.business_type, EXISTS(SELECT 1 FROM space_usages u WHERE u.space_id=s.id AND u.store_id=s.store_id AND u.status='open') AS usage_open
      FROM spaces s WHERE s.id=${id} AND s.store_id=${currentStoreId()}`;
      if (!sp) throw notFound('房间不存在，请刷新');
      const [usage, rules] = await Promise.all([loadUsageRules(deps.sql), loadRoomCenterRules(deps.sql)]);
      const kind = roomKindOf(sp.businessType, usage.businessTypes);
      const wormhole = rules.wormhole.businessTypes.includes(sp.businessType);
      if (!hostsTechnicians(kind, sp.businessType, wormhole) && !(sp.usageOpen && partyHostsItems(kind, sp.businessType, wormhole))) throw forbidden('请在技师房、休息床位或已开的轰趴房里操作项目');
    },
  ];
}

const params = idParam.extend({ sessionId: z.coerce.number().int().positive() });
export function registerRoomSessionRoutes(app: FastifyInstance, deps: Deps, preHandler: preHandlerAsyncHookHandler[], board: (req: { actor: Actor }) => Promise<unknown>) {
  for (const action of ['start', 'arrive', 'finish', 'change'] as const) {
    app.post(`/api/room-center/rooms/:id/sessions/:sessionId/${action}`, { preHandler }, async (req) => {
      const { id, sessionId } = parse(params, req.params);
      const ctx = ctxOf(req);
      if (action === 'arrive') await arriveCore(deps, sessionId, req.body, ctx, undefined, id);
      else if (action === 'start') await startSession(deps, sessionId, ctx, id);
      else if (action === 'finish') {
        await finishSession(deps, sessionId, ctx, id);
        await settleQuietly(deps);
      } else await changeSessionItem(deps, sessionId, req.body, ctx, id);
      // 不返回全店钟房看板。和加钟、换技师一样按操作岗位取房态。
      return board(req);
    });
  }
}
