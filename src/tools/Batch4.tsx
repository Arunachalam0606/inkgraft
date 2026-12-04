import { motion } from 'motion/react';
import { Check, ChevronLeft, ChevronRight, Copy, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import { OpTool } from '../components/OpTool';
import { CompareViews } from '../components/CompareViews';
import { ZoomButton, ZoomControls } from '../components/Zoom';
import { Button, Done, Dropzone, ErrorNote, FileChip, Group, Segmented, inputCls } from '../components/ui';
import { TransformBox } from '../components/TransformBox';
import { toFractions } from '../lib/transform';
import { useSinglePdf } from '../components/pages';
import { baseName, download, formatBytes, openPdf, readBytes, renderPage } from '../lib/pdf';
import { buildFrom } from '../lib/ops';
import { findPiiBoth, type PiiKind, type Word } from '../lib/pii';
import { ocrWorker, ocrWords, pageNeedsOcr, rasterize, textWords, type FRect } from '../lib/raster';
import { comparePageText, scanChangedTextPages, type DiffLine, type PageTextDiff } from '../lib/textDiff';

// ---------- Invert colours ----------
const FILTERS = {
  dark: { label: 'Dark mode', css: 'invert(1) hue-rotate(180deg)' },
  sepia: { label: 'Sepia', css: 'sepia(0.75) contrast(0.95) brightness(1.02)' },
  contrast: { label: 'High contrast', css: 'grayscale(1) contrast(1.8)' },
  gray: { label: 'Greyscale', css: 'grayscale(1)' },
} as const;
type FilterKey = keyof typeof FILTERS;
const firstPageRaster = async (bytes: Uint8Array, filter: string) => {
  const one = await buildFrom(bytes, [{ index: 0 }]);
  const doc = await openPdf(one);
  try { return await rasterize(doc, { dpi: 90, filter }); } finally { void doc.loadingTask.destroy(); }
};
export function Invert() {
  const [f, setF] = useState<FilterKey>('dark');
  return <OpTool action={`Convert to ${FILTERS[f].label.toLowerCase()}`} previewKey={f} preview={(b) => firstPageRaster(b, FILTERS[f].css)}
    note="Pages are re-rendered as images, so text in the result isn’t selectable."
    options={() => <Group label="Style"><Segmented id="inv" value={f} onChange={setF} options={(Object.keys(FILTERS) as FilterKey[]).map((k) => ({ value: k, label: FILTERS[k].label }))} /></Group>}
    run={async (p) => ({ data: await rasterize(p.doc, { dpi: 150, filter: FILTERS[f].css }), name: `${baseName(p.file.name)}-${f}.pdf` })} />;
}

// ---------- Redaction (manual + automatic) ----------
interface Box extends FRect { id: number; page: number; label?: string; on: boolean }
let bid = 0;
const KINDS: PiiKind[] = ['Aadhaar', 'PAN', 'Card', 'Account', 'IFSC', 'Phone', 'Email'];

function PageCanvas({ doc, page, boxes, onAdd, onToggle, onShape }: { doc: Awaited<ReturnType<typeof openPdf>>; page: number; boxes: Box[]; onAdd: (r: FRect) => void; onToggle: (id: number) => void; onShape: (id: number, r: FRect) => void }) {
  const [active, setActive] = useState<number>(); // the box with handles: the one last hovered, pressed or focused
  const [url, setUrl] = useState<string>();
  const [draft, setDraft] = useState<FRect>();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { let a = true; renderPage(doc, page, { width: 820 }).then((c) => a && setUrl(c.toDataURL('image/jpeg', 0.85))); return () => { a = false; }; }, [doc, page]);
  const at = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };
  const start = useRef<{ x: number; y: number } | undefined>(undefined);
  return (
    <div ref={ref} className="relative cursor-crosshair touch-none overflow-hidden rounded-lg bg-white shadow-[0_20px_60px_-25px_rgb(0_0_0/0.6)] select-none"
      onPointerDown={(e) => { if ((e.target as HTMLElement).closest('[data-box]')) return; ref.current!.setPointerCapture(e.pointerId); start.current = at(e); setDraft({ ...start.current, w: 0, h: 0 }); }}
      onPointerMove={(e) => { if (!start.current) return; const p = at(e), s = start.current; setDraft({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) }); }}
      onPointerUp={() => { if (draft && draft.w > 0.005 && draft.h > 0.004) onAdd(draft); start.current = undefined; setDraft(undefined); }}>
      {url ? <img src={url} alt={`Page ${page}`} className="block w-full" draggable={false} /> : <div className="aspect-[3/4]" />}
      {url && <ZoomButton src={url} label={`Page ${page}`} />}
      {boxes.map((b) => (
        // black boxes stay upright: the burned-in rectangle is axis-aligned
        <TransformBox key={b.id} role="button" data-box="1" selected={active === b.id} title={b.label ? `${b.label} — click to ${b.on ? 'keep' : 'redact'}` : 'Click to remove'} aria-label={b.label ?? 'Redaction box'}
          onPointerDown={() => setActive(b.id)} onPointerEnter={() => setActive(b.id)} onFocus={() => setActive(b.id)}
          onClick={() => onToggle(b.id)}
          onKeyUp={(e) => { if (e.key === 'Enter' || e.key === ' ') onToggle(b.id); }}
          onChange={(box, { stage }) => { const f = toFractions(box, stage); onShape(b.id, { x: f.fx, y: f.fy, w: f.fw, h: f.fh }); }}
          minSize={4}
          className={`transition-colors ${b.on ? 'bg-black/85 ring-1 ring-danger' : 'bg-transparent ring-2 ring-dashed ring-warning'}`}
          style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }} />
      ))}
      {draft && <span className="pointer-events-none absolute bg-black/60 ring-1 ring-danger" style={{ left: `${draft.x * 100}%`, top: `${draft.y * 100}%`, width: `${draft.w * 100}%`, height: `${draft.h * 100}%` }} />}
    </div>
  );
}

