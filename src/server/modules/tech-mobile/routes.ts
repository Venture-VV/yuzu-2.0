// 技师手机端个人接口（/api/tech-mobile/*，docs/TECH_MOBILE.md）：
// 主端口与员工小程序端口（/api/staffmp/tech-mobile/* 白名单直通）共用同一套路由与业务规则。

import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { can } from '@shared/permissions';
import { guard, guardAny } from '../../auth/guard';
import type { Deps } from '../../lib/context';
import { idParam, parse } from '../../lib/validate';
import { bindMyDevice, decideRebindRequest, deviceMetaFromHeaders, listAdminRebindRequests, submitRebindRequest, withdrawMyRebindRequest } from './devices';
import {
  acceptMyDispatch,
  BookingFilterQuery,
  CommissionPeriodQuery,
  confirmMyBooking,
  declineMyBooking,
  finishMySession,
  getMyCommission,
  getTechMobileDashboard,
  listMyBookings,
  listMyPendingDispatches,
  listMyReminders,
  listMySessions,
  requireBoundTechnician,
  requireTechMobileOpen,
  SessionDateQuery,
  startMySession,
  submitDispute,
} from './service';

import { myCallIns, replyCallIn } from '../clockroom-alerts';

const BodyRecord = z.record(z.string(), z.unknown());
const parseBodyRecord = (raw: unknown): Record<string, unknown> => (raw === undefined || raw === null ? {} : parse(BodyRecord, raw));

