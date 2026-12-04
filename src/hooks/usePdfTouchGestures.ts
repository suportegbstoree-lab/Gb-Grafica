import React from 'react';

type Point = { x: number; y: number };
/** Touch gestures change only the viewport; they never commit a change to the artwork. */
export function usePdfTouchGestures(viewport: React.RefObject<HTMLDivElement>, canvas: React.RefObject<HTMLCanvasElement>, scale: number, onScale: (scale: number) => void, cancelEditing: () => void, singlePan = false) {
  const latest = React.useRef({ scale, onScale, cancelEditing }); latest.current = { scale, onScale, cancelEditing };
  const pointers = React.useRef(new Map<number, Point>()), pinching = React.useRef(false);
  const initial = React.useRef<{ distance: number; scale: number; anchor: Point }>();
  const scheduled = React.useRef<number>();
  const single = React.useRef<{ x: number; y: number; left: number; top: number }>();
  React.useEffect(() => () => { if (scheduled.current) cancelAnimationFrame(scheduled.current); }, []);
  const center = (points: Point[]) => ({ x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 });
  const distance = (points: Point[]) => Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y);
  const finish = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch') return;
    pointers.current.delete(event.pointerId);
    if (pinching.current || single.current) { event.preventDefault(); event.stopPropagation(); }
    single.current = undefined;
    if (!pointers.current.size) { pinching.current = false; initial.current = undefined; }
  };
  return {
    onPointerDownCapture(event: React.PointerEvent<HTMLDivElement>) {
      if (event.pointerType !== 'touch') return;
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.current.size === 1 && singlePan && viewport.current) { single.current = { x: event.clientX, y: event.clientY, left: viewport.current.scrollLeft, top: viewport.current.scrollTop }; event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault(); event.stopPropagation(); }
      if (pointers.current.size !== 2 || !canvas.current || !viewport.current) return;
      single.current = undefined;
      const points = [...pointers.current.values()], rect = canvas.current.getBoundingClientRect(), mid = center(points);
      if (!rect.width || !rect.height) return;
      pinching.current = true; latest.current.cancelEditing();
      initial.current = { distance: Math.max(1, distance(points)), scale: latest.current.scale,
        anchor: { x: (mid.x - rect.left) / rect.width, y: (mid.y - rect.top) / rect.height } };
      for (const id of pointers.current.keys()) event.currentTarget.setPointerCapture(id);
      event.preventDefault(); event.stopPropagation();
    },
    onPointerMoveCapture(event: React.PointerEvent<HTMLDivElement>) {
      if (event.pointerType !== 'touch' || !pointers.current.has(event.pointerId)) return;
      pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (single.current && viewport.current) { viewport.current.scrollLeft = single.current.left + single.current.x - event.clientX; viewport.current.scrollTop = single.current.top + single.current.y - event.clientY; event.preventDefault(); event.stopPropagation(); return; }
      if (!pinching.current) return;
      event.preventDefault(); event.stopPropagation();
      if (pointers.current.size < 2 || !initial.current || !viewport.current) return;
      const points = [...pointers.current.values()], mid = center(points), start = initial.current;
      latest.current.onScale(Math.max(.024, Math.min(.96, start.scale * distance(points) / start.distance)));
      if (scheduled.current) cancelAnimationFrame(scheduled.current);
      scheduled.current = requestAnimationFrame(() => {
        const frame = viewport.current, rect = canvas.current?.getBoundingClientRect();
        if (!frame || !rect) return;
        frame.scrollLeft += rect.left + start.anchor.x * rect.width - mid.x;
        frame.scrollTop += rect.top + start.anchor.y * rect.height - mid.y;
      });
    },
    onPointerUpCapture: finish,
    onPointerCancelCapture: finish,
  };
}