function RedactTool({ auto }: { auto: boolean }) {
  const { pdf, error, open, reset, setError } = useSinglePdf();
  const [page, setPage] = useState(1);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [words, setWords] = useState<Record<number, { text: Word[]; ocr: Word[] }>>();
  const [scan, setScan] = useState<{ n: number; ocr: boolean }>();
  const [kinds, setKinds] = useState<PiiKind[]>(KINDS);
  const [term, setTerm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();

  // collect words on every page: the PDF's text, or OCR when a page has none (scans)
  const readWords = async () => {
    if (!pdf) return {};
    const all: Record<number, { text: Word[]; ocr: Word[] }> = {};
    let worker: Awaited<ReturnType<typeof ocrWorker>> | undefined;
    try {
      for (let n = 1; n <= pdf.count; n++) {
        const w = await textWords(pdf.doc, n); let ocrW: Word[] = [];
        const ocr = await pageNeedsOcr(pdf.doc, n, w.length);
        setScan({ n, ocr });
        if (ocr) { worker ??= await ocrWorker(); ocrW = await ocrWords(pdf.doc, n, worker); }
        all[n] = { text: w, ocr: ocrW };
      }
    } finally { await worker?.terminate(); setScan(undefined); }
    setWords(all);
    return all;
  };
  const detect = async () => {
    const all = words ?? (await readWords());
    const found: Box[] = [];
    for (const [n, w] of Object.entries(all)) for (const h of findPiiBoth(w.text, w.ocr, kinds)) for (const b of h.boxes) found.push({ id: bid++, page: +n, x: b.x - 0.002, y: b.y - 0.002, w: b.w + 0.004, h: b.h + 0.004, label: `${h.kind}: ${h.text}`, on: true });
    setBoxes((cur) => [...cur.filter((b) => !b.label?.match(/^(Aadhaar|PAN|Card|Account|IFSC|Phone|Email):/)), ...found]);
    if (!found.length) setError('No personal data of the selected kinds was found.'); else setError(undefined);
  };
  const findTerm = async () => {
    const q = term.trim().toLowerCase(); if (!q) return;
    const all = words ?? (await readWords());
    const found: Box[] = [];
    for (const [n, w] of Object.entries(all)) [...w.text, ...w.ocr].forEach((x) => { if (x.text.toLowerCase().includes(q)) found.push({ id: bid++, page: +n, x: x.x - 0.002, y: x.y - 0.002, w: x.w + 0.004, h: x.h + 0.004, label: `“${x.text}”`, on: true }); });
    setBoxes((c) => [...c, ...found]);
    setError(found.length ? undefined : `“${term}” wasn’t found.`);
  };
  useEffect(() => { if (pdf && auto) void detect(); }, [pdf]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    if (!pdf) return;
    setBusy(true);
    try {
      const byPage: Record<number, FRect[]> = {};
      boxes.filter((b) => b.on).forEach((b) => (byPage[b.page] ??= []).push(b));
      const out = await rasterize(pdf.doc, { dpi: 150, boxes: byPage });
      const name = `${baseName(pdf.file.name)}-redacted.pdf`;
      download(out, name);
      setDone(`${boxes.filter((b) => b.on).length} areas blacked out on ${Object.keys(byPage).length} page(s) · ${formatBytes(out.length)} · ${name}`);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const again = () => { reset(); setBoxes([]); setWords(undefined); setDone(undefined); setPage(1); };

  const counts = useMemo(() => boxes.reduce<Record<string, number>>((a, b) => { const k = b.label?.split(':')[0] ?? 'Manual'; a[k] = (a[k] ?? 0) + (b.on ? 1 : 0); return a; }, {}), [boxes]);
  if (!pdf) return <><Dropzone onFiles={([f]) => open(f)} hint={auto ? 'Text PDFs and scans (scans are read with on-device OCR)' : undefined} /><ErrorNote error={error} /></>;
  const on = boxes.filter((b) => b.on).length;
  return (
    <div>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={again} />
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <div className="space-y-5 rounded-2xl border border-line bg-surface p-5 lg:sticky lg:top-6 lg:self-start">
          {auto && <>
            <Group label="Look for">
              <div className="flex flex-wrap gap-1.5">{KINDS.map((k) => (
                <button key={k} aria-pressed={kinds.includes(k)} onClick={() => setKinds((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]))}
                  className={`rounded-full border px-3 py-1 text-[12.5px] transition-colors ${kinds.includes(k) ? 'border-accent bg-accent/15 text-fg' : 'border-line text-muted'}`}>{k}</button>))}</div>
            </Group>
            <Button variant="secondary" onClick={detect} disabled={!!scan} className="w-full">Scan again</Button>
          </>}
          <div className="flex gap-2"><input dir="auto" value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && findTerm()} placeholder="Find text to black out" aria-label="Text to redact" className={inputCls} />
            <Button variant="secondary" onClick={findTerm} disabled={!term.trim() || !!scan}><Search className="size-4" /></Button></div>
          <p className="text-[13px] text-muted">Drag on the page to draw a box. Drag a box to move it or its handles to resize it. Click a box to switch it off.</p>
          {scan && <p className="text-[13px] text-fg" aria-live="polite">{scan.ocr ? 'Reading scanned' : 'Reading'} page {scan.n} of {pdf.count}…</p>}
          {Object.keys(counts).length > 0 && <ul className="space-y-1 text-[13px]">{Object.entries(counts).map(([k, v]) => <li key={k} className="flex justify-between"><span className="text-muted">{k}</span><span className="tabular-nums">{v}</span></li>)}</ul>}
          <Button busy={busy} disabled={!on || !!scan} onClick={apply} className="w-full">Redact {on} area{on === 1 ? '' : 's'}</Button>
          <p className="text-[12px] text-faint">Pages are rebuilt as images with the boxes burned in, so the hidden text is truly gone — not just covered.</p>
          <ErrorNote error={error} />
        </div>
        <div>
          <div className="mb-3 flex items-center justify-between text-[13px]">
            <span className="text-muted">{boxes.filter((b) => b.page === page).length} box(es) on this page</span>
            <span className="flex items-center gap-1">
              <button aria-label="Previous page" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-30"><ChevronLeft className="size-4" /></button>
              <span className="tabular-nums">Page {page} / {pdf.count}</span>
              <button aria-label="Next page" disabled={page >= pdf.count} onClick={() => setPage((p) => p + 1)} className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-30"><ChevronRight className="size-4" /></button>
            </span>
          </div>
          <PageCanvas doc={pdf.doc} page={page} boxes={boxes.filter((b) => b.page === page)}
            onShape={(id, r) => setBoxes((c) => c.map((b) => (b.id === id ? { ...b, ...r } : b)))}
            onAdd={(r) => setBoxes((c) => [...c, { ...r, id: bid++, page, on: true }])}
            onToggle={(id) => setBoxes((c) => c.flatMap((b) => (b.id !== id ? [b] : b.label ? [{ ...b, on: !b.on }] : [])))} />
        </div>
      </div>
      <Done show={!!done} title="Redacted — downloading" detail={done} onAgain={again} />
    </div>
  );
}
export const Redact = () => <RedactTool auto={false} />;
export const AutoRedact = () => <RedactTool auto />;

// ---------- Compare ----------
async function diffPage(a: Awaited<ReturnType<typeof openPdf>>, b: Awaited<ReturnType<typeof openPdf>>, n: number) {
  const [ca, cb] = await Promise.all([n <= a.numPages ? renderPage(a, n, { width: 600 }) : null, n <= b.numPages ? renderPage(b, n, { width: 600 }) : null]);
  const W = Math.max(ca?.width ?? 0, cb?.width ?? 0), H = Math.max(ca?.height ?? 0, cb?.height ?? 0);
  const grab = (c: HTMLCanvasElement | null) => { const x = document.createElement('canvas'); x.width = W; x.height = H; const g = x.getContext('2d')!; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); if (c) g.drawImage(c, 0, 0); return g.getImageData(0, 0, W, H); };
  const da = grab(ca), db = grab(cb);
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const g = out.getContext('2d')!; const od = g.createImageData(W, H);
  let changed = 0;
  for (let i = 0; i < da.data.length; i += 4) {
    const d = Math.abs(da.data[i] - db.data[i]) + Math.abs(da.data[i + 1] - db.data[i + 1]) + Math.abs(da.data[i + 2] - db.data[i + 2]);
    const l = (db.data[i] + db.data[i + 1] + db.data[i + 2]) / 3;
    if (d > 60) { changed++; od.data[i] = 235; od.data[i + 1] = 40; od.data[i + 2] = 70; od.data[i + 3] = 255; }
    else { const f = 0.25 * l + 190; od.data[i] = od.data[i + 1] = od.data[i + 2] = f; od.data[i + 3] = 255; }
  }
  g.putImageData(od, 0, 0);
  return { url: out.toDataURL('image/png'), a: ca?.toDataURL('image/jpeg', 0.8), b: cb?.toDataURL('image/jpeg', 0.8), pct: changed / (W * H) };
}
type CompareMode = 'visual' | 'text';
type TextDiffFilter = 'all' | 'changes';

