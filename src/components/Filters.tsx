import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { FILTERS, ORIGINAL, applyFilter, type FilterSet, type Img } from '../lib/filters';
import { pixels, toCanvas } from '../lib/pdf';
import { loadPages, type SrcPage } from '../lib/raster';

const THUMB = 132; // px width of a filter thumbnail

/** Pages of the dropped files, a filter per page, and the current page rendered at `previewDpi` for live previews. */
export function useFilterPages(previewDpi: number, initial: FilterSet = ORIGINAL) {
  const [files, setFiles] = useState<File[]>([]);
  const [pages, setPages] = useState<SrcPage[]>([]);
  const [filters, setFilters] = useState<FilterSet[]>([]);
  const [cur, setCur] = useState(0);
  const [before, setBefore] = useState<Img>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  const open = async (list: File[]) => {
    setError(undefined); setLoading(true);
    try {
      const p = await loadPages(list);
      if (!p.length) throw new Error('empty');
      setFiles(list); setPages(p); setFilters(p.map(() => initial)); setCur(0);
    } catch (e) {
      setError((e as Error).name === 'PasswordException' ? 'This PDF is password-protected. Use “Remove Password” first.' : 'Those files couldn’t be opened.');
    } finally { setLoading(false); }
  };
  useEffect(() => {
    let alive = true;
    setBefore(undefined);
    void pages[cur]?.render(previewDpi).then((c) => { if (alive) setBefore(pixels(c)); c.width = c.height = 0; });
    return () => { alive = false; };
  }, [pages, cur, previewDpi]);
  const reset = () => { setFiles([]); setPages([]); setFilters([]); setBefore(undefined); };
  return { files, pages, filters, setFilters, cur, setCur, before, error, setError, loading, open, reset };
}

/** Before / after images of the current page, with page navigation. */
export function BeforeAfter({ before, after, cur, count, onPage }: { before?: Img; after?: string; cur: number; count: number; onPage: (n: number) => void }) {
  const src = useMemo(() => before && toCanvas(before).toDataURL('image/jpeg', 0.85), [before]);
  const pane = (label: string, url?: string) => (
    <figure className="min-w-0">
      <figcaption className="mb-1.5 text-[12px] font-medium uppercase tracking-wide text-faint">{label}</figcaption>
      <div className="grid aspect-[3/4] place-items-center overflow-hidden rounded-xl border border-line bg-surface-2 p-2">
        {url ? <img src={url} alt={`${label}, page ${cur + 1}`} className="max-h-full max-w-full rounded-sm shadow-md" /> : <span className="size-5 animate-pulse rounded-full bg-line-strong" />}
      </div>
    </figure>
  );
  return (
    <div>
      <div className="grid grid-cols-2 gap-3">{pane('Before', src)}{pane('After', after)}</div>
      {count > 1 && (
        <div className="mt-3 flex items-center justify-center gap-3 text-[13px] text-muted">
          <button onClick={() => onPage(cur - 1)} disabled={cur === 0} aria-label="Previous page" className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-30"><ChevronLeft className="size-4" /></button>
          <span className="tabular-nums">Page {cur + 1} of {count}</span>
          <button onClick={() => onPage(cur + 1)} disabled={cur === count - 1} aria-label="Next page" className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-30"><ChevronRight className="size-4" /></button>
        </div>
      )}
    </div>
  );
}

const SLIDERS: { key: Exclude<keyof FilterSet, 'id'>; label: string; min: number }[] = [
  { key: 'brightness', label: 'Brightness', min: -1 },
  { key: 'contrast', label: 'Contrast', min: -1 },
  { key: 'sharpness', label: 'Sharpness', min: 0 },
  { key: 'saturation', label: 'Saturation', min: -1 },
  { key: 'shadows', label: 'Shadow removal', min: 0 },
];

/** Strip of live filter thumbnails of `page`, manual sliders, and whether edits apply to every page or only `cur`. */
export function FilterPanel({ page, filters, cur, onChange }: { page?: Img; filters: FilterSet[]; cur: number; onChange: (f: FilterSet[]) => void }) {
  const [same, setSame] = useState(true);
  const f = filters[cur] ?? ORIGINAL;
  const thumbs = useMemo(() => {
    if (!page) return undefined;
    const c = document.createElement('canvas'), k = THUMB / page.width;
    c.width = THUMB; c.height = Math.round(page.height * k);
    c.getContext('2d')!.drawImage(toCanvas(page), 0, 0, c.width, c.height);
    const small = pixels(c);
    return FILTERS.map(({ id }) => toCanvas(applyFilter(small, { ...ORIGINAL, id }, THUMB / 2480)).toDataURL('image/jpeg', 0.8));
  }, [page]);
  const set = (next: FilterSet) => onChange(filters.map((x, i) => (same || i === cur ? next : x)));

  return (
    <div className="space-y-4">
      <div className="flex gap-2.5 overflow-x-auto pb-1 no-scrollbar" role="radiogroup" aria-label="Filter">
        {FILTERS.map(({ id, label }, i) => (
          <button key={id} role="radio" aria-checked={f.id === id} onClick={() => set({ ...f, id })}
            className={`w-[76px] shrink-0 overflow-hidden rounded-lg border-2 text-left transition-colors ${f.id === id ? 'border-accent' : 'border-transparent hover:border-line-strong'}`}>
            <span className="grid aspect-[3/4] place-items-center overflow-hidden bg-surface-2">
              {thumbs ? <img src={thumbs[i]} alt="" className="size-full object-cover object-top" /> : <span className="size-3 animate-pulse rounded-full bg-line-strong" />}
            </span>
            <span className="block truncate px-1 py-1 text-[11px] leading-tight">{label}</span>
          </button>
        ))}
      </div>
      <div className="grid gap-x-5 gap-y-2 sm:grid-cols-2">
        {SLIDERS.map(({ key, label, min }) => (
          <label key={key} className="block text-[13px] text-muted">
            {label} · {Math.round(f[key] * 100)}
            <input type="range" min={min} max={1} step={0.05} value={f[key]} onChange={(e) => set({ ...f, [key]: +e.target.value })} className="mt-1 w-full accent-[var(--accent)]" />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-4 text-[13px] text-muted">
        {filters.length > 1 && (
          <label className="inline-flex items-center gap-2">
            <input type="checkbox" checked={same} onChange={(e) => { setSame(e.target.checked); if (e.target.checked) onChange(filters.map(() => f)); }} className="accent-[var(--accent)]" />
            Same filter on every page
          </label>
        )}
        <button onClick={() => set({ ...ORIGINAL, id: f.id })} className="underline-offset-2 hover:text-fg hover:underline">Reset sliders</button>
      </div>
    </div>
  );
}
