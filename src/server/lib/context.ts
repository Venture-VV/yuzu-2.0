import type { FastifyRequest } from 'fastify';
import { SETTLING_SEEN_HEADER } from '@shared/desk-presence';
import { parseRepeatSeen, REPEAT_SEEN_HEADER } from '@shared/repeat-order';
import type { Duty, Permission, Role } from '@shared/permissions';
import type { PositionKey } from '@shared/positions';
import type { AppConfig } from '../config';
import type { Sql } from '../db';

export interface Deps {
  sql: Sql;
  config: AppConfig;
}

export interface Actor {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  /** 库存与采购职责，可叠加 */
  duties: Duty[];
  mustChangePassword: boolean;
  /** 新岗位（8.1.18，GW1）；没有的是老账号或专用账号 */
  position?: PositionKey | null;
  /** 老账号这一版以后第一次登录要先选新岗位（GW7） */
  needsPosition?: boolean;
  /** 按后台岗位权限算好的权限（登录会话都带）；系统操作、合成数据没有时按默认规则 */
  permissions?: Permission[];
  /** 当前门店（8.0.22，登录会话都带；系统操作、合成数据没有时是本店） */
  storeId?: number;
}

/** 一次业务操作的上下文。at 仅供合成数据与测试指定业务发生时间。 */
export interface OpContext {
  actor: Actor;
  ip?: string;
  at?: Date;
  /** 哪一处登录（会话的短标记，session.ts 的 loginMark）；系统操作、合成数据没有 */
  login?: string;
  /** 重复下单提醒（防并发 BK7）：页面已经给员工看过的明细；没带的不检查 */
  repeatSeen?: number[];
  /** 别处正在结账时加单（防并发 BK13）：页面已经给员工看过的那几件；没带的不问 */
  settlingSeen?: number[];
}

/** 路由里取这次请求的经办人与来源 IP（各模块原来各写一份，v0.7.22 合到这里） */
export function ctxOf(req: FastifyRequest): OpContext {
  const repeatSeen = parseRepeatSeen(req.headers[REPEAT_SEEN_HEADER]);
  const settlingSeen = parseRepeatSeen(req.headers[SETTLING_SEEN_HEADER]);
  return { actor: req.actor, ip: req.ip, ...(req.login ? { login: req.login } : {}), ...(repeatSeen ? { repeatSeen } : {}), ...(settlingSeen ? { settlingSeen } : {}) };
}