function TextDiffView(props: {
  diff: PageTextDiff | undefined;
  filter: TextDiffFilter;
  changedPages: number[] | undefined;
  scanningPages: boolean;
  totalPages: number;
  currentPage: number;
  onChangeFilter: (filter: TextDiffFilter) => void;
  onJumpPage: (page: number) => void;
  onScanPages: () => void;
}) {
  const {
    diff,
    filter,
    changedPages,
    scanningPages,
    totalPages,
    currentPage,
    onChangeFilter,
    onJumpPage,
    onScanPages,
  } = props;

  const defaultCopied = false;
  const [copied, setCopied] = useState(defaultCopied);

  const visibleLines = useMemo(() => {
    if (!diff) return [];
    if (filter === 'changes') return diff.lines.filter((line) => line.kind !== 'unchanged');
    return diff.lines;
  }, [diff, filter]);

  const handleCopyDiff = async () => {
    if (!diff) return;
    const text = diff.lines
      .map((line) => `${line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' '} ${line.text}`)
      .join('\n');
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (!diff) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-8 text-center text-[13px] text-muted">
        Extracting and comparing text on page {currentPage}…
      </div>
    );
  }

  const noTextOnEitherPage = diff.leftLineCount === 0 && diff.rightLineCount === 0;
  const hasDifferences = diff.addedCount > 0 || diff.removedCount > 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-[13px]">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-medium text-success tabular-nums">+{diff.addedCount} added</span>

          <span className="font-medium text-danger tabular-nums">-{diff.removedCount} removed</span>

          <span className="text-muted tabular-nums">{diff.unchangedCount} unchanged</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            id="compare-text-filter"
            value={filter}
            onChange={onChangeFilter}
            options={[
              { value: 'all', label: 'All lines' },
              { value: 'changes', label: 'Changes only' },
            ]}
          />

          <Button variant="secondary" disabled={!diff.lines.length} onClick={() => void handleCopyDiff()}>
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            <span>{copied ? 'Copied' : 'Copy diff'}</span>
          </Button>
        </div>
      </div>

      {totalPages > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted">
          {changedPages ? (
            changedPages.length > 0 ? (
              <>
                <span>Pages with text changes:</span>

                {changedPages.map((pageNum) => (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => onJumpPage(pageNum)}
                    className={`rounded-lg border px-2 py-0.5 tabular-nums transition-colors ${
                      pageNum === currentPage
                        ? 'border-accent bg-accent/15 text-fg'
                        : 'border-line hover:border-line-strong hover:text-fg'
                    }`}
                  >
                    p{pageNum}
                  </button>
                ))}
              </>
            ) : (
              <span className="text-success">All {totalPages} pages have identical extracted text.</span>
            )
          ) : (
            <button
              type="button"
              disabled={scanningPages}
              onClick={onScanPages}
              className="rounded-lg border border-line px-2.5 py-1 text-[12px] hover:border-line-strong hover:text-fg disabled:opacity-40"
            >
              {scanningPages ? 'Scanning pages…' : `Scan all ${totalPages} pages for text changes`}
            </button>
          )}
        </div>
      )}

      {noTextOnEitherPage ? (
        <div className="rounded-2xl border border-line bg-surface p-6 text-[13px] text-warning">
          No selectable text found on page {currentPage} of either PDF (it may be scanned). Switch to Visual Diff or run OCR first.
        </div>
      ) : visibleLines.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-6 text-[13px] text-success">
          {hasDifferences ? 'No matching lines for the current filter.' : 'No text differences on this page.'}
        </div>
      ) : (
        <div className="max-h-[65vh] overflow-auto rounded-2xl border border-line bg-bg font-mono text-[12.5px] leading-relaxed">
          {visibleLines.map((line, index) => (
            <DiffLineRow key={`${index}-${line.kind}-${line.leftLine ?? 'x'}-${line.rightLine ?? 'x'}`} line={line} />
          ))}
        </div>
      )}
    </div>
  );
}

