import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { ScanLamp } from '../components/ScanLamp';
import { Button, Done, Dropzone, ErrorNote, Field, FileChip, Group, Segmented, Thumb, inputCls } from '../components/ui';
import { PreviewPane, useSinglePdf } from '../components/pages';
import { baseName, download, formatBytes, openPdf, parseRanges, readBytes, renderPage } from '../lib/pdf';
import { encodeMultiPageTiff } from '../lib/tiff';
import { buildEpub, parseEpub, type EpubChapter } from '../lib/epub';
import { inline, parseMarkdown, render, type Block } from '../lib/compose';
import { unsupportedChars } from '../lib/ops';

type PdfTextItem = {
  str: string;
  transform: number[];
  width: number;
  height: number;
  dir: string;
  fontName: string;
  hasEOL: boolean;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function getPageTextItems(doc: PDFDocumentProxy, pageNo: number): Promise<{ width: number; height: number; items: PdfTextItem[] }> {
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items = content.items.filter(
    (item): item is PdfTextItem => 'str' in item && typeof item.str === 'string',
  );
  page.cleanup();
  return { width: vp.width, height: vp.height, items };
}

function groupLinesByY(items: PdfTextItem[]) {
  interface Line {
    y: number;
    fontSize: number;
    items: { x: number; str: string; fontSize: number }[];
  }
  const lines: Line[] = [];

  for (const item of items) {
    if (!item.str) continue;
    const fontSize = Math.max(6, Math.hypot(item.transform[0], item.transform[1]) || item.height || 11);
    const x = item.transform[4];
    const y = item.transform[5];
    const existing = lines.find((line) => Math.abs(line.y - y) <= Math.max(2.5, fontSize * 0.25));
    if (existing) {
      existing.items.push({ x, str: item.str, fontSize });
      existing.fontSize = Math.max(existing.fontSize, fontSize);
    } else {
      lines.push({ y, fontSize, items: [{ x, str: item.str, fontSize }] });
    }
  }

  lines.sort((a, b) => b.y - a.y);
  return lines.map((line) => {
    line.items.sort((a, b) => a.x - b.x);
    let text = '';
    let prevX: number | undefined;
    for (const part of line.items) {
      if (prevX !== undefined && part.x - prevX > part.fontSize * 0.25 && !text.endsWith(' ') && !part.str.startsWith(' ')) {
        text += ' ';
      }
      text += part.str;
      prevX = part.x + part.str.length * part.fontSize * 0.5;
    }
    return { y: line.y, fontSize: line.fontSize, text: text.replace(/\s+/g, ' ').trim() };
  }).filter((line) => line.text.length > 0);
}

// ---------- PDF -> Multi-page TIFF ----------

export function PdfToTiff() {
  const { pdf, error, open, reset, setError } = useSinglePdf();
  const [dpi, setDpi] = useState<number>(150);
  const [range, setRange] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState<string>();

  const run = async () => {
    if (!pdf) return;
    let pages: number[];
    try {
      pages = range.trim() ? parseRanges(range, pdf.count) : Array.from({ length: pdf.count }, (_, i) => i + 1);
    } catch (e) {
      setError((e as Error).message);
      return;
    }

    setBusy(true);
    setError(undefined);
    setProgress(0);

    try {
      const bitmaps: { width: number; height: number; rgba: Uint8ClampedArray; dpi: number }[] = [];
      for (const [index, pageNo] of pages.entries()) {
        const canvas = await renderPage(pdf.doc, pageNo, { scale: dpi / 72 });
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Could not acquire 2D canvas context.');
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        bitmaps.push({ width: canvas.width, height: canvas.height, rgba: imgData.data, dpi });
        canvas.width = 0;
        canvas.height = 0;
        setProgress((index + 1) / pages.length);
      }

      const tiffBytes = encodeMultiPageTiff(bitmaps, dpi);
      const outName = `${baseName(pdf.file.name)}.tiff`;
      download(tiffBytes, outName, 'image/tiff');
      setDone(`${pages.length} page(s) at ${dpi} DPI · ${formatBytes(tiffBytes.length)} · ${outName}`);
    } catch (e) {
      setError(`Couldn’t encode TIFF: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const again = () => {
    reset();
    setDone(undefined);
    setRange('');
  };

  if (!pdf) return <><Dropzone onFiles={([f]) => open(f)} /><ErrorNote error={error} /></>;

  return (
    <div>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={again} />

      <div className="mt-6 flex flex-wrap items-end gap-6 rounded-2xl border border-line bg-surface p-5">
        <Group label="Resolution">
          <Segmented
            id="tiff-dpi"
            value={dpi}
            onChange={setDpi}
            options={[
              { value: 150, label: '150 DPI' },
              { value: 200, label: '200 DPI' },
              { value: 300, label: '300 DPI' },
            ]}
          />
        </Group>

        <Field label="Pages">
          <input dir="auto"
            value={range}
            onChange={(e) => setRange(e.target.value)}
            placeholder={`All ${pdf.count}`}
            className={`${inputCls} w-40`}
          />
        </Field>

        <Button className="ml-auto" busy={busy} onClick={run}>Export TIFF</Button>
      </div>

      {busy && <ScanLamp className="mt-4" doc={pdf.doc} page={Math.min(pdf.count, Math.floor(progress * pdf.count) + 1)} look="scan" progress={progress} status={`Encoding page ${Math.min(pdf.count, Math.floor(progress * pdf.count) + 1)} of ${pdf.count}`} />}

      <ErrorNote error={error} />
      <Done show={!!done} title="TIFF exported — downloading" detail={done} onAgain={again} />

      <div className="mt-6 grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-4">
        {Array.from({ length: Math.min(pdf.count, 24) }, (_, i) => <Thumb key={i} doc={pdf.doc} page={i + 1} />)}
      </div>
      {pdf.count > 24 && <p className="mt-3 text-[13px] text-faint">Showing the first 24 of {pdf.count} pages.</p>}
    </div>
  );
}

// ---------- PDF -> HTML ----------

async function buildHtmlFromPdf(
  doc: PDFDocumentProxy,
  title: string,
  mode: 'semantic' | 'positioned',
): Promise<string> {
  if (mode === 'positioned') {
    const pageHtml: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const { width, height, items } = await getPageTextItems(doc, n);
      const spans = items
        .filter((it) => it.str.trim().length > 0)
        .map((it) => {
          const size = Math.max(6, Math.hypot(it.transform[0], it.transform[1]) || it.height || 11);
          const left = it.transform[4].toFixed(2);
          const top = (height - it.transform[5] - size).toFixed(2);
          return `<span style="left:${left}pt;top:${top}pt;font-size:${size.toFixed(2)}pt">${escapeHtml(it.str)}</span>`;
        })
        .join('\n      ');
      pageHtml.push(
        `<section class="pdf-page" data-page="${n}" style="width:${width.toFixed(2)}pt;height:${height.toFixed(2)}pt">\n      ${spans}\n    </section>`,
      );
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; padding: 24px; background: #f3f4f6; font-family: system-ui, -apple-system, sans-serif; }
    .pdf-page { position: relative; margin: 0 auto 24px; background: #fff; box-shadow: 0 4px 20px rgba(0,0,0,0.08); overflow: hidden; }
    .pdf-page span { position: absolute; white-space: pre; line-height: 1; color: #111827; }
  </style>
</head>
<body>
  ${pageHtml.join('\n  ')}
</body>
</html>`;
  }

  // Semantic mode
  const pageSections: string[] = [];
  const allFontSizes: number[] = [];
  const pageLines: { page: number; lines: ReturnType<typeof groupLinesByY> }[] = [];

  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await getPageTextItems(doc, n);
    const lines = groupLinesByY(items);
    lines.forEach((l) => allFontSizes.push(l.fontSize));
    pageLines.push({ page: n, lines });
  }

  const sortedSizes = [...allFontSizes].sort((a, b) => a - b);
  const medianSize = sortedSizes.length ? sortedSizes[Math.floor(sortedSizes.length / 2)] : 11;

  for (const { page, lines } of pageLines) {
    const htmlParts: string[] = [];
    let listItems: string[] = [];

    const flushList = () => {
      if (listItems.length > 0) {
        htmlParts.push(`<ul>\n      ${listItems.map((li) => `<li>${escapeHtml(li)}</li>`).join('\n      ')}\n    </ul>`);
        listItems = [];
      }
    };

    for (const line of lines) {
      if (line.fontSize >= medianSize * 1.45) {
        flushList();
        htmlParts.push(`<h1>${escapeHtml(line.text)}</h1>`);
      } else if (line.fontSize >= medianSize * 1.2) {
        flushList();
        htmlParts.push(`<h2>${escapeHtml(line.text)}</h2>`);
      } else if (/^([•\-*]|\d+[.)])\s+/.test(line.text)) {
        listItems.push(line.text.replace(/^([•\-*]|\d+[.)])\s+/, ''));
      } else {
        flushList();
        htmlParts.push(`<p>${escapeHtml(line.text)}</p>`);
      }
    }
    flushList();

    if (htmlParts.length > 0) {
      pageSections.push(`<article data-page="${page}">\n    ${htmlParts.join('\n    ')}\n  </article>`);
    }
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { max-width: 740px; margin: 40px auto; padding: 0 20px; font-family: system-ui, -apple-system, sans-serif; line-height: 1.65; color: #111827; }
    article { margin-bottom: 2.5rem; padding-bottom: 1.5rem; border-bottom: 1px solid #e5e7eb; }
    h1 { font-size: 1.75rem; margin: 1rem 0 0.5rem; }
    h2 { font-size: 1.25rem; margin: 0.9rem 0 0.4rem; }
    p { margin: 0.5rem 0; }
    ul { margin: 0.5rem 0 0.75rem 1.25rem; }
  </style>
</head>
<body>
  ${pageSections.join('\n  ')}
</body>
</html>`;
}

export function PdfToHtml() {
  const { pdf, error, open, reset, setError } = useSinglePdf();
  const [mode, setMode] = useState<'semantic' | 'positioned'>('semantic');
  const [html, setHtml] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setHtml(undefined);
    if (!pdf) return;
    let alive = true;
    setBusy(true);
    void (async () => {
      try {
        const result = await buildHtmlFromPdf(pdf.doc, baseName(pdf.file.name), mode);
        if (alive) {
          setHtml(result);
          setError(undefined);
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      } finally {
        if (alive) setBusy(false);
      }
    })();
    return () => { alive = false; };
  }, [pdf, mode, setError]);

  if (!pdf) return <><Dropzone onFiles={([f]) => open(f)} /><ErrorNote error={error} /></>;

  const downloadHtml = () => {
    if (!html) return;
    download(new Blob([html], { type: 'text/html;charset=utf-8' }), `${baseName(pdf.file.name)}.html`, 'text/html');
  };

  return (
    <div>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={reset} />

      <div className="mt-6 flex flex-wrap items-end gap-4 rounded-2xl border border-line bg-surface p-5">
        <Group label="HTML Layout">
          <Segmented
            id="html-mode"
            value={mode}
            onChange={setMode}
            options={[
              { value: 'semantic', label: 'Semantic' },
              { value: 'positioned', label: 'Positioned' },
            ]}
          />
        </Group>

        <div className="ml-auto flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={!html || busy}
            onClick={async () => {
              if (!html) return;
              await navigator.clipboard.writeText(html);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            <Copy className="size-4" />
            {copied ? 'Copied' : 'Copy HTML'}
          </Button>
          <Button busy={busy} disabled={!html} onClick={downloadHtml}>Download .html</Button>
        </div>
      </div>

      <ErrorNote error={error} />

      {html && (
        <pre className="mt-4 max-h-[55vh] overflow-auto rounded-2xl border border-line bg-bg p-5 font-mono text-[12px] leading-relaxed whitespace-pre-wrap text-muted">
          {html}
        </pre>
      )}
    </div>
  );
}

// ---------- PDF -> EPUB ----------

export function PdfToEpub() {
  const { pdf, error, open, reset, setError } = useSinglePdf();
  const [title, setTitle] = useState('');
  const [grouping, setGrouping] = useState<'page' | 'auto'>('auto');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string>();

  useEffect(() => {
    if (pdf) setTitle(baseName(pdf.file.name));
  }, [pdf]);

  const exportEpub = async () => {
    if (!pdf) return;
    setBusy(true);
    setError(undefined);
    try {
      const chapters: EpubChapter[] = [];

      if (grouping === 'page') {
        for (let n = 1; n <= pdf.count; n++) {
          const { items } = await getPageTextItems(pdf.doc, n);
          const lines = groupLinesByY(items).map((l) => l.text);
          const text = lines.join('\n\n');
          if (text.trim()) {
            chapters.push({ title: `Page ${n}`, text });
          }
        }
      } else {
        const allLines: { text: string; fontSize: number; page: number }[] = [];
        for (let n = 1; n <= pdf.count; n++) {
          const { items } = await getPageTextItems(pdf.doc, n);
          groupLinesByY(items).forEach((l) => allLines.push({ text: l.text, fontSize: l.fontSize, page: n }));
        }
        const sizes = allLines.map((l) => l.fontSize).sort((a, b) => a - b);
        const median = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 11;

        let currentTitle = 'Introduction';
        let currentLines: string[] = [];

        for (const line of allLines) {
          const looksLikeHeading =
            line.fontSize >= median * 1.35 || /^(chapter|part|section)\s+\d+/i.test(line.text);
          if (looksLikeHeading && line.text.length <= 120) {
            if (currentLines.length > 0) {
              chapters.push({ title: currentTitle, text: currentLines.join('\n\n') });
              currentLines = [];
            }
            currentTitle = line.text;
          } else {
            currentLines.push(line.text);
          }
        }
        if (currentLines.length > 0) {
          chapters.push({ title: currentTitle, text: currentLines.join('\n\n') });
        }
      }

      if (chapters.length === 0) {
        throw new Error('No selectable text found in this PDF. Run OCR first.');
      }

      const bookTitle = title.trim() || baseName(pdf.file.name);
      const epubBytes = await buildEpub(bookTitle, chapters);
      const outName = `${baseName(pdf.file.name)}.epub`;
      download(epubBytes, outName, 'application/epub+zip');
      setDone(`${chapters.length} chapter(s) · ${formatBytes(epubBytes.length)} · ${outName}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const again = () => {
    reset();
    setDone(undefined);
    setTitle('');
  };

  if (!pdf) return <><Dropzone onFiles={([f]) => open(f)} /><ErrorNote error={error} /></>;

  return (
    <div>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages`} onRemove={again} />

      <div className="mt-6 flex flex-wrap items-end gap-4 rounded-2xl border border-line bg-surface p-5">
        <Field label="Book Title">
          <input dir="auto"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Book title"
            className={`${inputCls} w-64`}
          />
        </Field>

        <Group label="Chapters">
          <Segmented
            id="epub-group"
            value={grouping}
            onChange={setGrouping}
            options={[
              { value: 'auto', label: 'Auto chapters' },
              { value: 'page', label: 'Per page' },
            ]}
          />
        </Group>

        <Button className="ml-auto" busy={busy} onClick={exportEpub}>Export EPUB</Button>
      </div>

      <ErrorNote error={error} />
      <Done show={!!done} title="EPUB created — downloading" detail={done} onAgain={again} />
    </div>
  );
}

// ---------- eBook (EPUB / TXT / HTML) -> PDF ----------

function htmlToMarkdownText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out: string[] = [];
  const walk = (el: Element) => {
    for (const c of Array.from(el.children)) {
      const tag = c.tagName.toUpperCase();
      if (/^(SCRIPT|STYLE|NOSCRIPT|HEAD)$/.test(tag)) continue;
      if (/^H[1-6]$/.test(tag)) {
        const prefix = tag === 'H1' ? '# ' : tag === 'H2' ? '## ' : '### ';
        const txt = (c.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (txt) out.push(`${prefix}${txt}`);
      } else if (tag === 'LI') {
        const txt = (c.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (txt) out.push(`- ${txt}`);
      } else if (/^(P|BLOCKQUOTE|PRE)$/.test(tag)) {
        const txt = (c.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (txt) out.push(tag === 'BLOCKQUOTE' ? `> ${txt}` : txt);
      } else if (c.children.length > 0) {
        walk(c);
      } else {
        const txt = (c.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (txt) out.push(txt);
      }
    }
  };
  walk(doc.body);
  return out.join('\n\n');
}

export function EbookToPdf() {
  const [file, setFile] = useState<File>();
  const [title, setTitle] = useState('eBook');
  const [text, setText] = useState('');
  const [orient, setOrient] = useState<'portrait' | 'landscape'>('portrait');
  const [preview, setPreview] = useState<string>();
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<string>();
  const [busy, setBusy] = useState(false);

  const bad = unsupportedChars(text.replace(/[\n\r\t]/g, ''));

  const handleFile = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setFile(f);
    setError(undefined);
    setDone(undefined);

    try {
      const lower = f.name.toLowerCase();
      if (lower.endsWith('.epub')) {
        const bytes = await readBytes(f);
        const parsed = await parseEpub(bytes);
        setTitle(parsed.title || baseName(f.name));
        setText(parsed.text);
      } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
        const raw = await f.text();
        setTitle(baseName(f.name));
        setText(htmlToMarkdownText(raw));
      } else {
        setTitle(baseName(f.name));
        setText(await f.text());
      }
    } catch (e) {
      setError(`Couldn’t read eBook: ${(e as Error).message}`);
    }
  };

  const buildPdf = async () => {
    const blocks: Block[] = [
      { kind: 'h1', runs: inline(title.trim() || 'eBook') },
      { kind: 'hr' },
      ...parseMarkdown(text),
    ];
    return render(blocks, { title: title.trim() || 'eBook', landscape: orient === 'landscape' });
  };

  useEffect(() => {
    if (!text.trim()) {
      setPreview(undefined);
      return;
    }
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const out = await buildPdf();
        const doc = await openPdf(out);
        const canvas = await renderPage(doc, 1, { width: 520 });
        void doc.loadingTask.destroy();
        if (alive) {
          setPreview(canvas.toDataURL('image/jpeg', 0.85));
          setError(undefined);
        }
      } catch (e) {
        if (alive) setError((e as Error).message);
      }
    }, 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [text, title, orient]); // eslint-disable-line react-hooks/exhaustive-deps

  const exportPdf = async () => {
    setBusy(true);
    try {
      const out = await buildPdf();
      const outName = `${baseName(file?.name ?? title)}.pdf`;
      download(out, outName);
      const doc = await openPdf(out);
      const pages = doc.numPages;
      void doc.loadingTask.destroy();
      setDone(`${pages} page(s) · ${formatBytes(out.length)} · ${outName}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const resetAll = () => {
    setFile(undefined);
    setText('');
    setTitle('eBook');
    setPreview(undefined);
    setDone(undefined);
    setError(undefined);
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
      <div className="space-y-4">
        {file ? (
          <FileChip file={file} onRemove={resetAll} />
        ) : (
          <Dropzone
            accept=".epub,.txt,.html,.htm,application/epub+zip,text/plain,text/html"
            label="Drop an .epub, .txt, or .html eBook"
            onFiles={handleFile}
          />
        )}

        <div className="flex flex-wrap items-end gap-4">
          <Field label="Title">
            <input dir="auto"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className={`${inputCls} w-64`}
              placeholder="Book title"
            />
          </Field>

          <Group label="Orientation">
            <Segmented
              id="ebook-orient"
              value={orient}
              onChange={setOrient}
              options={[
                { value: 'portrait', label: 'Portrait' },
                { value: 'landscape', label: 'Landscape' },
              ]}
            />
          </Group>

          <Button className="ml-auto" busy={busy} disabled={!text.trim()} onClick={exportPdf}>
            Convert to PDF
          </Button>
        </div>

        <textarea dir="auto"
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          aria-label="eBook content"
          placeholder="Drop an EPUB, TXT, or HTML file above, or paste text here…"
          className="h-72 w-full resize-y rounded-2xl border border-line-strong bg-bg p-4 font-mono text-[13px] leading-relaxed outline-none focus:border-line-strong"
        />

        {bad.length > 0 && (
          <p className="text-[13px] text-warning">
            The built-in PDF fonts can’t draw {bad.slice(0, 4).join(' ')} — those characters will show as “?”.
          </p>
        )}
        <ErrorNote error={error} />
        <Done show={!!done} title="PDF created — downloading" detail={done} onAgain={resetAll} />
      </div>

      <PreviewPane url={preview} />
    </div>
  );
}
