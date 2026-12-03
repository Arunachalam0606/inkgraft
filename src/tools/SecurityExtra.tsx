import * as pdfjs from 'pdfjs-dist';
import { AlertTriangle, ChevronLeft, ChevronRight, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Button, Done, Dropzone, ErrorNote, FileChip } from '../components/ui';
import { useSinglePdf } from '../components/pages';
import { baseName, download, formatBytes, renderPage } from '../lib/pdf';
import { scrubMetadata } from '../lib/scrubMeta';
import { findFilledBoxes } from '../lib/redactionCheck';
import { findPii, type PiiKind } from '../lib/pii';
import { ocrWorker, ocrWords, rasterize, textWords, type FRect } from '../lib/raster';

// ---------- Redaction Checker ----------

interface SuspectBox extends FRect {
  source: 'fill' | 'annotation';
  kind: 'dark' | 'light';
  exposedText: string[];
}

interface PageCheckResult {
  page: number;
  boxes: SuspectBox[];
  textCount: number;
}

function pdfRectToFRect(
  vp: ReturnType<Awaited<ReturnType<pdfjs.PDFDocumentProxy['getPage']>>['getViewport']>,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): FRect {
  const [vx1, vy1] = vp.convertToViewportPoint(x1, y1);
  const [vx2, vy2] = vp.convertToViewportPoint(x2, y2);
  const left = Math.max(0, Math.min(vx1, vx2) / vp.width);
  const top = Math.max(0, Math.min(vy1, vy2) / vp.height);
  const right = Math.min(1, Math.max(vx1, vx2) / vp.width);
  const bottom = Math.min(1, Math.max(vy1, vy2) / vp.height);
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

function overlapRatio(word: FRect, box: FRect): number {
  const ix = Math.max(0, Math.min(word.x + word.w, box.x + box.w) - Math.max(word.x, box.x));
  const iy = Math.max(0, Math.min(word.y + word.h, box.y + box.h) - Math.max(word.y, box.y));
  const area = word.w * word.h;
  return area > 0 ? (ix * iy) / area : 0;
}

async function inspectPageRedactions(
  doc: pdfjs.PDFDocumentProxy,
  pageNo: number,
): Promise<PageCheckResult> {
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale: 1 });
  const words = await textWords(doc, pageNo);
  const opList = await page.getOperatorList();
  const { OPS } = pdfjs;

  const rawBoxes: { rect: FRect; source: 'fill' | 'annotation'; kind: 'dark' | 'light' }[] = findFilledBoxes(opList, OPS, vp).map(({ rect, kind }) => ({ rect, source: 'fill', kind }));

  const annotations = await page.getAnnotations();
  for (const annot of annotations as { subtype?: string; rect?: number[]; color?: Uint8ClampedArray }[]) {
    if (!annot.rect || annot.rect.length < 4) continue;
    const isRedact = annot.subtype === 'Redact';
    const isDarkSquare =
      annot.subtype === 'Square' &&
      annot.color &&
      annot.color.length >= 3 &&
      (0.299 * annot.color[0] + 0.587 * annot.color[1] + 0.114 * annot.color[2]) / 255 < 0.22;

    if (isRedact || isDarkSquare) {
      const rect = pdfRectToFRect(vp, annot.rect[0], annot.rect[1], annot.rect[2], annot.rect[3]);
      if (rect.w > 0.005 && rect.h > 0.004) {
        rawBoxes.push({ rect, source: 'annotation', kind: 'dark' });
      }
    }
  }

  const boxes: SuspectBox[] = rawBoxes.map(({ rect, source, kind }) => {
    const exposedText = words
      .filter((w) => overlapRatio(w, rect) > 0.2)
      .map((w) => w.text);
    return { ...rect, source, kind, exposedText };
  });

  page.cleanup();
  return { page: pageNo, boxes, textCount: words.length };
}

