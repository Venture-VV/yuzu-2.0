// 重复下单提醒（防并发 BK7）的问答：提交被 409 REPEAT_ORDER 挡回来时问一句，答「再加一份」的带着看过的明细再提交一次。
// 弹窗全局只有一个（components/RepeatOrderAsk.tsx，挂在 App 上），下单、加项目、派钟的页面都不用各写一份。
import { useSyncExternalStore } from 'react';
import type { RepeatLine } from '@shared/repeat-order';

interface Ask {
  repeats: RepeatLine[];
  answer: (go: boolean) => void;
}

let current: Ask | null = null;
const listeners = new Set<() => void>();
const set = (next: Ask | null) => {
  current = next;
  listeners.forEach((fn) => fn());
};

/** 问员工要不要再加一份；同一时刻只问一件，后来的把前一件按「先不加」收掉 */
export function askRepeat(repeats: RepeatLine[]): Promise<boolean> {
  current?.answer(false);
  return new Promise((resolve) => {
    const ask: Ask = {
      repeats,
      answer: (go) => {
        if (current === ask) set(null);
        resolve(go);
      },
    };
    set(ask);
  });
}

export const answerRepeat = (go: boolean) => current?.answer(go);

export const useRepeatAsk = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current,
  );
