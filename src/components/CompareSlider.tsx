import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { Segmented } from './ui';
import { afterClip, keyPct, pointerPct, type Orientation } from '../lib/compareSlider';

/** Segmented control that picks the divider direction. */
export function OrientationToggle({ value, onChange }: { value: Orientation; onChange: (o: Orientation) => void }) {
  return (
    <Segmented id="compare-orientation" label="Divider direction" size="sm" value={value} onChange={onChange}
      options={[{ value: 'horizontal', label: 'Left / right' }, { value: 'vertical', label: 'Top / bottom' }]} />
  );
}

/**
 * Before / after divider. `before` fills the box and `after` is revealed beyond the handle.
 * Drag with a pointer or use the arrow keys, Home, End and Page keys on the focused handle.
 */
export function CompareSlider({ before, after, orientation, beforeLabel, afterLabel }: {
  before: ReactNode; after: ReactNode; orientation: Orientation; beforeLabel: string; afterLabel: string;
}) {
  const [pct, setPct] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const horizontal = orientation === 'horizontal';
  const move = (e: PointerEvent) => { if (box.current) setPct(pointerPct(orientation, e.clientX, e.clientY, box.current.getBoundingClientRect())); };
  const onKey = (e: KeyboardEvent) => {
    const next = keyPct(orientation, e.key, pct, e.shiftKey);
    if (next === undefined) return;
    e.preventDefault(); setPct(next);
  };
  return (
    <div ref={box} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); move(e); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e); }}
      className={`relative touch-none select-none ${horizontal ? 'cursor-ew-resize' : 'cursor-ns-resize'}`}>
      {before}
      <div aria-hidden className="absolute inset-0" style={{ clipPath: afterClip(orientation, pct) }}>{after}</div>
      <div className={`pointer-events-none absolute bg-accent ${horizontal ? 'inset-y-0 w-0.5 -translate-x-1/2' : 'inset-x-0 h-0.5 -translate-y-1/2'}`}
        style={horizontal ? { left: `${pct}%` } : { top: `${pct}%` }} />
      <div role="slider" tabIndex={0} aria-orientation={orientation} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}
        aria-label={`Divider between ${beforeLabel.toLowerCase()} and ${afterLabel.toLowerCase()}`} onKeyDown={onKey}
        className={`absolute grid size-11 place-items-center rounded-full bg-accent text-accent-fg shadow-[0_2px_8px_#00000040] outline-none transition-transform duration-150 ease-out focus-visible:ring-2 focus-visible:ring-fg active:scale-110 motion-reduce:transition-none ${horizontal ? '-translate-x-1/2 -translate-y-1/2' : '-translate-x-1/2 -translate-y-1/2'}`}
        style={horizontal ? { left: `${pct}%`, top: '50%' } : { left: '50%', top: `${pct}%` }}>
        <span aria-hidden className={`block ${horizontal ? 'h-4 w-1 border-x-2' : 'h-1 w-4 border-y-2'} border-current`} />
      </div>
    </div>
  );
}
