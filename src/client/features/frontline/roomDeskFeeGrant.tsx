/**
 * 房间第 3 批 3d-2（店主 2026-12-15 FJ13，docs/ROOM_BILLING_1215.md 第 10 节）：开始计费超过 15 分钟，店员撤销计费请值班经理及以上当场授权。
 * 柚子的当场授权框（AuthorizeDialog）放在房态页里（与撤点单的同一种做法，roomDeskOrders.tsx）；授权绑定这间房、这张计费单与原因，
 * 撤销时带授权编号，服务端在同一事务里核销（room-fee-runs.ts）。授权人的账号密码只随这一次授权请求发出，不进「结果待确认」记录。
 */
import { useState } from 'react';
import type { RoomFeeRevokeGrantRequest, RoomFeeRevokeScope } from '@shared/grants';
import { AuthorizeDialog } from '../../components/AuthorizeDialog';

/** 请授权：返回授权编号，取消或关掉返回 null。dialog 放在页面里 */
export function useFeeRevokeGrant() {
  const [ask, setAsk] = useState<{ scope: RoomFeeRevokeScope; answer: (grantId: string | null) => void } | null>(null);
  const request = (scope: RoomFeeRevokeScope) => new Promise<string | null>((answer) => setAsk({ scope, answer }));
  const settle = (grantId: string | null) => {
    ask?.answer(grantId);
    setAsk(null);
  };
  const s = ask?.scope;
  const dialog = (
    <AuthorizeDialog<RoomFeeRevokeGrantRequest>
      open={!!s}
      request={{ purpose: 'room_fee_revoke', scope: { spaceId: s?.spaceId ?? 0, runId: s?.runId ?? 0, reason: s?.reason ?? '' } }}
      lines={s ? [`${s.room} 撤销计费`, `开始计费 ${s.minutes} 分钟，开始计费以来挂上的房费作废`, `原因：${s.reason}`] : []}
      onClose={() => settle(null)}
      onGranted={(granted) => settle(granted.grantId)}
    />
  );
  return { request, dialog };
}
