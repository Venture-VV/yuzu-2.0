/**
 * 正在给这几位客人安排项目（防并发 BK30，店主 2026-12-23）：选好客人就报上去，别处写「小王 正在安排项目」；
 * 反过来，选客人时别处正在给同一位安排、加单、结账的，当场问「先不安排 / 照样安排」，免得同一位客人两边各排一个。
 * 只问刚选上的那一下（以后别处再来的，由他那边问），不挡任何操作；取不到、后台关了照常往下走。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { presenceText, type DeskPresence } from '@shared/desk-presence';
import { AskDialog } from '../../components/RecordHold';
import { currentOthers, useDeskAction, usePresenceOthers } from '../../lib/deskPresence';

interface Guest {
  visitId: number;
  tagCode: string;
}
/** 选上以后等这么久：第一次报到的回话里才看到的也算 */
const FRESH_MS = 1_500;
const PLAN_TIP = '两边都排，会多挂一份账、多派一位技师。';
export const planTitle = (g: Guest) => `手牌 ${g.tagCode} 别处正在用`;
const busyOn = (others: readonly DeskPresence[], visitId: number) => others.find((p) => p.action !== 'view' && p.visitIds.includes(visitId)) ?? null;
/** 一问一答的流程（大厅开单）里用：别处正在给这位客人做什么；没有就是 null */
export const guestBusyText = (visitId: number): string | null => {
  const p = busyOn(currentOthers(), visitId);
  return p && `${presenceText(p)}。${PLAN_TIP}`;
};

export function useGuestPlan(guests: readonly Guest[], /** 先不安排：这一位拿掉 */ onDrop: (visitId: number) => void): ReactNode {
  const ids = guests.map((g) => g.visitId);
  const sig = ids.join();
  useDeskAction(ids.length ? 'plan' : null, { visitIds: ids });
  const others = usePresenceOthers(sig);
  /** 每一位是什么时候选上的；问过的、过了那一下的记 null */
  const since = useRef(new Map<number, number | null>());
  const [asking, setAsking] = useState<{ g: Guest; by: DeskPresence }[]>([]);
  const latest = useRef(guests);
  latest.current = guests;
  useEffect(() => {
    const now = performance.now();
    const on = new Set(latest.current.map((g) => g.visitId));
    for (const id of since.current.keys()) if (!on.has(id)) since.current.delete(id);
    const hit = latest.current.flatMap((g) => {
      const at = since.current.has(g.visitId) ? since.current.get(g.visitId)! : now;
      since.current.set(g.visitId, at !== null && now - at <= FRESH_MS ? at : null);
      const by = at !== null && now - at <= FRESH_MS ? busyOn(others, g.visitId) : null;
      if (!by) return [];
      since.current.set(g.visitId, null);
      return [{ g, by }];
    });
    setAsking((list) => {
      const next = [...list.filter((x) => on.has(x.g.visitId)), ...hit];
      return next.length === list.length && !hit.length ? list : next;
    });
  }, [sig, others]);
  const now = asking[0] ?? null;
  const close = () => setAsking((list) => list.slice(1));
  return (
    <AskDialog
      open={now !== null}
      title={now ? planTitle(now.g) : ''}
      swap="先不安排"
      take="照样安排"
      onSwap={() => {
        if (now) onDrop(now.g.visitId);
        close();
      }}
      onTake={close}
      testId="guest-plan"
    >
      {now && `${presenceText(now.by)}。${PLAN_TIP}先跟他对一下。`}
    </AskDialog>
  );
}