function DiffLineRow({ line }: { line: DiffLine }) {
  const rowCls =
    line.kind === 'added'
      ? 'bg-success/10 text-success'
      : line.kind === 'removed'
        ? 'bg-danger/10 text-danger'
        : 'text-muted';
  const tokenHighlightCls =
    line.kind === 'added' ? 'rounded bg-success/30 px-0.5 text-success' : 'rounded bg-danger/30 px-0.5 text-danger';
  const marker = line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' ';

  return (
    <div className={`grid grid-cols-[44px_44px_24px_minmax(0,1fr)] border-b border-line/60 px-2 py-1 last:border-b-0 ${rowCls}`}>
      <span className="pr-2 text-right text-[11px] text-faint tabular-nums select-none">{line.leftLine ?? ''}</span>

      <span className="pr-2 text-right text-[11px] text-faint tabular-nums select-none">{line.rightLine ?? ''}</span>

      <span className="text-center font-semibold select-none">{marker}</span>

      <span className="break-words whitespace-pre-wrap">
        {line.tokens
          ? line.tokens.map((token, idx) =>
              token.changed ? (
                <span key={idx} className={tokenHighlightCls}>
                  {token.text}
                </span>
              ) : (
                <span key={idx}>{token.text}</span>
              ),
            )
          : line.text}
      </span>
    </div>
  );
}

