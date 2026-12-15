import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { itemChoice, type EditMap, type Mark } from '../lib/rebuild';
import type { ReviewWord } from '../lib/rebuildPdf';
import { Switch } from './ui';
import { ZoomControls } from './Zoom';

/** How each kind of change is drawn in the preview (and its legend). Only the preview has them: the PDF never does. */
const MARK: Record<Mark['kind'], { label: string; cls: string }> = {
  text: { label: 'Typed text', cls: 'border border-muted bg-muted/10' },
  rule: { label: 'Rebuilt rule or line', cls: 'border-2 border-dotted border-fg' },
  removed: { label: 'Removed mark or edge residue', cls: 'border border-dashed border-danger bg-danger/10' },
  drawing: { label: 'Page kept as a picture', cls: 'border-2 border-dashed border-muted' },
};

/** The cleaned page with a numbered, tappable box on every item that needs approval. Boxes sit at page coordinates, as percentages of the picture. */
export function ScanReview({ png, size, items, edits, page, count, onPage, focus, onFocus, marks, fixed }: {
  png: Blob; size: { w: number; h: number }; items: ReviewWord[]; edits: EditMap; page: number; count: number; onPage: (n: number) => void;
  focus?: string; onFocus: (id: string) => void; marks: Mark[]; fixed: string[];
}) {
  const [zoom, setZoom] = useState(1), [changes, setChanges] = useState(false), [boxes, setBoxes] = useState(true);
  const [url, setUrl] = useState<string>();
  useEffect(() => { const u = URL.createObjectURL(png); setUrl(u); return () => URL.revokeObjectURL(u); }, [png]);
  const at = useRef<Record<string, HTMLElement | null>>({});
  useEffect(() => { if (focus) at.current[focus]?.scrollIntoView({ block: 'center', inline: 'center' }); }, [focus, page]);
  const pos = (b: { x: number; y: number; w: number; h: number }) => ({ left: `${(b.x / size.w) * 100}%`, top: `${(b.y / size.h) * 100}%`, width: `${(b.w / size.w) * 100}%`, height: `${(b.h / size.h) * 100}%` });
  const shown = new Set(marks.map((m) => m.kind));
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[13px] text-muted">
          <button type="button" onClick={() => onPage(page - 1)} disabled={page === 0} aria-label="Previous page" className="grid size-8 place-items-center rounded-lg hover:bg-surface-2 disabled:opacity-30 pointer-coarse:size-11"><ChevronLeft className="size-4" /></button>
          <span className="tabular-nums">Page {page + 1} of {count}</span>
          <button type="button" onClick={() => onPage(page + 1)} disabled={page === count - 1} aria-label="Next page" className="grid size-8 place-items-center rounded-lg hover:bg-surface-2 disabled:opacity-30 pointer-coarse:size-11"><ChevronRight className="size-4" /></button>
        </div>
        <ZoomControls zoom={zoom} onZoom={setZoom} />
      </div>
      <div className="max-h-[70vh] overflow-auto overscroll-contain rounded-[20px] bg-raised p-2 shadow-[inset_0_0_0_1px_var(--line)]">
        <div className="relative mx-auto" style={{ width: `${zoom * 100}%` }}>
          <img src={url} alt={`Page ${page + 1} as cleaned, with the items to approve boxed`} className="block w-full select-none bg-white" draggable={false} />
          {changes && marks.map((m, i) => <div key={i} aria-hidden className={`pointer-events-none absolute ${MARK[m.kind].cls}`} style={pos(m.box)} />)}
          {boxes && items.filter((it) => it.page === page).map((it) => {
            const n = items.indexOf(it) + 1, done = !!edits.get(it.id)?.confirmed, on = focus === it.id;
            return (
              <button key={it.id} type="button" ref={(el) => { at.current[it.id] = el; }} onClick={() => onFocus(it.id)} aria-label={`Item ${n}: ${done ? 'approved' : 'needs approval'}${itemChoice(it, edits) === 'dust' ? ', to be removed' : ''}`} aria-pressed={on}
                className={`absolute border-2 outline-offset-2 transition-[opacity,transform] duration-150 before:absolute before:left-1/2 before:top-1/2 before:size-6 before:-translate-x-1/2 before:-translate-y-1/2 before:content-[''] pointer-coarse:before:size-11 active:scale-[0.97] ${done ? 'border-success' : 'border-warning'} ${on ? 'outline-2 outline-fg' : ''}`}
                style={pos(it.box)}>
                <span className={`absolute -left-0.5 -top-5 min-w-4 rounded px-1 font-mono text-[10px] leading-4 text-bg ${done ? 'bg-success' : 'bg-warning'}`}>{n}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="mt-3 grid gap-2 text-[12.5px] text-muted">
        <Switch checked={boxes} onChange={setBoxes}>Show approval boxes</Switch>
        <Switch checked={changes} onChange={setChanges}>Show changes</Switch>
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Legend">
          <li className="flex items-center gap-2"><span className="size-3 border-2 border-warning" />Needs approval</li>
          <li className="flex items-center gap-2"><span className="size-3 border-2 border-success" />Approved</li>
          {changes && (Object.keys(MARK) as Mark['kind'][]).filter((k) => shown.has(k)).map((k) => <li key={k} className="flex items-center gap-2"><span className={`size-3 ${MARK[k].cls}`} />{MARK[k].label}</li>)}
          {changes && fixed.length > 0 && <li>Page {fixed.join(' and ')}</li>}
        </ul>
        <p>Boxes are only in this preview. The PDF carries none.</p>
      </div>
    </div>
  );
}
