// 包房终端写操作的「结果待确认」（AGENTS.md 开发约定；做法在 lib/localOps.ts）：加钟、暂停、恢复、提交申请、呼叫服务都带操作编号，
// 发以前把原编号与原请求存进本机并读回核对，存不了就不发；没收到结果的在终端上方列出来，只能原样重提（服务端按编号认出原来那一次）。
// 本机存储谁都能改：只认下面几种请求的封闭格式，列表上的说明按请求内容重新生成，不用存着的 summary。
// 到房上钟（刷工牌、核对手牌）不带编号：重提时服务端说「已上钟」就是上过了，刷新看到的就是结果。
// 设备绑房间（店主 2026-12-14）另放一套记录（bindOps）：编号就是这台设备新生成的钥匙，原样重提按钥匙认出原来那一行。

import {
  DEVICE_KEY_PATTERN,
  SERVICE_CALL_TARGET_LABELS,
  SERVICE_CALL_TARGETS,
  TERMINAL_REQUEST_KINDS,
  TERMINAL_REQUEST_LABELS,
  MAX_TERMINAL_NOTE,
  MAX_TERMINAL_REASON,
  UNIFIED_CALL_TARGET,
} from '@shared/room-terminal';
import type { ServiceCallTarget, TerminalRequestKind } from '@shared/room-terminal';
import { EXTEND_MODE_LABELS, EXTEND_MODES, type ExtendMode } from '@shared/clockroom';
import { formatYuan } from '@shared/money';
import { createLocalOps, type LocalOp } from '../../lib/localOps';
import { uuid } from '../../lib/utils';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SESSION_URL = /^\/api\/room-terminal\/sessions\/([1-9]\d{0,17})\/(extend|pause|resume)$/;

type Body = Record<string, unknown>;
const isBody = (x: unknown): x is Body => typeof x === 'object' && x !== null && !Array.isArray(x);
const only = (b: Body, fields: readonly string[]) => Object.keys(b).every((k) => fields.includes(k));
const text = (x: unknown, max: number) => typeof x === 'string' && x.length <= max;
const posInt = (x: unknown) => Number.isInteger(x) && (x as number) > 0;

/** 认得的终端请求，返回列表上显示的说明（按内容生成）；认不得的返回 null */
export function terminalOpLabel(op: Pick<LocalOp, 'key' | 'method' | 'url' | 'body'>): string | null {
  const b = op.body;
  if (op.method !== 'POST' || !UUID.test(op.key) || !isBody(b) || b.clientKey !== op.key) return null;
  const s = SESSION_URL.exec(op.url);
  if (s) {
    const [, id, what] = s;
    if (what === 'extend') {
      if (!only(b, ['clientKey', 'expectedTotal', 'extendMode']) || !posInt(b.expectedTotal)) return null;
      if (b.extendMode !== undefined && !(EXTEND_MODES as readonly unknown[]).includes(b.extendMode)) return null;
      const modeText = b.extendMode ? EXTEND_MODE_LABELS[b.extendMode as ExtendMode] : '加钟';
      return `${modeText}（钟单 #${id}，${formatYuan(b.expectedTotal as number)}）`;
    }
    if (what === 'pause') return only(b, ['clientKey', 'reason']) && text(b.reason, MAX_TERMINAL_NOTE) ? `暂停计时（钟单 #${id}：${b.reason as string}）` : null;
    return only(b, ['clientKey', 'pauseId', 'note']) && posInt(b.pauseId) && text(b.note, MAX_TERMINAL_NOTE) ? `恢复计时（钟单 #${id}）` : null;
  }
  if (op.url === '/api/room-terminal/requests') {
    if (!only(b, ['clientKey', 'sessionId', 'kind', 'reason', 'detail']) || !posInt(b.sessionId)) return null;
    if (!(TERMINAL_REQUEST_KINDS as readonly unknown[]).includes(b.kind) || !text(b.reason, MAX_TERMINAL_REASON) || !text(b.detail, MAX_TERMINAL_REASON)) return null;
    return `申请${TERMINAL_REQUEST_LABELS[b.kind as TerminalRequestKind]}（钟单 #${b.sessionId as number}：${b.reason as string}）`;
  }
  if (op.url === '/api/room-terminal/calls') {
    if (!only(b, ['clientKey', 'target', 'note']) || !(SERVICE_CALL_TARGETS as readonly unknown[]).includes(b.target) || !text(b.note, MAX_TERMINAL_NOTE)) return null;
    return `呼叫${SERVICE_CALL_TARGET_LABELS[b.target as ServiceCallTarget]}${b.note ? `（${b.note as string}）` : ''}`;
  }
  return null;
}

