// Browser-side page rasterising and word positions (pdf.js + canvas + Tesseract).
import { PDFDocument, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from '@cantoo/pdf-lib';
import { createWorker } from 'tesseract.js';
import { OPS, type PDFDocumentProxy } from 'pdfjs-dist';
import { imageCoverage, placedScan } from './redactionCheck';
import { openPdf, readBytes, renderPage, toCanvas } from './pdf';
import { packBits, type Img } from './filters';
import type { Word } from './pii';

/** Self-hosted Tesseract (the CSP allows no third-party scripts or data). */
export function ocrWorker(logger?: (m: { status: string; progress: number }) => void, langs: string[] = ['eng']) {
  return createWorker(langs, 1, {
    cacheMethod: 'none', // the files are static assets the browser caches itself; don't also keep an unzipped copy in IndexedDB
    workerPath: `${location.origin}/vendor/tesseract/worker.min.js`,
    corePath: `${location.origin}/vendor/tesseract/core`,
    langPath: `${location.origin}/vendor/tesseract/lang`,
    logger: logger ?? (() => undefined), // tesseract calls it unconditionally
  });
}

/** Rect in fractions of the rendered page (top-left origin), so it is independent of DPI. */
export interface FRect { x: number; y: number; w: number; h: number }

/**
 * Re-render every page as a JPEG and rebuild the PDF from those images. Boxes are painted solid black, so
 * nothing under them survives (no text layer, no vector content). `filter` is a canvas CSS filter.
 */
export async function rasterize(doc: PDFDocumentProxy, o: { dpi?: number; quality?: number; filter?: string; boxes?: Record<number, FRect[]>; onPage?: (n: number) => void } = {}) {
  const out = await PDFDocument.create();
  const dpi = o.dpi ?? 150;
  for (let n = 1; n <= doc.numPages; n++) {
    const vp = (await doc.getPage(n)).getViewport({ scale: 1 });
    let canvas = await renderPage(doc, n, { scale: dpi / 72 });
    if (o.filter) {
      const f = document.createElement('canvas'); f.width = canvas.width; f.height = canvas.height;
      const ctx = f.getContext('2d')!; ctx.filter = o.filter; ctx.drawImage(canvas, 0, 0);
      canvas.width = 0; canvas = f;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#000';
    for (const r of o.boxes?.[n] ?? []) ctx.fillRect(r.x * canvas.width, r.y * canvas.height, r.w * canvas.width, r.h * canvas.height);
    const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), 'image/jpeg', o.quality ?? 0.85));
    canvas.width = canvas.height = 0;
    const img = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    out.addPage([vp.width, vp.height]).drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
    o.onPage?.(n);
  }
  return out.save();
}

/** Words with boxes in page fractions, from the PDF's own text (items split on spaces, widths by character share). */
export async function textWords(doc: PDFDocumentProxy, n: number): Promise<Word[]> {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const items = (await page.getTextContent()).items as { str: string; transform: number[]; width: number; height: number }[];
  const out: Word[] = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const [x0, yBase] = vp.convertToViewportPoint(it.transform[4], it.transform[5]);
    const h = Math.max(it.height, Math.hypot(it.transform[2], it.transform[3])) * vp.scale;
    const per = it.width / Math.max(1, it.str.length);
    let i = 0;
    for (const part of it.str.split(/(\s+)/)) {
      if (part.trim()) out.push({ text: part, x: (x0 + i * per) / vp.width, y: (yBase - h * 0.85) / vp.height, w: (part.length * per) / vp.width, h: (h * 1.1) / vp.height });
      i += part.length;
    }
  }
  return out;
}

/** Images covering more than this share of a page may hold text the text layer does not have. */
const OCR_IMAGE_SHARE = 0.25;

/** True when a page needs OCR before PII checks: almost no text, or a large image (a scanned body under a typed header). */
export async function pageNeedsOcr(doc: PDFDocumentProxy, n: number, textWordCount: number): Promise<boolean> {
  if (textWordCount < 3) return true;
  const page = await doc.getPage(n);
  return imageCoverage(await page.getOperatorList(), OPS as unknown as Record<string, number>, page.getViewport({ scale: 1 })) > OCR_IMAGE_SHARE;
}

/** Words from OCR of the rendered page (for scans), same fraction units. */
export async function ocrWords(doc: PDFDocumentProxy, n: number, worker: Awaited<ReturnType<typeof ocrWorker>>): Promise<Word[]> {
  const c = await renderPage(doc, n, { scale: 2.5 });
  const { data } = await worker.recognize(c, {}, { blocks: true });
  const W = c.width, H = c.height; c.width = c.height = 0;
  type TW = { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } };
  return ((data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words))) as TW[])
    .filter((w) => w.confidence > 30 && w.text.trim())
    .map((w) => ({ text: w.text, x: w.bbox.x0 / W, y: w.bbox.y0 / H, w: (w.bbox.x1 - w.bbox.x0) / W, h: (w.bbox.y1 - w.bbox.y0) / H }));
}

