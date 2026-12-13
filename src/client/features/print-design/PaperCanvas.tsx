import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { PaperData, PrintLayout } from '@shared/print-design';
import { paint, rectangles } from '@shared/print-painter';

export function PaperCanvas({ layout, values, onIssue, fallback }: { layout: PrintLayout; values: PaperData; onIssue?: (message: string) => void; fallback?: ReactNode }) {
  const paper = useRef<HTMLCanvasElement>(null);
  const { width, height } = rectangles(layout, values);
  const backup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const canvas = paper.current;
    if (!canvas) return;
    let issue = '无法绘制版式，请检查图形与文字';
    try {
      const ctx = canvas.getContext('2d');
      if (ctx) issue = paint(ctx, layout, values, Path2D);
    } catch {
      /* formatted fallback */
    }
    canvas.hidden = !!(backup.current && issue);
    canvas.style.display = canvas.hidden ? 'none' : 'block';
    if (backup.current) backup.current.hidden = !issue;
    onIssue?.(issue);
  }, [layout, values, onIssue]);
  return (
    <>
      <canvas ref={paper} width={width} height={height} style={{ width: '100%', height: 'auto', display: 'block', printColorAdjust: 'exact' }} />
      {fallback && (
        <div ref={backup} hidden>
          {fallback}
        </div>
      )}
    </>
  );
}
