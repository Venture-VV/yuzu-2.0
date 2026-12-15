import { useRef, type MouseEvent, type PointerEvent } from 'react';
import { noKeys } from './keysMode';

/**
 * 手指长按代替右键（店主 2026-12-15，iPad）：iPad 的 Safari 长按不出右键菜单（contextmenu），安卓的浏览器会出，所以只在 iPad 上接
 * （lib/keysMode.ts 认的那几种）。照 react-aria 的 useLongPress：按住 500 毫秒算长按，手指挪开 10 像素以上、抬起、被滚动接走都取消；
 * 长按出了菜单，松手那一下的点按不再算（不然一松手又选中、又打开）。
 */
export function useLongPress(onLong: ((x: number, y: number) => void) | undefined, ms = 500) {
  const timer = useRef(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  if (!onLong || !noKeys()) return {};
  const cancel = () => {
    window.clearTimeout(timer.current);
    start.current = null;
  };
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      fired.current = false;
      start.current = { x: e.clientX, y: e.clientY };
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        const at = start.current;
        if (!at) return;
        fired.current = true;
        onLong(at.x, at.y);
      }, ms);
    },
    onPointerMove: (e: PointerEvent) => {
      const at = start.current;
      if (at && Math.hypot(e.clientX - at.x, e.clientY - at.y) > 10) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClickCapture: (e: MouseEvent) => {
      if (!fired.current) return;
      fired.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
