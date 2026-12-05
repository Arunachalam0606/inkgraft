import { useLayoutEffect, useRef, useState, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { clampMove, handlePoint, handleSigns, resizeBox, rotateTo, type Box, type Handle, type Size } from '../lib/transform';

export interface TransformInfo { kind: 'move' | 'size' | 'rot'; handle?: Handle; /** the container, layout px */ stage: Size }

type Props = Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> & {
  selected: boolean;
  /** degrees clockwise about the centre */
  rot?: number;
  rotatable?: boolean;
  /** corners only, always keeping the aspect ratio (text). Otherwise corners and sides stretch, and Shift locks. */
  uniform?: boolean;
  /** move by the border only, leaving the body to the caller (a text run, where a click types) */
  edges?: boolean;
  /** smallest side, layout px */
  minSize?: number;
  /** first change of a drag or nudge: record one undo step here */
  onStart?: () => void;
  /** the new box, in the container's layout px */
  onChange: (box: Box, info: TransformInfo) => void;
};

const SLOP_PX = 3;
const CORNERS: Handle[] = ['nw', 'ne', 'sw', 'se'];
const SIDES: Handle[] = ['n', 'e', 's', 'w'];
const CURSOR: Record<Handle, string> = {
  n: 'cursor-ns-resize', s: 'cursor-ns-resize', e: 'cursor-ew-resize', w: 'cursor-ew-resize',
  nw: 'cursor-nwse-resize', se: 'cursor-nwse-resize', ne: 'cursor-nesw-resize', sw: 'cursor-nesw-resize',
};
// hit areas grow outwards from the box (44px on touch), so a small box keeps a body to drag
const HIT_X = ['before:-left-(--out) before:-right-(--in)', 'before:-inset-x-(--mid)', 'before:-right-(--out) before:-left-(--in)'];
const HIT_Y = ['before:-top-(--out) before:-bottom-(--in)', 'before:-inset-y-(--mid)', 'before:-bottom-(--out) before:-top-(--in)'];
const EDGE = [
  'inset-x-0 -top-1 h-2 pointer-coarse:-top-3.5 pointer-coarse:h-4.5',
  'inset-y-0 -right-1 w-2 pointer-coarse:-right-3.5 pointer-coarse:w-4.5',
  'inset-x-0 -bottom-1 h-2 pointer-coarse:-bottom-3.5 pointer-coarse:h-4.5',
  'inset-y-0 -left-1 w-2 pointer-coarse:-left-3.5 pointer-coarse:w-4.5',
];
/** handles keep their screen size inside a zoomed canvas */
const counterZoom: CSSProperties = { scale: 'calc(1 / var(--canvas-zoom, 1))' };

/** An absolutely positioned object with a desktop-editor transform box. The caller positions it; the box reports changes. */
export function TransformBox({
  selected, rot = 0, rotatable, uniform, edges, minSize = 8, onStart, onChange,
  className = '', style, children, onPointerDown, onKeyDown, onClickCapture, ...rest
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const dragged = useRef(false);
  const [readout, setReadout] = useState<string>();
  const [knobBelow, setKnobBelow] = useState(false);
  // a knob above a box at the top of the page would be clipped away
  useLayoutEffect(() => { if (rotatable) setKnobBelow(ref.current!.offsetTop < 32); });
  // callbacks live in a ref: a drag outlives the render that started it
  const cb = useRef({ onStart, onChange });
  cb.current = { onStart, onChange };

  const measure = () => {
    const el = ref.current!, parent = el.offsetParent as HTMLElement, css = getComputedStyle(el);
    const w = parseFloat(css.width), h = parseFloat(css.height);
    return { parent, box: { cx: parseFloat(css.left) + w / 2, cy: parseFloat(css.top) + h / 2, w, h, rot }, stage: { w: parent.clientWidth, h: parent.clientHeight } };
  };

  const start = (e: ReactPointerEvent, kind: TransformInfo['kind'], handle?: Handle) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (!onKeyDown) ref.current!.focus({ preventScroll: true }); // so the arrow keys nudge it next
    const { parent, box, stage } = measure();
    const r = parent.getBoundingClientRect(), zoom = r.width / parent.offsetWidth || 1;
    const at = (ev: { clientX: number; clientY: number }) => ({ x: (ev.clientX - r.left) / zoom - parent.clientLeft, y: (ev.clientY - r.top) / zoom - parent.clientTop });
    const from = at(e), id = e.pointerId;
    let last = from, shift = e.shiftKey, moved = false;
    dragged.current = false;

    const apply = () => {
      const dx = last.x - from.x, dy = last.y - from.y;
      if (!moved) {
        if (Math.hypot(dx, dy) * zoom < (kind === 'move' ? SLOP_PX : 1)) return;
        moved = dragged.current = true;
        cb.current.onStart?.();
      }
      let next: Box;
      if (kind === 'move') next = clampMove({ ...box, cx: box.cx + dx, cy: box.cy + dy }, stage);
      else if (kind === 'rot') {
        next = { ...box, rot: rotateTo(box, from, last, shift) };
        setReadout(`${next.rot.toFixed(1)}°`);
      } else {
        // the handle itself stops at the page edge
        const p = handlePoint(box, handle!);
        const x = Math.min(stage.w, Math.max(0, p.x + dx)), y = Math.min(stage.h, Math.max(0, p.y + dy));
        const lock = uniform || shift;
        next = resizeBox(box, handle!, x - p.x, y - p.y, { lock, min: minSize });
        const pw = Math.round((next.w / box.w) * 100), ph = Math.round((next.h / box.h) * 100);
        setReadout(lock ? `${pw}%` : `${pw}% × ${ph}%`);
      }
      cb.current.onChange(next, { kind, handle, stage });
    };
    const move = (ev: PointerEvent) => { if (ev.pointerId !== id) return; last = at(ev); shift = ev.shiftKey; apply(); };
    // Shift takes effect as it is pressed or released, without waiting for the pointer
    const key = (ev: globalThis.KeyboardEvent) => { if (ev.key !== 'Shift') return; shift = ev.type === 'keydown'; if (moved) apply(); };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
      setReadout(undefined);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
  };

  /** Arrow keys move 1px, Shift 10px. */
  const nudge = (e: KeyboardEvent) => {
    if (!e.key.startsWith('Arrow') || e.target !== e.currentTarget) return;
    e.preventDefault();
    e.stopPropagation();
    const s = e.shiftKey ? 10 : 1, { box, stage } = measure();
    const dx = e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0;
    const dy = e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0;
    onStart?.();
    onChange(clampMove({ ...box, cx: box.cx + dx, cy: box.cy + dy }, stage), { kind: 'move', stage });
  };

  return (
    <div
      ref={ref}
      tabIndex={0}
      {...rest}
      // a finger on an unselected box scrolls the page: it drags only once a tap has selected it
      onPointerDown={(e) => { onPointerDown?.(e); if (!edges && (selected || e.pointerType !== 'touch')) start(e, 'move'); }}
      onKeyDown={onKeyDown ?? nudge}
      // a drag is not a click; a touch drag fires none, so each new press starts clean
      onPointerDownCapture={() => { dragged.current = false; }}
      onClickCapture={(e) => { if (dragged.current) { dragged.current = false; e.stopPropagation(); e.preventDefault(); } else onClickCapture?.(e); }}
      // inline: the global [role=button] touch-action beats a utility class, and the browser would take the drag
      style={{ ...style, ...(selected && !edges ? { touchAction: 'none' } : null), transform: rot ? `rotate(${rot}deg)` : undefined }}
      className={`absolute ${edges ? '' : 'cursor-move'} ${selected ? 'z-10 outline-1 outline-accent' : ''} ${className}`}
    >
      {children}
      {selected && (
        <span aria-hidden className="pointer-events-none absolute inset-0 select-none">
          {edges && EDGE.map((cls) => (
            <i key={cls} data-handle="move" onPointerDown={(e) => start(e, 'move')} className={`pointer-events-auto absolute cursor-move touch-none ${cls}`} />
          ))}
          {(uniform ? CORNERS : [...SIDES, ...CORNERS]).map((h) => {
            const { sx, sy } = handleSigns(h);
            return (
              <i
                key={h}
                data-handle={h}
                onPointerDown={(e) => start(e, 'size', h)}
                style={{ left: `${50 + sx * 50}%`, top: `${50 + sy * 50}%`, ...counterZoom }}
                className={`pointer-events-auto absolute size-2.5 -translate-x-1/2 -translate-y-1/2 touch-none rounded-[2px] border-[1.5px] border-mint-ink bg-mint [--in:1px] [--mid:7px] [--out:13px] before:absolute pointer-coarse:[--mid:18.5px] pointer-coarse:[--out:36px] ${HIT_X[sx + 1]} ${HIT_Y[sy + 1]} ${CURSOR[h]}`}
              />
            );
          })}
          {rotatable && (
            <i
              data-handle="rot"
              title="Drag to rotate (hold Shift for 15° steps)"
              onPointerDown={(e) => start(e, 'rot')}
              style={{ top: knobBelow ? 'calc(100% + var(--stem) / var(--canvas-zoom, 1))' : 'calc(var(--stem) / var(--canvas-zoom, 1) * -1)', ...counterZoom }}
              className="pointer-events-auto absolute left-1/2 size-3 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none rounded-full border-[1.5px] border-mint-ink bg-mint [--stem:24px] before:absolute before:-inset-1.5 pointer-coarse:[--stem:40px] pointer-coarse:before:-inset-[17.5px]"
            />
          )}
          {readout && (
            <span
              style={{ transform: `translate(-50%, -50%) rotate(${-rot}deg)`, ...counterZoom }}
              className="absolute top-1/2 left-1/2 rounded-full bg-mint-ink px-2 py-0.5 font-mono text-[11px] whitespace-nowrap text-white tabular-nums"
            >
              {readout}
            </span>
          )}
        </span>
      )}
    </div>
  );
}
