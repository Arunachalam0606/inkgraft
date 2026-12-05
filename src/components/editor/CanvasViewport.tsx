import { Minus, Plus, ScanSearch } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { IconButton } from '../ui';

const MIN = 0.25, MAX = 4;
export const clampZoom = (z: number) => Math.min(MAX, Math.max(MIN, z));
const clamp = clampZoom;

/**
 * Pan and zoom for a page canvas. Zoom with Cmd/Ctrl + and - (0 fits), ctrl-wheel or trackpad pinch, and a
 * two-finger pinch on touch; pan by scrolling, by dragging with Space held, or with two fingers. The content is
 * scaled with a transform from its top left, so the caller keeps drawing at 1x and gets `zoom` for hit tests.
 * Zoom keeps the point under the pointer (the viewport centre for keys and buttons) fixed by adjusting scroll.
 * `touch-action: none` hands the gestures to this component.
 *
 * `flow` is the phone layout: the viewport is as tall as its content, one finger scrolls natively (the window
 * vertically, this box sideways when zoomed) and only the two-finger pinch is ours. The caller draws the zoom
 * controls.
 */
export function CanvasViewport({ children, zoom: controlled, onZoom, contentWidth, flow }: {
  children: ReactNode;
  /** Controlled zoom; without it the viewport keeps its own. */
  zoom?: number; onZoom?: (z: number) => void;
  /** Natural width of the content in CSS px, used by Fit to fill the viewport. */
  contentWidth?: number;
  flow?: boolean;
}) {
  const [own, setOwn] = useState(1);
  const zoom = controlled ?? own;
  const box = useRef<HTMLDivElement>(null);
  const setZoom = useCallback((z: number) => { const c = clamp(z); onZoom ? onZoom(c) : setOwn(c); }, [onZoom]);
  const fit = useCallback(() => { const w = box.current?.clientWidth; if (w && contentWidth) setZoom((w - (flow ? 0 : 48)) / contentWidth); else setZoom(1); }, [contentWidth, flow, setZoom]);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const space = useRef(false);

  // The scaled layer keeps its natural layout size, so a sizer of natural * zoom gives the scroll area its true extent.
  const layer = useRef<HTMLDivElement>(null);
  // in flow mode the page itself scrolls vertically
  const pan = useCallback((dx: number, dy: number) => {
    if (!flow) return box.current?.scrollBy(dx, dy);
    box.current?.scrollBy(dx, 0);
    window.scrollBy(0, dy);
  }, [flow]);
  // Zoom so the content point now under `from` (client px; default the viewport centre) ends up under `to`.
  const anchor = useRef<{ u: number; v: number; x: number; y: number } | undefined>(undefined);
  const zoomAt = useCallback((z: number, to?: { x: number; y: number }, from = to) => {
    const el = box.current, lay = layer.current;
    if (!el || !lay) return setZoom(z);
    const b = el.getBoundingClientRect(), r = lay.getBoundingClientRect();
    const t = to ?? { x: b.left + b.width / 2, y: b.top + b.height / 2 }, f = from ?? t;
    if (clamp(z) === zoomRef.current) return pan(f.x - t.x, f.y - t.y); // at the limit: only the pan
    anchor.current = { u: (f.x - r.left) / zoomRef.current, v: (f.y - r.top) / zoomRef.current, x: t.x, y: t.y };
    setZoom(z);
  }, [setZoom, pan]);
  useLayoutEffect(() => {
    const a = anchor.current, el = box.current, lay = layer.current;
    anchor.current = undefined;
    if (!a || !el || !lay) return;
    const r = lay.getBoundingClientRect();
    pan(r.left + a.u * zoom - a.x, r.top + a.v * zoom - a.y);
  }, [zoom, pan]);
  const [natural, setNatural] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = layer.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setNatural({ w: el.offsetWidth, h: el.offsetHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // start fitted to the viewport (never enlarged past 100%), and again when a phone turns into the desktop layout
  useLayoutEffect(() => {
    const w = box.current?.clientWidth;
    // in flow mode the caller sizes the content to the viewport, so 100% already fits
    if (!flow && w && contentWidth) setZoom(Math.min(1, (w - 48) / contentWidth));
    // mount and layout swaps only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flow]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !(e.target instanceof HTMLElement && e.target.closest('input, textarea, button, [contenteditable]'))) { space.current = e.type === 'keydown'; if (space.current) e.preventDefault(); }
      if (e.type !== 'keydown' || !(e.metaKey || e.ctrlKey)) return;
      if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomAt(zoomRef.current * 1.2); }
      else if (e.key === '-') { e.preventDefault(); zoomAt(zoomRef.current / 1.2); }
      else if (e.key === '0') { e.preventDefault(); fit(); }
    };
    const wheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoomAt(zoomRef.current * Math.exp(-e.deltaY * 0.01), { x: e.clientX, y: e.clientY }); } };
    window.addEventListener('keydown', key); window.addEventListener('keyup', key);
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); el.removeEventListener('wheel', wheel); };
  }, [fit, zoomAt]);

  // Flow mode pinches with touch events: pointer events are cancelled once the browser starts a native pan.
  useEffect(() => {
    const el = box.current;
    if (!el || !flow) return;
    let prev: { d: number; x: number; y: number } | undefined;
    const two = ({ touches: [a, b] }: TouchEvent) => ({ d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
    const begin = (e: TouchEvent) => { prev = e.touches.length === 2 ? two(e) : undefined; };
    const drag = (e: TouchEvent) => {
      if (!prev || e.touches.length !== 2) return;
      e.preventDefault();
      const now = two(e);
      zoomAt(zoomRef.current * (now.d / prev.d), now, prev);
      prev = now;
    };
    const stop = () => { prev = undefined; };
    const gesture = (e: Event) => e.preventDefault(); // iOS would zoom the whole page
    el.addEventListener('touchstart', begin, { passive: true });
    el.addEventListener('touchmove', drag, { passive: false });
    el.addEventListener('touchend', stop);
    el.addEventListener('touchcancel', stop);
    el.addEventListener('gesturestart', gesture);
    return () => {
      el.removeEventListener('touchstart', begin);
      el.removeEventListener('touchmove', drag);
      el.removeEventListener('touchend', stop);
      el.removeEventListener('touchcancel', stop);
      el.removeEventListener('gesturestart', gesture);
    };
  }, [flow, zoomAt]);

  // pointers: one with Space = pan, two = pinch (zoom) and pan
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const last = useRef<{ d: number; cx: number; cy: number } | undefined>(undefined);
  const read = () => { const [a, b] = [...pts.current.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }; };
  const down = (e: React.PointerEvent) => {
    if ((e.pointerType === 'touch' && !flow) || space.current) {
      pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.current.size === 2) last.current = read();
      if (space.current) { e.currentTarget.setPointerCapture(e.pointerId); last.current = undefined; }
    }
  };
  const move = (e: React.PointerEvent) => {
    const p = pts.current.get(e.pointerId), el = box.current;
    if (!p || !el) return;
    if (pts.current.size === 2 && last.current) {
      pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const now = read();
      zoomAt(zoomRef.current * (now.d / last.current.d), { x: now.cx, y: now.cy }, { x: last.current.cx, y: last.current.cy });
      last.current = now;
    } else if (space.current && pts.current.size === 1) {
      el.scrollBy(p.x - e.clientX, p.y - e.clientY);
      pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
  };
  const up = (e: React.PointerEvent) => { pts.current.delete(e.pointerId); last.current = undefined; };

  return (
    <div className={flow ? 'relative' : 'absolute inset-0'}>
      <div ref={box} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        className={flow ? 'relative overflow-x-auto overflow-y-hidden overscroll-x-contain [touch-action:pan-x_pan-y]' : 'absolute inset-0 touch-none overflow-auto overscroll-contain p-6'} role="region" aria-label="Page canvas" tabIndex={-1}>
        <div style={{ width: natural.w * zoom, height: natural.h * zoom }} className={flow ? 'mx-auto overflow-hidden' : 'mx-auto'}>
          <div ref={layer} style={{ transform: `scale(${zoom})`, transformOrigin: '0 0', '--canvas-zoom': zoom } as CSSProperties} className="w-fit">{children}</div>
        </div>
      </div>
      {!flow && <div className="absolute right-3 bottom-3 flex items-center gap-0.5 rounded-full bg-raised p-1 shadow-[0_0_0_1px_var(--line),0_8px_24px_-12px_#0000004d]">
        <IconButton label="Zoom out" onClick={() => zoomAt(zoom / 1.2)}><Minus className="size-4" /></IconButton>
        <span className="w-12 text-center font-mono text-[12px] text-muted tabular-nums" aria-live="polite">{Math.round(zoom * 100)}%</span>
        <IconButton label="Zoom in" onClick={() => zoomAt(zoom * 1.2)}><Plus className="size-4" /></IconButton>
        <IconButton label="Fit to width" onClick={fit}><ScanSearch className="size-4" /></IconButton>
      </div>}
    </div>
  );
}
