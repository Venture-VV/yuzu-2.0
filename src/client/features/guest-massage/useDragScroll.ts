// 对客按摩双 APK 丝滑滑动容器 Hook：
//   · 触摸屏（touch / pen）：完全交由浏览器原生 APZ 合成器线程处理，零 JS 阻塞，满帧 60fps；
//   · 鼠标与模拟鼠标的红外触摸框（mouse）：支持按住丝滑拖拽 + 物理惯性滑行，并在拖动后拦截误触 click；
//   · 横向列表额外支持鼠标垂直滚轮自动映射为横向平滑滚动；
//   · 使用 callback ref 挂载监听，兼容条件渲染（加载中 → 列表、按项目选 ↔ 按技师选切换）不丢绑定。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const DRAG_THRESHOLD_PX = 6;
const INERTIA_MIN_VELOCITY = 0.35;
const INERTIA_DECAY = 0.92;
const CLICK_SUPPRESS_MS = 240;

export function useDragScroll(axis: 'x' | 'y') {
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const nodeRef = useRef<HTMLDivElement | null>(null);

  const ref = useCallback((el: HTMLDivElement | null) => {
    nodeRef.current = el;
    setNode(el);
  }, []);

  const resetScroll = useCallback(() => {
    const el = nodeRef.current;
    if (!el) return;
    if (axis === 'x') el.scrollLeft = 0;
    else el.scrollTop = 0;
  }, [axis]);

  useEffect(() => {
    if (!node) return;
    const isX = axis === 'x';
    let rafId = 0;
    let suppressClickUntil = 0;
    let activeCleanup: (() => void) | null = null;

    const stopInertia = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const startInertia = (initialVelocity: number) => {
      stopInertia();
      let velocity = initialVelocity;
      const step = () => {
        if (Math.abs(velocity) < INERTIA_MIN_VELOCITY) {
          rafId = 0;
          return;
        }
        const before = isX ? node.scrollLeft : node.scrollTop;
        if (isX) node.scrollLeft += velocity;
        else node.scrollTop += velocity;
        const after = isX ? node.scrollLeft : node.scrollTop;
        if (after === before) {
          rafId = 0;
          return;
        }
        velocity *= INERTIA_DECAY;
        rafId = window.requestAnimationFrame(step);
      };
      rafId = window.requestAnimationFrame(step);
    };

    const onPointerDown = (e: PointerEvent) => {
      // 触摸与笔事件交由浏览器原生合成器线程滚动，不干预触摸手势
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      stopInertia();

      const startPos = isX ? e.clientX : e.clientY;
      const startScroll = isX ? node.scrollLeft : node.scrollTop;
      let lastPos = startPos;
      let lastTime = performance.now();
      let velocity = 0;
      let dragged = false;

      const onMove = (ev: PointerEvent) => {
        const curPos = isX ? ev.clientX : ev.clientY;
        const totalDelta = curPos - startPos;
        if (!dragged && Math.abs(totalDelta) >= DRAG_THRESHOLD_PX) {
          dragged = true;
        }
        if (!dragged) return;
        const now = performance.now();
        const dt = Math.max(1, now - lastTime);
        const stepDelta = lastPos - curPos;
        velocity = velocity * 0.4 + (stepDelta / dt) * 16.67 * 0.6;
        lastPos = curPos;
        lastTime = now;
        if (isX) node.scrollLeft = startScroll - totalDelta;
        else node.scrollTop = startScroll - totalDelta;
        suppressClickUntil = now + CLICK_SUPPRESS_MS;
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        activeCleanup = null;
        if (dragged) {
          suppressClickUntil = performance.now() + CLICK_SUPPRESS_MS;
          if (Math.abs(velocity) >= INERTIA_MIN_VELOCITY) {
            startInertia(velocity);
          }
        }
      };

      activeCleanup = finish;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    };

    const onClickCapture = (e: MouseEvent) => {
      if (performance.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!isX || e.ctrlKey) return;
      if (node.scrollWidth <= node.clientWidth) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      stopInertia();
      node.scrollLeft += e.deltaY;
      e.preventDefault();
    };

    node.addEventListener('pointerdown', onPointerDown);
    node.addEventListener('click', onClickCapture, true);
    if (isX) node.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      stopInertia();
      activeCleanup?.();
      node.removeEventListener('pointerdown', onPointerDown);
      node.removeEventListener('click', onClickCapture, true);
      if (isX) node.removeEventListener('wheel', onWheel);
    };
  }, [node, axis]);

  return useMemo(() => ({ ref, resetScroll }), [ref, resetScroll]);
}