export function registerTechMobileRoutes(app: FastifyInstance, deps: Deps) {
  const { sql } = deps;
  const anyEntry = guardAny('techMobile.use', 'techMobile.manage', 'techMobile.deviceApprove');
  const useGuard = guard('techMobile.use');
  const approveGuard = guard('techMobile.deviceApprove');

  // 概览首页（含设备绑定状态、换机进度；不拦未绑定设备，以便页面直接引导绑定或提交换机审批）
  app.get('/api/tech-mobile/home', { preHandler: anyEntry }, async (req) => {
    await requireTechMobileOpen(sql);
    return getTechMobileDashboard(deps, req.actor, deviceMetaFromHeaders(req));
  });

  // 首次绑定本机（一人一机）
  app.post('/api/tech-mobile/device/bind', { preHandler: useGuard }, async (req) => {
    await requireTechMobileOpen(sql);
    const meta = deviceMetaFromHeaders(req);
    const body = parseBodyRecord(req.body);
    return bindMyDevice(
      sql,
      req.actor,
      {
        deviceKey: body.deviceKey ?? meta.deviceKey,
        deviceModel: body.deviceModel ?? meta.deviceModel,
        deviceOs: body.deviceOs ?? meta.deviceOs,
      },
      req.ip,
    );
  });

  // 员工提交换机审批
  app.post('/api/tech-mobile/device/rebind-request', { preHandler: useGuard }, async (req) => {
    await requireTechMobileOpen(sql);
    const meta = deviceMetaFromHeaders(req);
    const body = parseBodyRecord(req.body);
    return submitRebindRequest(
      sql,
      req.actor,
      {
        ...body,
        newDeviceKey: body.newDeviceKey ?? meta.deviceKey,
        newDeviceModel: body.newDeviceModel ?? meta.deviceModel,
        newDeviceOs: body.newDeviceOs ?? meta.deviceOs,
      },
      req.ip,
    );
  });

  // 员工撤回待审批换机申请
  app.post('/api/tech-mobile/device/rebind-requests/:id/withdraw', { preHandler: useGuard }, async (req) => {
    await requireTechMobileOpen(sql);
    return withdrawMyRebindRequest(sql, req.actor, parse(idParam, req.params).id, req.ip);
  });

  // 预约确认列表（强制校验一人一机 + 已关联技师；预计提成受 showCommission 与 techMobile.commission 权限双重控制）
  app.get('/api/tech-mobile/bookings', { preHandler: useGuard }, async (req) => {
    const { settings, tech } = await requireBoundTechnician(sql, req.actor, deviceMetaFromHeaders(req));
    const q = parse(BookingFilterQuery, req.query ?? {});
    const showCommission = settings.showCommission && can(req.actor, 'techMobile.commission');
    return { bookings: await listMyBookings(sql, deps, tech, q.filter, showCommission) };
  });

  // 技师本人确认接钟 → 推送回钟房等待客人到来
  app.post('/api/tech-mobile/bookings/:id/confirm', { preHandler: useGuard }, async (req) =>
    confirmMyBooking(deps, req.actor, parse(idParam, req.params).id, req.body, deviceMetaFromHeaders(req), req.ip),
  );

  // 技师本人婉拒预约 → 原因回传钟房重新指派
  app.post('/api/tech-mobile/bookings/:id/decline', { preHandler: useGuard }, async (req) =>
    declineMyBooking(deps, req.actor, parse(idParam, req.params).id, req.body, deviceMetaFromHeaders(req), req.ip),
  );

  // 开房派单 5 分钟占屏接钟列表（供汤崎 OA 技师手机端轮询与震动提示）
  app.get('/api/tech-mobile/dispatches/pending', { preHandler: useGuard }, async (req) => {
    const { tech } = await requireBoundTechnician(sql, req.actor, deviceMetaFromHeaders(req));
    return listMyPendingDispatches(sql, tech);
  });

  // 技师本人点击「立即接钟」（取消 5 分钟占屏弹窗并开始 10 分钟包房终端起钟倒计时）
  app.post('/api/tech-mobile/dispatches/:id/accept', { preHandler: useGuard }, async (req) =>
    acceptMyDispatch(deps, req.actor, parse(idParam, req.params).id, req.body, deviceMetaFromHeaders(req), req.ip),
  );

  // 叫来加班（技师板块第 3 批，JF8）：今天钟房叫我的；回复「马上到 / 来不了」（只认第一次）
  app.get('/api/tech-mobile/call-ins', { preHandler: useGuard }, async (req) => {
    const { tech } = await requireBoundTechnician(sql, req.actor, deviceMetaFromHeaders(req));
    return myCallIns(deps, tech.id);
  });
  app.post('/api/tech-mobile/call-ins/:id/reply', { preHandler: useGuard }, async (req) => {
    const { tech } = await requireBoundTechnician(sql, req.actor, deviceMetaFromHeaders(req));
    return replyCallIn(deps, tech, parse(idParam, req.params).id, req.body, req.actor, req.ip);
  });

  // 本人钟单（今日或指定营业日）
  app.get('/api/tech-mobile/sessions', { preHandler: useGuard }, async (req) => {
    const { tech } = await requireBoundTechnician(sql, req.actor, deviceMetaFromHeaders(req));
    const q = parse(SessionDateQuery, req.query ?? {});
    return listMySessions(sql, deps, tech, q.date);
  });

  // 技师手机端到岗核对客人手牌起钟（需核对手牌号，支持「结果待确认」原样重提）
  app.post('/api/tech-mobile/sessions/:id/start', { preHandler: useGuard }, async (req) =>
    startMySession(deps, req.actor, parse(idParam, req.params).id, req.body, deviceMetaFromHeaders(req), req.ip),
  );

  // 技师手机端结束服务下钟（剩余 <= 5 分钟直接下钟；超过 5 分钟须填原因并推送钟房提醒与日志）
  app.post('/api/tech-mobile/sessions/:id/finish', { preHandler: useGuard }, async (req) =>
    finishMySession(deps, req.actor, parse(idParam, req.params).id, req.body, deviceMetaFromHeaders(req), req.ip),
  );

  // 本人收派钟提醒与同步流水
  app.get('/api/tech-mobile/reminders', { preHandler: useGuard }, async (req) => {
    const { tech } = await requireBoundTechnician(sql, req.actor, deviceMetaFromHeaders(req));
    return { items: await listMyReminders(sql, tech) };
  });

  // 本人提成明细与当前生效规则（只读）
  app.get('/api/tech-mobile/commission', { preHandler: useGuard }, async (req) => {
    const { tech } = await requireBoundTechnician(sql, req.actor, deviceMetaFromHeaders(req));
    const q = parse(CommissionPeriodQuery, req.query ?? {});
    return getMyCommission(sql, deps, req.actor, tech, q.period);
  });

  // 提交提成申诉
  app.post('/api/tech-mobile/disputes', { preHandler: useGuard }, async (req) => submitDispute(sql, req.actor, req.body, deviceMetaFromHeaders(req), req.ip));

  // 主管/人事在手机端直接查看与审批换机申请（techMobile.deviceApprove）
  app.get('/api/tech-mobile/rebind-approvals', { preHandler: approveGuard }, async (req) => {
    await requireTechMobileOpen(sql);
    return { requests: await listAdminRebindRequests(sql, req.actor) };
  });

  app.post('/api/tech-mobile/rebind-approvals/:id/decide', { preHandler: approveGuard }, async (req) => {
    await requireTechMobileOpen(sql);
    return decideRebindRequest(sql, req.actor, parse(idParam, req.params).id, req.body, req.ip);
  });
}