/** A page to rasterise: its size in PDF points and a renderer at any DPI. */
/** `cropped`: set by `render` when it cut the page down to the scan placed on it. */
export interface SrcPage { w: number; h: number; render: (dpi: number) => Promise<HTMLCanvasElement>; cropped?: boolean }

/** True when what lies outside `box` (fractions of `c`) is close to blank: under 0.5% of sampled pixels darker than luma 200. */
function blankOutside(c: HTMLCanvasElement, box: FRect) {
  const { width: w, height: h } = c, d = c.getContext('2d')!.getImageData(0, 0, w, h).data, x0 = box.x * w, x1 = (box.x + box.w) * w, y0 = box.y * h, y1 = (box.y + box.h) * h;
  let dark = 0, n = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    if (x >= x0 && x < x1 && y >= y0 && y < y1) continue;
    n++;
    const i = (y * w + x) * 4;
    if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] < 200) dark++;
  }
  return dark <= 0.005 * n;
}

/** The pages of PDFs, Word files (.docx) and images (one page each), in the order given. */
export async function loadPages(files: File[]): Promise<SrcPage[]> {
  const pages: SrcPage[] = [];
  for (const f of files) {
    if (f.type.startsWith('image/')) {
      const bmp = await createImageBitmap(f);
      const w = 595.28, h = (w * bmp.height) / bmp.width; // shortcut: an image becomes an A4-wide page whatever its own DPI
      pages.push({ w, h, render: async (dpi) => {
        const c = document.createElement('canvas'), x = c.getContext('2d')!;
        c.width = Math.round((w / 72) * dpi); c.height = Math.round((h / 72) * dpi);
        x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
        return c;
      } });
      continue;
    }
    // Word goes through the existing DOCX typesetter; loaded on demand so other tools don't pay for mammoth
    const bytes = /\.docx$/i.test(f.name) ? await (await import('./officeToPdf')).wordToPdf(await readBytes(f)) : await readBytes(f);
    const doc = await openPdf(bytes);
    for (let n = 1; n <= doc.numPages; n++) {
      const vp = (await doc.getPage(n)).getViewport({ scale: 1 });
      // a scan placed on a page of its own colour: keep only the scan (the width in points stays, the height follows the pixels)
      const page = await doc.getPage(n), box = placedScan(await page.getOperatorList(), OPS as unknown as Record<string, number>, page.getViewport({ scale: 1, rotation: page.rotate }));
      const sp: SrcPage = { w: vp.width, h: vp.height, render: async (dpi) => {
        const full = await renderPage(doc, n, { scale: dpi / 72 });
        if (!box || !blankOutside(full, box)) return full; // anything printed beside the scan keeps the whole page
        sp.cropped = true;
        const c = document.createElement('canvas'), x0 = Math.round(box.x * full.width), y0 = Math.round(box.y * full.height);
        c.width = Math.round(box.w * full.width); c.height = Math.round(box.h * full.height);
        c.getContext('2d')!.drawImage(full, x0, y0, c.width, c.height, 0, 0, c.width, c.height);
        full.width = full.height = 0;
        return c;
      } };
      pages.push(sp);
    }
  }
  return pages;
}

/** Add `img` as a full page of w x h points: a JPEG at `quality`, or a compact 1-bit image when `binary` (pure black and white). */
export async function addImagePage(out: PDFDocument, img: Img, w: number, h: number, quality: number, binary = false) {
  const page = out.addPage([w, h]);
  if (binary) {
    const stream = out.context.flateStream(packBits(img), { Type: 'XObject', Subtype: 'Image', Width: img.width, Height: img.height, ColorSpace: 'DeviceGray', BitsPerComponent: 1 });
    const name = page.node.newXObject('Im', out.context.register(stream));
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(w, 0, 0, h, 0, 0), drawObject(name), popGraphicsState());
    return;
  }
  const c = toCanvas(img);
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', quality));
  c.width = c.height = 0;
  page.drawImage(await out.embedJpg(new Uint8Array(await blob.arrayBuffer())), { x: 0, y: 0, width: w, height: h });
}

/** Script of a scanned page ("Latin", "Tamil", "Han"...) from Tesseract's orientation and script detection, or undefined when unsure. */
/** A Tesseract worker for orientation and script detection only (self-hosted `osd` data). */
export const osdWorker = () => createWorker('osd', 0, {
  cacheMethod: 'none',
  workerPath: `${location.origin}/vendor/tesseract/worker.min.js`,
  corePath: `${location.origin}/vendor/tesseract/core`,
  langPath: `${location.origin}/vendor/tesseract/lang`,
  logger: () => undefined,
});

export async function detectPageScript(doc: PDFDocumentProxy, n: number): Promise<string | undefined> {
  const worker = await osdWorker();
  try {
    const c = await renderPage(doc, n, { scale: 1.5 });
    const { data } = await worker.detect(c);
    c.width = c.height = 0;
    return data?.script && (data.script_confidence ?? 0) > 1 ? data.script : undefined;
  } finally { await worker.terminate(); }
}
