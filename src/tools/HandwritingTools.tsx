import '@fontsource/caveat/400.css';
import '@fontsource/caveat/600.css';
import { ChevronLeft, ChevronRight, FileText, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { Button, Done, Dropzone, ErrorNote, FileChip, Group, Segmented } from '../components/ui';
import { baseName, download, formatBytes, openPdf, readBytes, renderPage } from '../lib/pdf';
import { ocrWorker } from '../lib/raster';

type Paper = 'ruled' | 'grid' | 'plain';
const INK = { blue: '#1f3a9e', black: '#1b1c20' } as const;
const PAGE_W = 1240;
const PAGE_H = 1754; // A4 at 150 DPI

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function renderHandwritingPages(
  text: string,
  opts: { paper: Paper; ink: string; size: number; messy: number },
): HTMLCanvasElement[] {
  const line = opts.size * 1.55;
  const left = 170;
  const right = PAGE_W - 90;
  const top = 210;
  const pages: HTMLCanvasElement[] = [];
  let ctx!: CanvasRenderingContext2D;
  let y = 0;
  const rand = makeRng(13);

  const newPage = () => {
    const canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    ctx = canvas.getContext('2d')!;
    pages.push(canvas);
    ctx.fillStyle = '#fdfcf7';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);

    if (opts.paper === 'ruled') {
      ctx.strokeStyle = '#a9c4e8';
      ctx.lineWidth = 1.4;
      for (let ly = top + line * 0.25; ly < PAGE_H - 80; ly += line) {
        ctx.beginPath();
        ctx.moveTo(0, ly);
        ctx.lineTo(PAGE_W, ly);
        ctx.stroke();
      }
      ctx.strokeStyle = '#e8a3a3';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(left - 30, 0);
      ctx.lineTo(left - 30, PAGE_H);
      ctx.stroke();
    } else if (opts.paper === 'grid') {
      ctx.strokeStyle = '#dfe5ee';
      ctx.lineWidth = 1;
      for (let g = 0; g < PAGE_W; g += 40) {
        ctx.beginPath();
        ctx.moveTo(g, 0);
        ctx.lineTo(g, PAGE_H);
        ctx.stroke();
      }
      for (let g = 0; g < PAGE_H; g += 40) {
        ctx.beginPath();
        ctx.moveTo(0, g);
        ctx.lineTo(PAGE_W, g);
        ctx.stroke();
      }
    }
    y = top;
  };

  newPage();
  const font = (scale: number) => `600 ${Math.round(opts.size * scale)}px Caveat, cursive`;

  for (const para of text.replace(/\r/g, '').split('\n')) {
    let x = left + (rand() - 0.5) * 6 * opts.messy;
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const k = 1 + (rand() - 0.5) * 0.08 * opts.messy;
      ctx.font = font(k);
      const w = ctx.measureText(word).width;
      if (x + w > right && x > left + 10) {
        y += line;
        x = left + (rand() - 0.5) * 6 * opts.messy;
      }
      if (y > PAGE_H - 120) {
        newPage();
        x = left;
        ctx.font = font(k);
      }
      ctx.save();
      ctx.translate(x, y + (rand() - 0.5) * 4 * opts.messy);
      ctx.rotate(((rand() - 0.5) * 1.6 * opts.messy * Math.PI) / 180);
      ctx.fillStyle = opts.ink;
      ctx.globalAlpha = 0.86 + rand() * 0.14;
      ctx.fillText(word, 0, 0);
      ctx.restore();
      x += w + opts.size * (0.28 + rand() * 0.08 * opts.messy);
    }
    y += line;
    if (y > PAGE_H - 120) newPage();
  }

  return pages;
}

async function extractPdfText(file: File): Promise<string> {
  const bytes = await readBytes(file);
  const doc = await openPdf(bytes);
  try {
    const pageTexts: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const lines: string[] = [];
      let currentLine = '';
      let lastY: number | undefined;

      for (const item of content.items) {
        if (!('str' in item)) continue;
        const y = item.transform[5];
        if (lastY !== undefined && Math.abs(y - lastY) > 4) {
          if (currentLine.trim()) lines.push(currentLine.trim());
          currentLine = item.str;
        } else {
          currentLine += (currentLine && !currentLine.endsWith(' ') && !item.str.startsWith(' ') ? ' ' : '') + item.str;
        }
        lastY = y;
      }
      if (currentLine.trim()) lines.push(currentLine.trim());
      pageTexts.push(lines.join('\n'));
    }
    return pageTexts.filter(Boolean).join('\n\n');
  } finally {
    void doc.loadingTask.destroy();
  }
}

