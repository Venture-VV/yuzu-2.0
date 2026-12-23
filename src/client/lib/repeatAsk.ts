// 下单前要问一句的（防并发）：刚有人点过同样的（BK7，409 REPEAT_ORDER）、别处正在给这张手牌结账（BK13，409 BILL_SETTLING）。
// 提交被挡回来时问，答「继续」的带着看过的编号再提交一次。
// 弹窗全局只有一个（components/RepeatOrderAsk.tsx，挂在 App 上），下单、加项目、派钟的页面都不用各写一份。
import { useSyncExternalStore } from 'react';
import type { DeskPresence } from '@shared/desk-presence';
import type { RepeatLine } from '@shared/repeat-order';

interface Ask {
  repeats: RepeatLine[];
  settling: DeskPresence[];
  answer: (go: boolean) => void;
}

let current: Ask | null = null;
const listeners = new Set<() => void>();
const set = (next: Ask | null) => {
  current = next;
  listeners.forEach((fn) => fn());
};

/** 同一时刻只问一件，后来的把前一件按「先不加」收掉 */
function ask(what: Partial<Pick<Ask, 'repeats' | 'settling'>>): Promise<boolean> {
  current?.answer(false);
  return new Promise((resolve) => {
    const next: Ask = {
      repeats: [],
      settling: [],
      ...what,
      answer: (go) => {
        if (current === next) set(null);
        resolve(go);
      },
    };
    set(next);
  });
}

/** 问员工要不要再加一份 */
export const askRepeat = (repeats: RepeatLine[]) => ask({ repeats });
/** 问员工还要不要加：别处正在给这张手牌（这一桌）结账 */
export const askSettling = (settling: DeskPresence[]) => ask({ settling });

export const answerRepeat = (go: boolean) => current?.answer(go);

export const useRepeatAsk = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