export const terminalOps = createLocalOps('yuzu.room-terminal.pending', { accept: (op) => terminalOpLabel(op) !== null });

type NewOp = Omit<LocalOp, 'createdAt'>;
const op = (url: string, body: Body, staffId: number): NewOp => {
  const key = (body.clientKey as string | undefined) ?? uuid();
  const full = { clientKey: key, ...body };
  return { key, method: 'POST', url, body: full, summary: terminalOpLabel({ key, method: 'POST', url, body: full }) ?? '', staffId };
};

export const extendOp = (sessionId: number, expectedTotal: number, staffId: number, extendMode?: ExtendMode) =>
  op(extendUrl(sessionId), { expectedTotal, ...(extendMode ? { extendMode } : {}) }, staffId);
export const pauseOp = (sessionId: number, reason: string, staffId: number) => op(`/api/room-terminal/sessions/${sessionId}/pause`, { reason }, staffId);
/** 恢复计时带上要恢复的那一次暂停：只结束这一次，旧请求重提碰不到以后的暂停 */
export const resumeOp = (sessionId: number, pauseId: number, staffId: number) => op(`/api/room-terminal/sessions/${sessionId}/resume`, { pauseId, note: '' }, staffId);
/** 一张钟加钟的地址（本机记录按它找这张钟有没有没确认的加钟） */
export const extendUrl = (sessionId: number) => `/api/room-terminal/sessions/${sessionId}/extend`;
export const requestOp = (sessionId: number, kind: TerminalRequestKind, reason: string, detail: string, staffId: number) =>
  op('/api/room-terminal/requests', { sessionId, kind, reason, detail }, staffId);
/** 呼叫服务顾问（12.13 起不分类别，TO2）：库里记 service；以前别的类别的「结果待确认」照上面原样认 */
export const callOp = (note: string, staffId: number) => op('/api/room-terminal/calls', { target: UNIFIED_CALL_TARGET, note }, staffId);

/**
 * 这张钟现在能不能再加钟（Codex 审查 #355）：5 秒倒计时里、正在发、或者本机还有这张钟没确认的加钟，都不能——
 * 没确认以前再点是另一个操作编号的新一笔，上一笔要是已经记上了就记了两次账；只能先在「结果待确认」里原样重提核对。
 */
export function extendBlocked(sessionId: number, state: { counting: boolean; sending: boolean; pending: readonly Pick<LocalOp, 'url'>[] }): boolean {
  return state.counting || state.sending || state.pending.some((o) => o.url === extendUrl(sessionId));
}

// ───────── 设备绑房间（店主 2026-12-14《技师板块包房终端需求》，docs/ROOM_TERMINAL.md 第 2 节） ─────────

export const BIND_URL = '/api/room-terminal/bind';

/** 认得的绑定请求（地址、字段都对得上，钥匙就是编号），返回列表上的说明；认不得的返回 null */
export function bindOpLabel(op: Pick<LocalOp, 'key' | 'method' | 'url' | 'body'>): string | null {
  const b = op.body;
  if (op.method !== 'POST' || op.url !== BIND_URL || !isBody(b) || !only(b, ['deviceKey', 'spaceId', 'replace'])) return null;
  if (b.deviceKey !== op.key || !DEVICE_KEY_PATTERN.test(op.key) || !posInt(b.spaceId) || typeof b.replace !== 'boolean') return null;
  return `绑定这台设备（房间 #${b.spaceId as number}${b.replace ? '，换掉原来那台' : ''}）`;
}

export const bindOps = createLocalOps('yuzu.room-terminal.bind', { accept: (o) => bindOpLabel(o) !== null });

/** 设备钥匙：32 字节随机数，base64url（43 位）；库里只存摘要，回复时服务端写进只发给终端接口的 Cookie */
export function newDeviceKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let raw = '';
  for (const b of bytes) raw += String.fromCharCode(b);
  return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 一次绑定：这台设备新生成一把钥匙（就是编号）；replace：这间房已有终端、确认换成这台 */
export function bindOp(spaceId: number, replace: boolean, staffId: number): NewOp {
  const key = newDeviceKey();
  const body = { deviceKey: key, spaceId, replace };
  return { key, method: 'POST', url: BIND_URL, body, summary: bindOpLabel({ key, method: 'POST', url: BIND_URL, body }) ?? '', staffId };
}
