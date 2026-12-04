import { Maximize2, Minus, Plus, X } from 'lucide-react';
import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';

const STEPS = [0.5, 0.75, 1, 1.5, 2, 3, 4, 6];
export const stepZoom = (z: number, dir: 1 | -1) => (dir > 0 ? STEPS.find((s) => s > z) ?? z : [...STEPS].reverse().find((s) => s < z) ?? z);

const btn = 'grid size-11 place-items-center rounded-full text-fg hover:bg-surface-2 active:scale-[0.94] disabled:opacity-30';

export function ZoomControls({ zoom, onZoom }: { zoom: number; onZoom: (z: number) => void }) {
  return (
    <span className="inline-flex items-center rounded-full bg-raised shadow-[0_0_0_1px_var(--line)]">
      <button type="button" className={btn} aria-label="Zoom out" disabled={zoom <= STEPS[0]} onClick={() => onZoom(stepZoom(zoom, -1))}><Minus className="size-4" /></button>
      <button type="button" className="h-11 w-14 font-mono text-[12px] tabular-nums text-muted" aria-label="Fit to width" onClick={() => onZoom(1)}>{Math.round(zoom * 100)}%</button>
      <button type="button" className={btn} aria-label="Zoom in" disabled={zoom >= STEPS[STEPS.length - 1]} onClick={() => onZoom(stepZoom(zoom, 1))}><Plus className="size-4" /></button>
    </span>
  );
}

function Viewer({ src, load, label, onClose }: { src?: string; load?: () => Promise<string>; label: string; onClose: () => void }) {
  const [url, setUrl] = useState(src);
  const [zoom, setZoom] = useState(1);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true;
    void load?.().then((u) => { if (alive) setUrl(u); });
    close.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === '+' || e.key === '=') setZoom((z) => stepZoom(z, 1));
      if (e.key === '-') setZoom((z) => stepZoom(z, -1));
    };
    window.addEventListener('keydown', key);
    return () => { alive = false; window.removeEventListener('keydown', key); };
    // load once per opening
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return createPortal(
    <div role="dialog" aria-modal aria-label={label} className="fixed inset-0 z-[70] flex flex-col bg-bg pt-[var(--safe-t)] pb-[var(--safe-b)]" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-3 px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-[14px] text-muted" dir="auto">{label}</span>
        <ZoomControls zoom={zoom} onZoom={setZoom} />
        <button ref={close} type="button" className={btn} aria-label="Close" onClick={onClose}><X className="size-5" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-desk p-3">
        {url && <img src={url} alt={label} style={{ width: `${zoom * 100}%`, maxWidth: 'none' }} className="mx-auto block max-w-none bg-white" />}
      </div>
    </div>,
    document.body,
  );
}

/**
 * The corner magnify button on a preview; put it inside a `relative` box. `load` can render a sharper image on open.
 * It is a span so it can sit inside a tile that is itself a button.
 */
export function ZoomButton({ src, load, label }: { src?: string; load?: () => Promise<string>; label: string }) {
  const [open, setOpen] = useState(false);
  const stop = (e: SyntheticEvent) => { e.stopPropagation(); e.preventDefault(); };
  return (
    <>
      <span role="button" tabIndex={0} aria-label={`Zoom ${label}`} title="Zoom"
        onPointerDown={stop} onClick={(e) => { stop(e); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { stop(e); setOpen(true); } }}
        className="absolute right-1 bottom-1 z-10 grid size-8 cursor-zoom-in place-items-center rounded-full bg-black/60 text-white pointer-coarse:size-10">
        <Maximize2 className="size-3.5" />
      </span>
      {open && <Viewer src={src} load={load} label={label} onClose={() => setOpen(false)} />}
    </>
  );
}
