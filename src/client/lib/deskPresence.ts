// 正在操作标签（防并发 BK12）的本机一份：页面登记「正在给谁结账、加单」，一个窗口合成一份报到；回来的「别处正在做的」也只存这一份，
// 收银台、下单、桌台各处的标签共用。报到在 components/DeskPresenceHost.tsx（挂在 App 上），取不到就当没有，不影响任何操作。
import { useEffect, useSyncExternalStore } from 'react';
import type { DeskAction, DeskPresence } from '@shared/desk-presence';

export interface DeskClaim {
  action: DeskAction;
  visitIds?: readonly number[];
  sessionIds?: readonly number[];
}

const claims = new Map<symbol, DeskClaim>();
/** 页面上有几处在看标签：没有人看、也没有事在做时不报到 */
let watchers = 0;
let version = 0;
let others: readonly DeskPresence[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());
/** 登记的变了：马上报到一次（先占住 lib/deskHold.ts 也用这一个） */
export const bumpPresence = () => {
  version += 1;
  emit();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** 登记一件正在做的事，返回做完时叫的函数（桌台结账这种一问一答的流程用；组件里用 useDeskAction） */
export function claimDesk(claim: DeskClaim): () => void {
  const key = Symbol('desk');
  claims.set(key, claim);
  bumpPresence();
  return () => {
    if (claims.delete(key)) bumpPresence();
  };
}

/** 正在给这几张手牌（几桌）结账、加单、安排项目，或只是打开着账单（view，BK28）；action 为空就是没在做 */
export function useDeskAction(action: DeskAction | null, target: { visitIds?: readonly number[]; sessionIds?: readonly number[] }): void {
  const sig = action ? JSON.stringify([action, target.visitIds ?? [], target.sessionIds ?? []]) : '';
  useEffect(() => {
    if (!sig) return;
    const [a, visitIds, sessionIds] = JSON.parse(sig) as [DeskAction, number[], number[]];
    return claimDesk({ action: a, visitIds, sessionIds });
  }, [sig]);
}

/** 下单页、水吧点给谁（手牌、已开台的桌）→ 标签认的编号 */
export function deskTargetOf(t: { kind: 'guest'; g: { visitId: number } } | { kind: 'table'; sessionId: number } | null): { visitIds?: number[]; sessionIds?: number[] } {
  if (!t) return {};
  return t.kind === 'guest' ? { visitIds: [t.g.visitId] } : { sessionIds: [t.sessionId] };
}

/** 一次只报几件：只是打开着的排最后 */
export const currentClaims = (): DeskClaim[] => [...claims.values()].sort((a, b) => Number(a.action === 'view') - Number(b.action === 'view'));
export const presenceWanted = () => watchers > 0 || claims.size > 0;
export const usePresenceVersion = () => useSyncExternalStore(subscribe, () => version);

export function setOthers(next: readonly DeskPresence[]): void {
  if (next === others || (!next.length && !others.length)) return;
  if (JSON.stringify(next) === JSON.stringify(others)) return;
  others = next;
  emit();
}

export const currentOthers = () => others;

/** 别处正在做的事；refreshOn 变了（打开了另一张手牌、另一桌）马上重新问一次 */
export function usePresenceOthers(refreshOn = ''): readonly DeskPresence[] {
  useEffect(() => {
    watchers += 1;
    if (watchers === 1 || refreshOn) bumpPresence();
    return () => {
      watchers -= 1;
      if (!watchers) bumpPresence();
    };
  }, [refreshOn]);
  return useSyncExternalStore(subscribe, () => others);
}