export function RedactionChecker() {
  const { pdf, error, open, reset, setError } = useSinglePdf();
  const [checking, setChecking] = useState(false);
  const [results, setResults] = useState<PageCheckResult[]>();
  const [page, setPage] = useState(1);
  const [previewUrl, setPreviewUrl] = useState<string>();

  useEffect(() => {
    if (!pdf) {
      setResults(undefined);
      return;
    }
    let alive = true;
    setChecking(true);
    setError(undefined);
    (async () => {
      try {
        const list: PageCheckResult[] = [];
        for (let n = 1; n <= pdf.count; n++) {
          list.push(await inspectPageRedactions(pdf.doc, n));
        }
        if (alive) {
          setResults(list);
          setPage(1);
        }
      } catch (e) {
        if (alive) setError(`Inspection failed: ${(e as Error).message}`);
      } finally {
        if (alive) setChecking(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [pdf, setError]);

  useEffect(() => {
    if (!pdf) {
      setPreviewUrl(undefined);
      return;
    }
    let alive = true;
    renderPage(pdf.doc, page, { width: 760 }).then((c) => {
      if (alive) setPreviewUrl(c.toDataURL('image/jpeg', 0.86));
    });
    return () => {
      alive = false;
    };
  }, [pdf, page]);

  const again = () => {
    reset();
    setResults(undefined);
    setPreviewUrl(undefined);
  };

  if (!pdf) {
    return (
      <>
        <Dropzone
          onFiles={([f]) => open(f)}
          hint="Checks if hidden text still exists beneath blacked-out boxes or redaction annotations"
        />
        <ErrorNote error={error} />
      </>
    );
  }

  const exposedBoxes = results?.flatMap((r) =>
    r.boxes.filter((b) => b.exposedText.length > 0).map((b) => ({ page: r.page, ...b })),
  ) ?? [];
  const totalBoxes = results?.reduce((acc, r) => acc + r.boxes.length, 0) ?? 0;
  const currentResult = results?.find((r) => r.page === page);

  return (
    <div className="space-y-6">
      <FileChip file={pdf.file} extra={` · ${pdf.count} page(s)`} onRemove={again} />
      <ErrorNote error={error} />

      {checking && (
        <div className="rounded-2xl border border-line bg-surface p-5 text-[14px] text-muted">
          Inspecting PDF operator streams, annotations, and text layers…
        </div>
      )}

      {results && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
          <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 lg:sticky lg:top-6 lg:self-start">
            {exposedBoxes.length > 0 ? (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-rose-300">
                <div className="flex items-center gap-2 font-medium">
                  <ShieldAlert className="size-5 shrink-0" />
                  <span>Insecure redaction detected</span>
                </div>
                <p className="mt-1.5 text-[13px] opacity-90">
                  Found {exposedBoxes.length} blacked-out or white-covered area(s) with recoverable text still present underneath.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-emerald-300">
                <div className="flex items-center gap-2 font-medium">
                  <ShieldCheck className="size-5 shrink-0" />
                  <span>No hidden text under boxes</span>
                </div>
                <p className="mt-1.5 text-[13px] opacity-90">
                  Checked {pdf.count} page(s) and {totalBoxes} filled rectangle/annotation area(s). No overlapping text-layer items were found.
                </p>
              </div>
            )}

            {exposedBoxes.length > 0 && (
              <div className="space-y-2">
                <p className="text-[12px] font-medium uppercase tracking-wide text-faint">
                  Exposed text snippets
                </p>
                <ul className="max-h-[340px] space-y-2 overflow-y-auto pr-1 text-[13px]">
                  {exposedBoxes.map((item, idx) => (
                    <li
                      key={idx}
                      className="rounded-xl border border-line bg-bg p-3"
                    >
                      <button
                        type="button"
                        onClick={() => setPage(item.page)}
                        className="mb-1 text-[11.5px] font-medium text-accent hover:underline"
                      >
                        Page {item.page} ({item.kind === 'light' ? 'covered with a white box' : item.source === 'fill' ? 'blacked out' : 'redaction annotation'})
                      </button>
                      <p className="break-words font-mono text-[12px] text-fg">
                        {item.exposedText.join(' ')}
                      </p>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <p className="text-[12px] text-faint">
              Red outlines indicate dark areas with underlying text; green outlines indicate dark areas with no text-layer items underneath.
            </p>
          </div>

          <div>
            <div className="mb-3 flex items-center justify-between text-[13px]">
              <span className="text-muted">
                {currentResult ? `${currentResult.boxes.length} filled area(s) · ${currentResult.textCount} text words` : ''}
              </span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-30"
                >
                  <ChevronLeft className="size-4" />
                </button>
                <span className="tabular-nums">Page {page} / {pdf.count}</span>
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={page >= pdf.count}
                  onClick={() => setPage((p) => p + 1)}
                  className="rounded-lg p-1.5 hover:bg-surface-2 disabled:opacity-30"
                >
                  <ChevronRight className="size-4" />
                </button>
              </span>
            </div>

            <div className="relative overflow-hidden rounded-xl bg-white shadow-[0_20px_60px_-25px_rgb(0_0_0/0.6)]">
              {previewUrl ? (
                <img src={previewUrl} alt={`Page ${page}`} className="block w-full" />
              ) : (
                <div className="aspect-[3/4]" />
              )}
              {currentResult?.boxes.map((b, idx) => (
                <span
                  key={idx}
                  title={b.exposedText.length ? `Exposed: ${b.exposedText.join(' ')}` : 'Clean dark box'}
                  className={`pointer-events-none absolute border-2 ${
                    b.exposedText.length
                      ? 'border-rose-500 bg-rose-500/20'
                      : 'border-emerald-500 bg-emerald-500/10'
                  }`}
                  style={{
                    left: `${b.x * 100}%`,
                    top: `${b.y * 100}%`,
                    width: `${b.w * 100}%`,
                    height: `${b.h * 100}%`,
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Privacy Scanner ----------

interface PiiFinding {
  id: number;
  page: number;
  kind: PiiKind;
  text: string;
  boxes: FRect[];
  selected: boolean;
}

interface MetadataRisk {
  key: string;
  value: string;
}

let findingSeq = 0;

export function PrivacyScanner() {
  const { pdf, error, open, reset, setError } = useSinglePdf();
  const [scanning, setScanning] = useState(false);
  const [scanStatus, setScanStatus] = useState<string>();
  const [findings, setFindings] = useState<PiiFinding[]>([]);
  const [metaRisks, setMetaRisks] = useState<MetadataRisk[]>([]);
  const [scrubMeta, setScrubMeta] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();

  useEffect(() => {
    if (!pdf) {
      setFindings([]);
      setMetaRisks([]);
      return;
    }
    let alive = true;
    setScanning(true);
    setError(undefined);
    setDone(undefined);

    (async () => {
      let worker: Awaited<ReturnType<typeof ocrWorker>> | undefined;
      try {
        // 1. Metadata scan
        const libDoc = await PDFDocument.load(pdf.bytes, { ignoreEncryption: true, updateMetadata: false });
        const metaList: MetadataRisk[] = [];
        const addMeta = (key: string, val: string | Date | undefined) => {
          if (!val) return;
          const str = val instanceof Date ? val.toISOString() : String(val).trim();
          if (str) metaList.push({ key, value: str });
        };
        addMeta('Title', libDoc.getTitle());
        addMeta('Author', libDoc.getAuthor());
        addMeta('Subject', libDoc.getSubject());
        addMeta('Keywords', libDoc.getKeywords());
        addMeta('Creator', libDoc.getCreator());
        addMeta('Producer', libDoc.getProducer());
        addMeta('Creation Date', libDoc.getCreationDate());
        addMeta('Modification Date', libDoc.getModificationDate());

        const jsMeta = await pdf.doc.getMetadata().catch(() => null);
        if (jsMeta?.metadata) {
          metaList.push({ key: 'XMP Stream', value: 'Embedded XMP metadata present' });
        }

        // 2. Text & OCR PII scan
        const piiList: PiiFinding[] = [];
        for (let n = 1; n <= pdf.count; n++) {
          if (!alive) return;
          let words = await textWords(pdf.doc, n);
          const needsOcr = words.length < 3;
          setScanStatus(`${needsOcr ? 'OCR scanning' : 'Scanning'} page ${n} of ${pdf.count}…`);
          if (needsOcr) {
            worker ??= await ocrWorker();
            words = await ocrWords(pdf.doc, n, worker);
          }
          for (const hit of findPii(words)) {
            piiList.push({
              id: findingSeq++,
              page: n,
              kind: hit.kind,
              text: hit.text,
              boxes: hit.boxes.map((b) => ({
                x: Math.max(0, b.x - 0.002),
                y: Math.max(0, b.y - 0.002),
                w: b.w + 0.004,
                h: b.h + 0.004,
              })),
              selected: true,
            });
          }
        }

        if (alive) {
          setMetaRisks(metaList);
          setFindings(piiList);
        }
      } catch (e) {
        if (alive) setError(`Scan failed: ${(e as Error).message}`);
      } finally {
        await worker?.terminate();
        if (alive) {
          setScanning(false);
          setScanStatus(undefined);
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [pdf, setError]);

  const exportCleaned = async () => {
    if (!pdf) return;
    setBusy(true);
    setError(undefined);
    try {
      const selectedFindings = findings.filter((f) => f.selected);
      let workingBytes = pdf.bytes;

      if (selectedFindings.length > 0) {
        const byPage: Record<number, FRect[]> = {};
        for (const f of selectedFindings) {
          (byPage[f.page] ??= []).push(...f.boxes);
        }
        workingBytes = await rasterize(pdf.doc, { dpi: 150, boxes: byPage });
      }

      const outDoc = await PDFDocument.load(workingBytes, {
        ignoreEncryption: true,
        updateMetadata: false,
      });

      if (scrubMeta) {
        scrubMetadata(outDoc);
      }

      const saved = await outDoc.save();
      const name = `${baseName(pdf.file.name)}-privacy-cleaned.pdf`;
      download(saved, name);
      setDone(
        `Redacted ${selectedFindings.length} PII item(s)${scrubMeta ? ' · metadata scrubbed' : ''} · ${formatBytes(saved.length)} · ${name}`,
      );
    } catch (e) {
      setError(`Export failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const again = () => {
    reset();
    setFindings([]);
    setMetaRisks([]);
    setDone(undefined);
  };

  if (!pdf) {
    return (
      <>
        <Dropzone
          onFiles={([f]) => open(f)}
          hint="Scans text, OCRs scanned pages for PII, and audits hidden PDF metadata"
        />
        <ErrorNote error={error} />
      </>
    );
  }

  const selectedCount = findings.filter((f) => f.selected).length;

  return (
    <div className="max-w-[760px] space-y-6">
      <FileChip file={pdf.file} extra={` · ${pdf.count} page(s)`} onRemove={again} />
      <ErrorNote error={error} />

      {scanning && (
        <div className="rounded-2xl border border-line bg-surface p-5 text-[14px] text-muted" aria-live="polite">
          {scanStatus ?? 'Scanning document…'}
        </div>
      )}

      {!scanning && (
        <>
          <div className="rounded-2xl border border-line bg-surface p-5 space-y-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 font-medium">
                {findings.length + metaRisks.length > 0 ? (
                  <AlertTriangle className="size-5 text-amber-400" />
                ) : (
                  <ShieldCheck className="size-5 text-emerald-400" />
                )}
                Privacy Audit Summary
              </span>
              <span className="text-[13px] text-muted">
                {findings.length} PII hit(s) · {metaRisks.length} metadata field(s)
              </span>
            </div>

            {metaRisks.length > 0 && (
              <div className="space-y-2 rounded-xl border border-line bg-bg p-4">
                <label className="flex items-center justify-between gap-2 text-[13px] font-medium">
                  <span>Document Metadata Risks ({metaRisks.length})</span>
                  <input
                    type="checkbox"
                    checked={scrubMeta}
                    onChange={(e) => setScrubMeta(e.target.checked)}
                    className="size-4 accent-[var(--accent)]"
                  />
                </label>
                <ul className="space-y-1 text-[12.5px] text-muted">
                  {metaRisks.map((m) => (
                    <li key={m.key} className="flex justify-between gap-4">
                      <span className="text-faint">{m.key}</span>
                      <span className="truncate font-mono text-fg">{m.value}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {findings.length > 0 ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[13px] text-muted">
                  <span>Detected Personal Data ({selectedCount} selected to redact)</span>
                  <button
                    type="button"
                    onClick={() =>
                      setFindings((list) =>
                        list.map((item) => ({ ...item, selected: selectedCount < list.length })),
                      )
                    }
                    className="text-accent hover:underline"
                  >
                    {selectedCount < findings.length ? 'Select all' : 'Deselect all'}
                  </button>
                </div>
                <ul className="max-h-[300px] space-y-1.5 overflow-y-auto pr-1">
                  {findings.map((f) => (
                    <li key={f.id}>
                      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-bg px-3.5 py-2.5 text-[13px] hover:border-line-strong">
                        <span className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={f.selected}
                            onChange={(e) =>
                              setFindings((list) =>
                                list.map((item) =>
                                  item.id === f.id ? { ...item, selected: e.target.checked } : item,
                                ),
                              )
                            }
                            className="size-4 accent-[var(--accent)]"
                          />
                          <span className="rounded bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-muted">
                            {f.kind}
                          </span>
                          <span className="truncate font-mono text-fg">{f.text}</span>
                        </span>
                        <span className="shrink-0 text-[12px] text-faint">p.{f.page}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-[13px] text-muted">
                No Aadhaar, PAN, Card, Account, IFSC, Phone, or Email patterns were detected.
              </p>
            )}

            <Button
              busy={busy}
              disabled={selectedCount === 0 && !(scrubMeta && metaRisks.length > 0)}
              onClick={() => void exportCleaned()}
              className="w-full"
            >
              Export Redacted &amp; Metadata-Scrubbed PDF
            </Button>
          </div>

          <Done show={!!done} title="Privacy-cleaned PDF ready" detail={done} onAgain={again} />
        </>
      )}
    </div>
  );
}
