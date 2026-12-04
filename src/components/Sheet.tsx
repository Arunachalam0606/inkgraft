import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type Detent = 'closed' | 'peek' | 'half' | 'full';

/** True below the md breakpoint (768px), where side panels become sheets. */
export function useCompact(query = '(max-width: 767px)') {
  const [m, setM] = useState(() => typeof matchMedia === 'function' && matchMedia(query).matches);
  useEffect(() => {
    const q = matchMedia(query);
    const on = () => setM(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, [query]);
  return m;
}

/**
 * Close-on-back for overlays: while `open`, one history entry belongs to the overlay, so the iOS/Android back
 * gesture closes it instead of leaving the page. Closing from the UI consumes that entry.
 */
let selfPops = 0; // popstates we caused with history.back() on cleanup: not a user gesture
export function useBackClose(open: boolean, close: () => void) {
  const id = useId();
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    history.pushState({ ...(history.state ?? {}), overlay: id }, '');
    const pop = () => { if (selfPops > 0) selfPops--; else closeRef.current(); };
    window.addEventListener('popstate', pop);
    return () => {
      window.removeEventListener('popstate', pop);
      if (history.state?.overlay === id) { selfPops++; history.back(); }
    };
  }, [open, id]);
}

const SPRING = { type: 'spring' as const, stiffness: 420, damping: 42, mass: 0.9 };

/**
 * Bottom sheet with detents (peek / half / full), a grabber, drag with velocity projection, rubber-banding past
 * the ends and a spring settle. `dismissible` sheets drag down to close; persistent ones rest at `peek`.
 * Only the header drags: the body scrolls (overscroll contained) so the two gestures never fight.
 */
export function Sheet({ detent, onDetent, peek = 148, header, children, dismissible = false, label }: {
  detent: Detent; onDetent: (d: Detent) => void; peek?: number; header?: ReactNode; children: ReactNode; dismissible?: boolean; label: string;
}) {
  const reduce = useReducedMotion();
  const [vh, setVh] = useState(() => window.innerHeight);
  useLayoutEffect(() => { const r = () => setVh(window.innerHeight); window.addEventListener('resize', r); return () => window.removeEventListener('resize', r); }, []);
  const full = Math.round(vh * 0.92);
  // y = how far the sheet sits below its fully open position
  const yOf = useCallback((d: Detent) => (d === 'full' ? 0 : d === 'half' ? full - Math.round(vh * 0.52) : d === 'peek' ? full - peek : full + 24), [full, vh, peek]);
  const y = useMotionValue(yOf(detent));
  const drag = useRef<{ start: number; y0: number; t: number; last: number; lastT: number } | null>(null);

  useEffect(() => { animate(y, yOf(detent), reduce ? { duration: 0 } : SPRING); }, [detent, yOf, y, reduce]);
  useBackClose(detent === 'half' || detent === 'full', () => onDetent(dismissible ? 'closed' : 'peek'));

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    // controls in the header (the action button) keep their own clicks; only the bare header drags
    if ((e.target as HTMLElement).closest('button:not([data-grabber]), a, input, textarea, [role="listbox"]')) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { start: e.clientY, y0: y.get(), t: performance.now(), last: e.clientY, lastT: performance.now() };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const raw = d.y0 + (e.clientY - d.start);
    const min = 0, max = dismissible ? full : yOf('peek');
    // rubber-band: past an end, movement shrinks with distance (like iOS)
    const band = (over: number) => Math.sign(over) * (1 - 1 / (Math.abs(over) / 220 + 1)) * 220;
    y.set(raw < min ? min + band(raw - min) : raw > max ? max + band(raw - max) : raw);
    d.last = e.clientY; d.lastT = performance.now();
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const moved = Math.abs(e.clientY - d.start);
    if (moved < 6) { onDetent(detent === 'peek' ? 'half' : detent === 'half' ? 'full' : dismissible ? 'closed' : 'peek'); return; }
    const v = (e.clientY - d.last) / Math.max(1, performance.now() - d.lastT) || (e.clientY - d.start) / Math.max(1, performance.now() - d.t); // px/ms
    const projected = y.get() + v * 200;
    const options: Detent[] = dismissible ? ['full', 'half', 'closed'] : ['full', 'half', 'peek'];
    // a quick flick moves one detent in its direction whatever the distance
    let next = options.reduce((a, b) => (Math.abs(yOf(b) - projected) < Math.abs(yOf(a) - projected) ? b : a));
    if (Math.abs(v) > 0.5) {
      const order = options.map(yOf);
      const cur = y.get();
      const cand = v > 0 ? options.filter((_, i) => order[i] > cur) : options.filter((_, i) => order[i] < cur);
      if (cand.length) next = v > 0 ? cand[0] : cand[cand.length - 1];
    }
    if (next === detent) animate(y, yOf(next), SPRING); else onDetent(next);
  };

  return createPortal(
    <>
      {dismissible || detent !== 'peek' ? (
        <motion.div aria-hidden className="fixed inset-0 z-40 bg-black/40" initial={false}
          animate={{ opacity: detent === 'half' || detent === 'full' ? 1 : 0 }} transition={{ duration: 0.2 }}
          style={{ pointerEvents: detent === 'half' || detent === 'full' ? 'auto' : 'none' }}
          onClick={() => onDetent(dismissible ? 'closed' : 'peek')} />
      ) : null}
      <motion.section role="dialog" aria-label={label} aria-modal={detent === 'half' || detent === 'full'}
        style={{ y, height: full }}
        className="fixed inset-x-0 bottom-0 z-50 flex flex-col rounded-t-[20px] bg-raised shadow-[0_-1px_0_var(--line),0_-24px_48px_-24px_#00000059]">
        <div onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
          className="shrink-0 cursor-grab touch-none select-none px-4 pt-2 pb-3 active:cursor-grabbing">
          <button type="button" data-grabber aria-label={detent === 'peek' ? `Expand ${label}` : `Collapse ${label}`} onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDetent(detent === 'full' ? (dismissible ? 'closed' : 'peek') : detent === 'peek' ? 'half' : 'full'); } }}
            className="mx-auto mb-2 block h-5 w-12 rounded-full">
            <span className="mx-auto block h-[5px] w-9 rounded-full bg-line-strong" />
          </button>
          {header}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(16px+var(--safe-b))]">{children}</div>
      </motion.section>
    </>,
    document.body,
  );
}