export function Compare() {
  const [fa, setFa] = useState<File>();
  const [fb, setFb] = useState<File>();
  const [docs, setDocs] = useState<[Awaited<ReturnType<typeof openPdf>>, Awaited<ReturnType<typeof openPdf>>]>();
  const [mode, setMode] = useState<CompareMode>('visual');
  const [textZoom, setTextZoom] = useState(1);
  const [page, setPage] = useState(1);
  const [res, setRes] = useState<Awaited<ReturnType<typeof diffPage>>>();
  const [textDiff, setTextDiff] = useState<PageTextDiff>();
  const [textFilter, setTextFilter] = useState<TextDiffFilter>('all');
  const [changedPages, setChangedPages] = useState<number[]>();
  const [scanningPages, setScanningPages] = useState(false);
  const [error, setError] = useState<string>();

  const pages = docs ? Math.max(docs[0].numPages, docs[1].numPages) : 0;

  const handleScanAllPages = async () => {
    if (!docs) return;
    setScanningPages(true);
    try {
      const changed = await scanChangedTextPages(docs[0], docs[1]);
      setChangedPages(changed);
    } finally {
      setScanningPages(false);
    }
  };

  useEffect(() => {
    if (!fa || !fb) return;
    setError(undefined);
    setChangedPages(undefined);
    Promise.all([readBytes(fa).then(openPdf), readBytes(fb).then(openPdf)])
      .then((d) => {
        setDocs(d);
        setPage(1);
      })
      .catch(() => setError('One of the files couldn’t be opened.'));
  }, [fa, fb]);

  useEffect(() => {
    if (!docs || mode !== 'visual') return;
    let alive = true;
    setRes(undefined);
    void diffPage(docs[0], docs[1], page).then((result) => {
      if (alive) setRes(result);
    });
    return () => {
      alive = false;
    };
  }, [docs, page, mode]);

  useEffect(() => {
    if (!docs || mode !== 'text') return;
    let alive = true;
    setTextDiff(undefined);
    void comparePageText(docs[0], docs[1], page).then((result) => {
      if (alive) setTextDiff(result);
    });
    return () => {
      alive = false;
    };
  }, [docs, page, mode]);

  useEffect(() => {
    if (!docs || mode !== 'text' || changedPages !== undefined || pages > 25) return;
    let alive = true;
    setScanningPages(true);
    void scanChangedTextPages(docs[0], docs[1])
      .then((changed) => {
        if (alive) setChangedPages(changed);
      })
      .finally(() => {
        if (alive) setScanningPages(false);
      });
    return () => {
      alive = false;
    };
  }, [docs, mode, changedPages, pages]);

  const slot = (label: string, f: File | undefined, set: (f?: File) => void) =>
    f ? (
      <FileChip
        file={f}
        onRemove={() => {
          set(undefined);
          setDocs(undefined);
          setRes(undefined);
          setTextDiff(undefined);
          setChangedPages(undefined);
        }}
      />
    ) : (
      <Dropzone onFiles={([x]) => set(x)} label={`Drop the ${label}`} />
    );

  return (
    <section>
      <div className="grid gap-4 md:grid-cols-2">
        {slot('original', fa, setFa)}
        {slot('changed version', fb, setFb)}
      </div>

      <ErrorNote error={error} />

      {docs && (
        <div className="mt-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-[13px]">
            <Segmented
              id="compare-mode"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'visual', label: 'Visual' },
                { value: 'text', label: 'Text' },
              ]}
            />

            {mode === 'visual' && (
              <span className={res && res.pct > 0.0005 ? 'text-danger' : 'text-success'}>
                {res
                  ? res.pct > 0.0005
                    ? `${(res.pct * 100).toFixed(2)}% of this page changed`
                    : 'No visible differences on this page'
                  : 'Comparing…'}
              </span>
            )}

            {docs[0].numPages !== docs[1].numPages && (
              <span className="text-warning">
                Page counts differ ({docs[0].numPages} vs {docs[1].numPages})
              </span>
            )}

            <span className="ml-auto flex items-center gap-1">
              <button
                type="button"
                aria-label="Previous page"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-30"
              >
                <ChevronLeft className="size-4" />
              </button>

              <span className="tabular-nums">
                Page {page} / {pages}
              </span>

              <button
                type="button"
                aria-label="Next page"
                disabled={page >= pages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-30"
              >
                <ChevronRight className="size-4" />
              </button>
            </span>
          </div>

          {mode === 'visual' ? (
            res && <CompareViews a={res.a} b={res.b} diff={res.url} page={page} />
          ) : (
            <div>
              <div className="mb-3 flex justify-end"><ZoomControls zoom={textZoom} onZoom={setTextZoom} /></div>
              <div style={{ zoom: textZoom }}>
            <TextDiffView
              diff={textDiff}
              filter={textFilter}
              changedPages={changedPages}
              scanningPages={scanningPages}
              totalPages={pages}
              currentPage={page}
              onChangeFilter={setTextFilter}
              onJumpPage={setPage}
              onScanPages={() => void handleScanAllPages()}
            />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ---------- Repair ----------
export function Repair() {
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [done, setDone] = useState<string>();
  const run = async (f: File) => {
    setFile(f); setBusy(true); setLog([]); setDone(undefined);
    const say = (s: string) => setLog((l) => [...l, s]);
    const bytes = await readBytes(f);
    const name = `${baseName(f.name)}-repaired.pdf`;
    try {
      say('Rebuilding the file structure…');
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, throwOnInvalidObject: false, updateMetadata: false });
      const out = await PDFDocument.create();
      (await out.copyPages(doc, doc.getPageIndices())).forEach((p) => out.addPage(p));
      const saved = await out.save();
      say(`Rebuilt ${out.getPageCount()} pages. Checking it opens…`);
      const check = await openPdf(saved); await check.getPage(1); void check.loadingTask.destroy();
      download(saved, name); setDone(`Structure rebuilt · ${out.getPageCount()} pages · ${formatBytes(saved.length)} · ${name}`); setBusy(false); return;
    } catch (e) { say(`Structure rebuild failed (${(e as Error).message.slice(0, 80)}). Trying page by page…`); }
    try {
      const doc = await openPdf(bytes);
      say(`pdf.js can read ${doc.numPages} pages — re-rendering them…`);
      const saved = await rasterize(doc, { dpi: 150 });
      download(saved, name); setDone(`Recovered by re-rendering · ${doc.numPages} pages · ${formatBytes(saved.length)} · ${name} (text becomes image)`);
    } catch (e) { say(`Couldn’t recover this file: ${(e as Error).message.slice(0, 120)}`); }
    setBusy(false);
  };
  return (
    <div>
      {file ? <FileChip file={file} onRemove={() => { setFile(undefined); setLog([]); setDone(undefined); }} /> : <Dropzone onFiles={([f]) => run(f)} />}
      {log.length > 0 && <ol className="mt-6 max-w-[640px] space-y-1.5 rounded-2xl border border-line bg-surface p-5 font-mono text-[12.5px] text-muted">{log.map((l, i) => <motion.li key={i} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }}>{l}</motion.li>)}{busy && <li className="animate-pulse">…</li>}</ol>}
      <Done show={!!done} title="Repaired — downloading" detail={done} onAgain={() => { setFile(undefined); setLog([]); setDone(undefined); }} />
    </div>
  );
}