const DEFAULT_NOTE =
  'Meeting Notes — Project Review\n\n' +
  '1. Finalise the client-side PDF pipeline\n' +
  '2. Verify zero-upload privacy guarantees\n' +
  '3. Export handwritten summary for archival\n\n' +
  'Drop a PDF above to convert its text automatically, or edit this text directly.';

export function PdfToHandwriting() {
  const [sourceFile, setSourceFile] = useState<File>();
  const [text, setText] = useState(DEFAULT_NOTE);
  const [paper, setPaper] = useState<Paper>('ruled');
  const [ink, setInk] = useState<keyof typeof INK>('blue');
  const [size, setSize] = useState(46);
  const [messy, setMessy] = useState(1);
  const [ready, setReady] = useState(false);
  const [pageCount, setPageCount] = useState(1);
  const [previewPage, setPreviewPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const previewRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void document.fonts.load('600 40px Caveat').then(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => {
      const pages = renderHandwritingPages(text || ' ', {
        paper,
        ink: INK[ink],
        size,
        messy,
      });
      setPageCount(pages.length);
      const clamped = Math.min(previewPage, pages.length);
      if (clamped !== previewPage) setPreviewPage(clamped);
      const canvas = previewRef.current;
      if (!canvas) return;
      canvas.width = PAGE_W / 2;
      canvas.height = PAGE_H / 2;
      canvas.getContext('2d')!.drawImage(pages[clamped - 1], 0, 0, PAGE_W / 2, PAGE_H / 2);
    }, 150);
    return () => clearTimeout(timer);
  }, [text, paper, ink, size, messy, ready, previewPage]);

  const handlePdfUpload = async (file: File) => {
    setError(undefined);
    setDone(undefined);
    setExtracting(true);
    try {
      const extracted = await extractPdfText(file);
      if (!extracted.trim()) {
        setError('No selectable text was found in that PDF. Try Handwriting → PDF or OCR first.');
        return;
      }
      setSourceFile(file);
      setText(extracted);
      setPreviewPage(1);
    } catch {
      setError('Could not read that PDF. Make sure it is not password-protected.');
    } finally {
      setExtracting(false);
    }
  };

  const handleSave = async () => {
    if (!text.trim() || !ready) return;
    setBusy(true);
    setError(undefined);
    try {
      const doc = await PDFDocument.create();
      const canvases = renderHandwritingPages(text, {
        paper,
        ink: INK[ink],
        size,
        messy,
      });
      for (const canvas of canvases) {
        const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/jpeg', 0.88));
        const img = await doc.embedJpg(new Uint8Array(await blob.arrayBuffer()));
        doc.addPage([595.28, 841.89]).drawImage(img, { x: 0, y: 0, width: 595.28, height: 841.89 });
      }
      const out = await doc.save();
      const outName = sourceFile ? `${baseName(sourceFile.name)}-handwritten.pdf` : 'handwritten-notes.pdf';
      download(out, outName);
      setDone(`${doc.getPageCount()} page(s) · ${formatBytes(out.length)} · ${outName}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
      <div className="space-y-4 rounded-2xl border border-line bg-surface p-5">
        {sourceFile ? (
          <FileChip
            file={sourceFile}
            extra=" · text extracted"
            onRemove={() => {
              setSourceFile(undefined);
              setText(DEFAULT_NOTE);
            }}
          />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-line-strong bg-bg px-4 py-3">
            <span className="flex items-center gap-2 text-[13px] text-muted">
              <FileText className="size-4 text-ink" />
              Import text from a PDF or type below
            </span>
            <Button
              variant="secondary"
              busy={extracting}
              onClick={() => fileInputRef.current?.click()}
              className="px-3.5 py-1.5 text-[13px]"
            >
              <Upload className="size-3.5" />
              Choose PDF
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              hidden
              accept="application/pdf,.pdf"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handlePdfUpload(file);
                e.target.value = '';
              }}
            />
          </div>
        )}

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={11}
          aria-label="Text to render as handwriting"
          className="w-full resize-y rounded-xl border border-line-strong bg-bg p-4 text-[14px] leading-relaxed outline-none focus:border-line-strong"
        />

        <div className="flex flex-wrap gap-4">
          <Group label="Paper">
            <Segmented
              id="pdf-hw-paper"
              value={paper}
              onChange={setPaper}
              options={[
                { value: 'ruled', label: 'Ruled' },
                { value: 'grid', label: 'Grid' },
                { value: 'plain', label: 'Plain' },
              ]}
            />
          </Group>
          <Group label="Ink">
            <Segmented
              id="pdf-hw-ink"
              value={ink}
              onChange={setInk}
              options={[
                { value: 'blue', label: 'Blue' },
                { value: 'black', label: 'Black' },
              ]}
            />
          </Group>
        </div>

        <label className="block text-[13px] text-muted">
          Font size · {size}px
          <input
            type="range"
            min={32}
            max={64}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
            className="mt-1 w-full accent-[var(--accent)]"
          />
        </label>

        <label className="block text-[13px] text-muted">
          Natural variation · {Math.round(messy * 100)}%
          <input
            type="range"
            min={0}
            max={2}
            step={0.1}
            value={messy}
            onChange={(e) => setMessy(Number(e.target.value))}
            className="mt-1 w-full accent-[var(--accent)]"
          />
        </label>

        <Button onClick={handleSave} busy={busy} disabled={!text.trim() || !ready} className="w-full">
          Download Handwritten PDF · {pageCount} page{pageCount === 1 ? '' : 's'}
        </Button>

        <ErrorNote error={error} />
        <Done show={!!done} title="Handwritten PDF ready" detail={done} onAgain={() => setDone(undefined)} />
      </div>

      <div className="lg:sticky lg:top-6 lg:self-start">
        <div className="mb-2 flex items-center justify-between text-[12px] text-faint">
          <span>Preview · page {previewPage} of {pageCount}</span>
          {pageCount > 1 && (
            <span className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Previous preview page"
                disabled={previewPage <= 1}
                onClick={() => setPreviewPage((p) => p - 1)}
                className="rounded p-1 hover:bg-surface-2 disabled:opacity-30"
              >
                <ChevronLeft className="size-3.5" />
              </button>
              <button
                type="button"
                aria-label="Next preview page"
                disabled={previewPage >= pageCount}
                onClick={() => setPreviewPage((p) => p + 1)}
                className="rounded p-1 hover:bg-surface-2 disabled:opacity-30"
              >
                <ChevronRight className="size-3.5" />
              </button>
            </span>
          )}
        </div>
        <canvas
          ref={previewRef}
          aria-label="Handwriting page preview"
          className="w-full rounded-lg shadow-[0_20px_60px_-25px_rgb(0_0_0/0.6)]"
        />
      </div>
    </div>
  );
}

function toWinAnsiSafe(input: string): string {
  return input
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, ' ');
}

function wrapLines(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const out: string[] = [];
  for (const rawPara of text.replace(/\r/g, '').split('\n')) {
    const para = rawPara.trimEnd();
    if (!para) {
      out.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
      } else {
        if (line) out.push(line);
        line = word;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

export function HandwritingToPdf() {
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ item: number; total: number; pct: number; label: string }>();
  const [recognized, setRecognized] = useState('');
  const [fontSize, setFontSize] = useState(11);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();

  const runOcr = async (picked: File[]) => {
    setFiles(picked);
    setBusy(true);
    setError(undefined);
    setDone(undefined);
    setRecognized('');

    let currentItem = 1;
    let totalItems = picked.length;

    const worker = await ocrWorker((m) => {
      if (m.status === 'recognizing text') {
        setProgress({ item: currentItem, total: totalItems, pct: m.progress, label: 'Recognizing handwriting' });
      } else if (/loading|initializ/i.test(m.status)) {
        setProgress({ item: currentItem, total: totalItems, pct: m.progress, label: 'Loading OCR engine' });
      }
    });

    try {
      const sections: string[] = [];

      if (picked.length === 1 && (picked[0].type === 'application/pdf' || picked[0].name.toLowerCase().endsWith('.pdf'))) {
        const bytes = await readBytes(picked[0]);
        const doc = await openPdf(bytes);
        try {
          totalItems = doc.numPages;
          for (let n = 1; n <= doc.numPages; n++) {
            currentItem = n;
            const canvas = await renderPage(doc, n, { scale: 2.5 });
            const { data } = await worker.recognize(canvas);
            canvas.width = 0;
            canvas.height = 0;
            if (data.text.trim()) sections.push(data.text.trim());
          }
        } finally {
          void doc.loadingTask.destroy();
        }
      } else {
        totalItems = picked.length;
        for (let i = 0; i < picked.length; i++) {
          currentItem = i + 1;
          const { data } = await worker.recognize(picked[i]);
          if (data.text.trim()) sections.push(data.text.trim());
        }
      }

      const combined = sections.join('\n\n');
      if (!combined.trim()) {
        setError('No readable handwriting was detected. Try a clearer, higher-contrast photo.');
      } else {
        setRecognized(combined);
      }
    } catch (e) {
      setError(`OCR failed: ${(e as Error).message}`);
    } finally {
      await worker.terminate();
      setBusy(false);
      setProgress(undefined);
    }
  };

  const exportTypedPdf = async () => {
    if (!recognized.trim()) return;
    setError(undefined);
    try {
      const doc = await PDFDocument.create();
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const pageW = 595.28;
      const pageH = 841.89;
      const margin = 54;
      const lineHeight = fontSize * 1.45;
      const safeText = toWinAnsiSafe(recognized);
      const lines = wrapLines(safeText, pageW - margin * 2, (s) => font.widthOfTextAtSize(s, fontSize));

      let page = doc.addPage([pageW, pageH]);
      let y = pageH - margin;

      for (const line of lines) {
        if (y < margin + lineHeight) {
          page = doc.addPage([pageW, pageH]);
          y = pageH - margin;
        }
        if (line) {
          page.drawText(line, {
            x: margin,
            y,
            size: fontSize,
            font,
            color: rgb(0.1, 0.1, 0.12),
          });
        }
        y -= lineHeight;
      }

      const out = await doc.save();
      const name = files[0] ? `${baseName(files[0].name)}-typed.pdf` : 'transcribed-notes.pdf';
      download(out, name);
      setDone(`${doc.getPageCount()} page(s) · ${formatBytes(out.length)} · ${name}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const reset = () => {
    setFiles([]);
    setRecognized('');
    setDone(undefined);
    setError(undefined);
  };

  if (files.length === 0) {
    return (
      <div>
        <Dropzone
          accept="image/*,.png,.jpg,.jpeg,.webp,application/pdf,.pdf"
          multiple
          label="Drop handwritten page images or a scanned PDF"
          hint="On-device Tesseract OCR · English · nothing leaves your device"
          onFiles={(picked) => void runOcr(picked)}
        />
        <ErrorNote error={error} />
      </div>
    );
  }

  const overall = progress ? (progress.item - 1 + progress.pct) / Math.max(1, progress.total) : 0;

  return (
    <div className="max-w-[760px] space-y-5">
      <FileChip
        file={files[0]}
        extra={files.length > 1 ? ` · +${files.length - 1} more file(s)` : undefined}
        onRemove={reset}
      />

      {busy && progress && (
        <div className="rounded-2xl border border-line bg-surface p-5" aria-live="polite">
          <div className="mb-2 flex justify-between text-[13px] text-muted">
            <span>
              {progress.label} · item {progress.item} of {progress.total}
            </span>
            <span className="tabular-nums">{Math.round(overall * 100)}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-300"
              style={{ width: `${Math.round(overall * 100)}%` }}
            />
          </div>
        </div>
      )}

      {!busy && recognized && (
        <div className="space-y-4 rounded-2xl border border-line bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-muted">
              Recognized text (edit before exporting if needed)
            </span>
            <label className="flex items-center gap-2 text-[13px] text-muted">
              Font size
              <select
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value))}
                className="rounded-lg border border-line-strong bg-bg px-2.5 py-1 text-[13px] text-fg outline-none"
              >
                <option value={10}>10 pt</option>
                <option value={11}>11 pt</option>
                <option value={12}>12 pt</option>
                <option value={14}>14 pt</option>
              </select>
            </label>
          </div>

          <textarea
            value={recognized}
            onChange={(e) => setRecognized(e.target.value)}
            rows={14}
            aria-label="Recognized handwritten text"
            className="w-full resize-y rounded-xl border border-line-strong bg-bg p-4 font-mono text-[13px] leading-relaxed outline-none focus:border-line-strong"
          />

          <Button onClick={exportTypedPdf} className="w-full">
            Export Clean Typed PDF
          </Button>
        </div>
      )}

      <ErrorNote error={error} />
      <Done show={!!done} title="Typed PDF exported" detail={done} onAgain={reset} />
    </div>
  );
}
