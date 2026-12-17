// Rebuild scanned pages as a clean PDF: OCR every page, then draw fills, pictures, ruled lines and typed words on
// white (planning is in rebuild.ts). Browser only.
import { LineCapStyle, PDFDocument, TextRenderingMode, popGraphicsState, pushGraphicsState, rgb, setLineWidth, setStrokingColor, setTextRenderingMode, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';
import { siteFonts } from './compose.ts';
import { hasKana, loadBank, splitFaces } from './composeFonts.ts';
import { detectPage, detectSheet } from './edges.ts';
import { ORIGINAL, applyFilter, lumaPlane, type Img } from './filters.ts';
import { pixels, toCanvas } from './pdf';
import { ocrWorker, osdWorker, type SrcPage } from './raster';
import { applyEdits, pageInk, pageItems, toInk, binarize, extendEdges, findFills, findRules, inkMask, keepAsPixels, mergeReadings, planPage, prepForOcr, secondReading, separate, stretch, upscale, whitenPaper, type Box, type EditMap, type Fill, type Gray, type PageItem, type OcrLinePx, type PagePlan, type Patch, type PlacedWord, type Rgb, ROW_TO_SIZE, RTL } from './rebuild';
import { estimateSkew } from './skew';
import { faceBytes, matchFaces, type Family } from './rebuildFaces';
import { lineColumns, stopsUsed } from './scanLayout';
import { warp, type Pt } from './warp.ts';
import { woffToSfnt } from './woff.ts';

const DPI = 200;
const MAX_SIDE = 2600; // px; upscaling a large page only blurs it for the reader
export type CleanPlan = PagePlan & { w: number; h: number; fills: Fill[] };
type Bbox = { x0: number; y0: number; x1: number; y1: number };
interface TLine { para?: number; baseline: Bbox; bbox: Bbox; rowAttributes?: { row_height?: number; rowHeight?: number }; words: { text: string; confidence: number; bbox: Bbox }[] }

/** A photo of a page: find its edges and flatten it. A page that is only inside a PDF is flattened only when the sheet clearly sits inside a background. The page keeps its width in points and takes the new shape. */
function flatten(src: Img, photo: boolean): Img {
  const c = photo ? (({ corners, found }) => (found ? corners : undefined))(detectPage(src)) : detectSheet(src);
  if (!c) return src;
  const side = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const W = Math.round(Math.max(side(c[0], c[1]), side(c[3], c[2]))), H = Math.round(Math.max(side(c[0], c[3]), side(c[1], c[2])));
  return { data: warp(src, c, W, H), width: W, height: H };
}

/** Turn the page level by the tilt of its text lines; the corners the turn uncovers take the paper colour (the 85th percentile pixel by brightness). */
function deskew(img: Img): Img {
  const { width: w, height: h, data } = img, deg = estimateSkew(inkMask(lumaPlane(img), w, h), w, h);
  if (Math.abs(deg) < 0.3) return img;
  const px = Array.from({ length: Math.ceil((w * h) / 7) }, (_, k) => k * 7 * 4).sort((a, b) => data[a] + data[a + 1] + data[a + 2] - data[b] - data[b + 1] - data[b + 2]), t = px[Math.floor(0.85 * (px.length - 1))];
  const src = toCanvas(img), out = document.createElement('canvas'), ctx = out.getContext('2d')!;
  out.width = w; out.height = h;
  ctx.fillStyle = `rgb(${data[t]},${data[t + 1]},${data[t + 2]})`; ctx.fillRect(0, 0, w, h);
  ctx.translate(w / 2, h / 2); ctx.rotate((-deg * Math.PI) / 180); ctx.drawImage(src, -w / 2, -h / 2);
  src.width = src.height = 0;
  const turned = pixels(out);
  out.width = out.height = 0;
  return { data: turned.data, width: w, height: h };
}

/** Turn a page lying on its side or upside down upright, by Tesseract's orientation detection on a small copy. Returns the clockwise turn applied (0, 90, 180 or 270). */
async function upright(img: Img, osd: Awaited<ReturnType<typeof osdWorker>>): Promise<{ img: Img; deg: number }> {
  // the detector needs black, separate letters of a fair size: a photo's small grey letters, or a threshold that keeps
  // their soft halo, read as "too few characters" or a weak wrong guess. Two dark cut-offs; the surer answer wins.
  const k = Math.min(2, 2600 / Math.max(img.width, img.height)), full = toCanvas(img), big = document.createElement('canvas');
  big.width = Math.round(img.width * k); big.height = Math.round(img.height * k);
  big.getContext('2d')!.drawImage(full, 0, 0, big.width, big.height);
  const luma = lumaPlane(pixels(big)), sorted = Float32Array.from(luma).sort(), lo = sorted[Math.floor(0.02 * sorted.length)], hi = sorted[Math.floor(0.9 * sorted.length)];
  let deg = 0, best = 2; // too little text to judge, or a weak guess: leave the page as it is
  for (const f of [0.25, 0.4]) {
    const t = lo + f * (hi - lo), bw = grayCanvas({ data: Uint8ClampedArray.from(luma, (v) => (v < t ? 0 : 255)), width: big.width, height: big.height });
    const { degrees, confidence } = await osd.detect(bw).then(({ data }) => ({ degrees: data.orientation_degrees ?? 0, confidence: data.orientation_confidence ?? 0 }), () => ({ degrees: 0, confidence: 0 }));
    bw.width = bw.height = 0;
    if (confidence > best) { best = confidence; deg = degrees; }
  }
  big.width = big.height = 0;
  if (![90, 180, 270].includes(deg)) { full.width = full.height = 0; return { img, deg: 0 }; }
  const quarter = deg !== 180, out = document.createElement('canvas'), ctx = out.getContext('2d')!;
  out.width = quarter ? img.height : img.width; out.height = quarter ? img.width : img.height;
  ctx.translate(out.width / 2, out.height / 2); ctx.rotate((deg * Math.PI) / 180); ctx.drawImage(full, -img.width / 2, -img.height / 2);
  full.width = full.height = 0;
  const turned = pixels(out);
  out.width = out.height = 0;
  return { img: { data: turned.data, width: turned.width, height: turned.height }, deg };
}

const toBlob = (c: HTMLCanvasElement, type: string, quality?: number) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Out of memory'))), type, quality));
/** Decode Tesseract's data: URL without fetch (the CSP blocks data: connections). */
const decode = (url: string) => createImageBitmap(new Blob([Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (ch) => ch.charCodeAt(0))], { type: 'image/png' }));

function draw(bmp: ImageBitmap) {
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return c;
}

const grayCanvas = ({ data, width, height }: Gray) => {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = data[i]; rgba[i * 4 + 3] = 255; }
  return toCanvas({ data: rgba, width, height });
};
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 20;
type Worker = Awaited<ReturnType<typeof ocrWorker>>;

/** Read `bare` (marks only, rules erased), enlarged and black-and-white; then retry each unsure word on its own. */
async function readLines(worker: Worker, bare: HTMLCanvasElement, status: (s: string) => void, label: string): Promise<OcrLinePx[]> {
  const recognise = async (c: HTMLCanvasElement) => {
    const { data } = await worker.recognize(c, {}, { blocks: true });
    let para = 0; // one id per Tesseract paragraph, so the layout never joins lines across two
    return (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((pa) => { para++; return pa.lines.map((l) => Object.assign(l as unknown as TLine, { para })); })) as TLine[];
  };
  const luma = lumaPlane(pixels(bare)), w = bare.width, h = bare.height;
  // a first, plain pass only to learn how tall the rows are
  const rowOf = (l: TLine) => l.rowAttributes?.row_height ?? l.rowAttributes?.rowHeight ?? l.bbox.y1 - l.bbox.y0;
  const rowPx = median((await recognise(bare)).map(rowOf));
  const big = prepForOcr(luma, w, h, rowPx), k = big.scale, input = grayCanvas(big);
  const lines: OcrLinePx[] = (await recognise(input)).map((l) => ({
    baseline: { x0: l.baseline.x0 / k, y0: l.baseline.y0 / k, x1: l.baseline.x1 / k, y1: l.baseline.y1 / k },
    rowHeight: rowOf(l) / k,
    para: l.para,
    words: l.words.map((o) => ({ text: o.text, conf: o.confidence, box: { x: o.bbox.x0 / k, y: o.bbox.y0 / k, w: (o.bbox.x1 - o.bbox.x0) / k, h: (o.bbox.y1 - o.bbox.y0) / k } })),
  }));
  input.width = input.height = 0;

  const unsure = lines.flatMap((l) => {
    const mh = median(l.words.map((o) => o.box.h));
    return l.words.map((o, i) => ({ l, o, i })).filter(({ o }) => o.text.trim() && keepAsPixels(o, true, mh));
  });
  if (!unsure.length) return lines;
  await worker.setParameters({ tessedit_pageseg_mode: '8' as never }); // one word
  try {
    for (let n = 0; n < unsure.length; n++) {
      status(`${label} · checking word ${n + 1} of ${unsure.length}`);
      const { l, o, i } = unsure[n], pad = 0.3 * l.rowHeight;
      const x = Math.max(0, Math.floor(o.box.x - pad)), y = Math.max(0, Math.floor(o.box.y - pad));
      const box = { x, y, w: Math.min(w, Math.ceil(o.box.x + o.box.w + pad)) - x, h: Math.min(h, Math.ceil(o.box.y + o.box.h + pad)) - y };
      if (box.w < 2 || box.h < 2 || box.h > 6 * l.rowHeight || box.w > w / 2) continue;
      const crop = upscale(luma, w, box, 3), readings: { text: string; conf: number }[] = [];
      for (const variant of [binarize(crop, rowPx * 3), stretch(crop)]) {
        const c = grayCanvas(variant), { data } = await worker.recognize(c);
        readings.push({ text: data.text, conf: data.confidence });
        c.width = c.height = 0;
      }
      l.words[i] = mergeReadings(o, readings);
    }
  } finally { await worker.setParameters({ tessedit_pageseg_mode: '3' as never }); }
  return lines;
}

type ReadPage = { png: Blob; flat: Blob; w: number; h: number; lines: OcrLinePx[]; fills: Fill[]; family: Family; fixed: string[] };
/** One item for a person to approve, with a picture of the original. */
export interface ReviewWord extends PageItem { crop: string }
export interface Scan { pages: (ReadPage & { plan: CleanPlan })[]; review: ReviewWord[] }
export type Edits = EditMap;

/** A new document with the faces these words need embedded, and what is needed to measure and type them. */
async function typesetter(read: ReadPage[], extra: string) {
  const fonts = await siteFonts();
  const doc = await PDFDocument.create();
  const words = read.flatMap((p) => p.lines.flatMap((l) => l.words.map((w) => ({ ...w, family: p.family }))));
  const all = `${words.map((w) => w.text).join(' ')} ${extra}`;
  const bank = await loadBank(doc, all, fonts.manifest, fonts.load); // also registers fontkit
  const ja = hasKana(all);
  // Arimo / Tinos are embedded whole, so any Latin letter typed later in Edit PDF is already there
  const fontkit = (await import('@cantoo/fontkit')).default as unknown as { create(b: Uint8Array): { hasGlyphForCodePoint(c: number): boolean } };
  const faces = new Map<string, { font: PDFFont; has: (c: number) => boolean }[]>();
  for (const w of words) {
    const key = `${w.family}-${w.bold ? 700 : 400}`;
    if (faces.has(key)) continue;
    const list: { font: PDFFont; has: (c: number) => boolean }[] = [];
    for (const subset of ['latin', 'latin-ext'] as const) {
      const bytes = await woffToSfnt(await faceBytes(w.family, subset, !!w.bold)), probe = fontkit.create(bytes);
      const has = (c: number) => probe.hasGlyphForCodePoint(c);
      const own = [...words.filter((o) => o.family === w.family && !!o.bold === !!w.bold).map((o) => o.text), extra].flatMap((t) => [...t].map((ch) => ch.codePointAt(0)!));
      if (subset === 'latin' || own.some((c) => has(c) && !list[0].has(c))) list.push({ font: await doc.embedFont(bytes), has });
    }
    faces.set(key, list);
  }

  type Piece = { text: string; font: PDFFont; fallback: boolean };
  /** Pieces of `text`, each in one font: the page's face where it has the letter, else the Noto bank. */
  const split = (text: string, family: Family, bold: boolean) => {
    const list = faces.get(`${family}-${bold ? 700 : 400}`) ?? faces.get(`${family}-400`) ?? [], out: Piece[] = [];
    for (const ch of text) {
      const face = list.find((f) => f.has(ch.codePointAt(0)!));
      const font = face?.font ?? bank.split(ch)[0].font, last = out[out.length - 1];
      if (last && last.font === font) last.text += ch; else out.push({ text: ch, font, fallback: !face });
    }
    return out;
  };
  const width = (parts: Piece[], size: number) => parts.reduce((n, p) => n + p.font.widthOfTextAtSize(p.text, size), 0);
  const color = ([r, g, b]: Rgb) => rgb(r / 255, g / 255, b / 255);

  /** `parts` from x (points) with the baseline at y, at their natural width. */
  const type = (page: PDFPage, parts: Piece[], x: number, y: number, size: number, ink: Rgb, o: { bold?: boolean } = {}) => {
    for (const part of parts) {
      // only the Noto fallback has no bold face
      const fake = o.bold && part.fallback;
      if (fake) page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.FillAndOutline), setStrokingColor(color(ink)), setLineWidth(size * 0.028));
      page.drawText(part.text, { x, y, size, font: part.font, color: color(ink) });
      if (fake) page.pushOperators(popGraphicsState());
      x += part.font.widthOfTextAtSize(part.text, size);
    }
  };

  const hasGlyphs = (t: string) => splitFaces(fonts.manifest, t, ja).every((p) => p.file);
  const unitWidth = (family: Family) => (t: string, bold?: boolean) => (hasGlyphs(t) ? width(split(t, family, !!bold), 100) / 100 : 0);
  return { doc, split, type, color, hasGlyphs, unitWidth, width };
}

/** Pass 1: clean and read every page, plan it, and cut out the words a person should check. */
export async function readScan(pages: SrcPage[], langs: string[], o: { photo?: boolean; keepUnsure?: boolean; retype?: boolean; onStatus?: (s: string) => void } = {}): Promise<Scan> {
  const status = o.onStatus ?? (() => undefined);
  status('Loading the text engine');
  const worker = await ocrWorker(undefined, langs), osd = await osdWorker();
  // pass 1: clean and read every page. The cleaned page is kept as a PNG so long documents don't hold raw pixels.
  const read: ReadPage[] = [];
  try {
    for (let i = 0; i < pages.length; i++) {
      status(`Reading page ${i + 1} of ${pages.length}`);
      const p = pages[i], rendered = await p.render(Math.min(DPI, (MAX_SIDE * 72) / Math.max(p.w, p.h)));
      let img: Img = pixels(rendered);
      rendered.width = rendered.height = 0;
      // corners first (they are found at any angle), then a quarter or half turn, then the last few degrees of tilt
      const flat0 = flatten(img, !!o.photo), up = await upright(flat0, osd), turned0 = deskew(up.img);
      const fixed = [...(p.cropped ? ['cropped to the scanned image'] : []), ...(flat0 !== img ? ['cropped'] : []), ...(up.deg ? [`turned ${up.deg}°`] : []), ...(turned0 !== up.img ? ['straightened'] : [])];
      img = turned0;
      const input = toCanvas(img);
      // first only deskew (rotateAuto); the deskewed image comes back as imageColor
      const turned = await worker.recognize(input, { rotateAuto: true }, { imageColor: true, text: false, blocks: false, hocr: false, tsv: false });
      input.width = input.height = 0;
      const canvas = draw(await decode(turned.data.imageColor!)), raw = pixels(canvas);
      if (turned.data.rotateRadians) extendEdges(raw, turned.data.rotateRadians);
      const fills = findFills(raw), clean = applyFilter(raw, { ...ORIGINAL, shadows: 1 });
      whitenPaper(clean);
      const flat = separate(raw, clean, fills);
      canvas.getContext('2d')!.putImageData(new ImageData(clean.data as Uint8ClampedArray<ArrayBuffer>, clean.width, clean.height), 0, 0);
      // then read the marks only, with ruled lines erased: Tesseract skips text in ruled tables
      const bare = toCanvas(flat), erase = bare.getContext('2d')!;
      erase.fillStyle = '#fff';
      for (const r of findRules(inkMask(lumaPlane(flat), flat.width, flat.height), flat.width, flat.height, [], false)) { // no dashes: before reading, words are not boxed yet
        const pad = r.t / 2 + 2;
        erase.fillRect(r.x0 - (r.x0 === r.x1 ? pad : 0), r.y0 - (r.y0 === r.y1 ? pad : 0), r.x1 - r.x0 || 2 * pad, r.y1 - r.y0 || 2 * pad);
      }
      const lines = await readLines(worker, bare, status, `Reading page ${i + 1} of ${pages.length}`);
      bare.width = bare.height = 0;
      const family = await matchFaces(lines, inkMask(lumaPlane(flat), flat.width, flat.height), flat.width);
      const marks = toCanvas(flat);
      // the page width in points is kept (a flattened photo changes shape, so the height follows the pixels)
      read.push({ png: await toBlob(canvas, 'image/png'), flat: await toBlob(marks, 'image/png'), w: up.deg % 180 ? p.h : p.w, h: (p.w * canvas.height) / canvas.width, lines, fills: fills.map(({ x, y, w, h, color }) => ({ x, y, w, h, color })), family, fixed });
      canvas.width = canvas.height = marks.width = marks.height = 0;
    }
  } finally { await worker.terminate(); await osd.terminate(); }

  const set = await typesetter(read, ''), scan: Scan = { pages: [], review: [] };
  for (let i = 0; i < read.length; i++) {
    status(`Planning page ${i + 1} of ${read.length}`);
    await new Promise((r) => setTimeout(r)); // let the progress paint
    const src = read[i], canvas = draw(await createImageBitmap(src.png)), img = pixels(canvas);
    const marks = draw(await createImageBitmap(src.flat)), luma = lumaPlane(pixels(marks)), mask = inkMask(luma, img.width, img.height);
    marks.width = marks.height = 0;
    const plan = planPage(src.lines, mask, img.data, img.width, img.height, set.hasGlyphs, set.unitWidth(src.family), inkMask(luma, img.width, img.height, 205), o.keepUnsure,
      Uint8Array.from(binarize({ data: luma, width: img.width, height: img.height }, 25).data, (v) => (v ? 0 : 1)));
    if (o.retype) plan.drawing = false;
    scan.pages.push({ ...src, plan: { ...plan, fills: src.fills, w: img.width, h: img.height } });
    // a page kept as a picture lists nothing: it is one picture already
    for (const it of pageItems(plan, i)) {
      const pad = 10, cw = it.box.w + 2 * pad, ch = it.box.h + 2 * pad, k = Math.min(1, 240 / Math.max(cw, ch)), c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(cw * k)); c.height = Math.max(1, Math.round(ch * k));
      c.getContext('2d')!.drawImage(canvas, it.box.x - pad, it.box.y - pad, cw, ch, 0, 0, c.width, c.height);
      scan.review.push({ ...it, crop: c.toDataURL('image/png') });
      c.width = c.height = 0;
    }
    canvas.width = canvas.height = 0;
  }
  return scan;
}

/** Ask a second reader about each unsure word, shown alone on a white square. A word it confirms is typed like sure text. Changes `scan` and returns it. */
export async function askSecondReader(scan: Scan, read: (img: ImageData) => Promise<string>, onStatus: (s: string) => void = () => undefined): Promise<Scan> {
  const review: ReviewWord[] = [], words = scan.review.filter((w) => w.kind === 'word');
  let page: { i: number; bmp: ImageBitmap } | undefined, n = 0;
  for (const w of scan.review) {
    // only unsure words get a second reading; marks, rules and pictures stay on the list as they are
    if (w.kind !== 'word') { review.push(w); continue; }
    onStatus(`Second reading · word ${++n} of ${words.length}`);
    const { plan, png } = scan.pages[w.page];
    if (page?.i !== w.page) { page?.bmp.close(); page = { i: w.page, bmp: await createImageBitmap(png) }; }
    // a square keeps the letters' shape when the model resizes it
    const pad = 4, bw = w.box.w + 2 * pad, bh = w.box.h + 2 * pad, side = Math.max(bw, bh), c = document.createElement('canvas');
    c.width = c.height = side;
    const x = c.getContext('2d', { willReadFrequently: true })!;
    x.fillStyle = '#fff'; x.fillRect(0, 0, side, side);
    x.drawImage(page.bmp, w.box.x - pad, w.box.y - pad, bw, bh, (side - bw) / 2, (side - bh) / 2, bw, bh);
    const opinion = secondReading(w.text, w.alts, await read(x.getImageData(0, 0, side, side)));
    const planned = plan.words.find((p) => `${w.page}-${p.id}` === w.id);
    if (opinion.sure && planned) delete planned.unsure;
    else review.push({ ...w, alts: opinion.alts });
  }
  page?.bmp.close();
  return { ...scan, review };
}

/** Pass 2: draw the planned pages with the person's corrections. Unsure words are typed like the rest; the page carries no marks. */
export async function writeScan(scan: Scan, edits: Edits = new Map(), onStatus: (s: string) => void = () => undefined) {
  const set = await typesetter(scan.pages, [...edits.values()].map((e) => e.text).join(' '));
  const { doc, split, type, color, hasGlyphs, width } = set;
  const plans: CleanPlan[] = [];
  for (let i = 0; i < scan.pages.length; i++) {
    onStatus(`Rebuilding page ${i + 1} of ${scan.pages.length}`);
    await new Promise((r) => setTimeout(r));
    const src = scan.pages[i], canvas = draw(await createImageBitmap(src.png));
    // an unsure word the person emptied, or typed in letters we have no font for, goes back to being a picture; dust is dropped
    const { words, patches, dust, extra, figures, rules } = applyEdits(src.plan, edits, i, hasGlyphs);
    const plan: CleanPlan = { ...src.plan, words, patches, figures, rules };
    plans.push(plan);
    const page = doc.addPage([src.w, src.h]), k = src.w / plan.w;
    if (plan.drawing) {
      // line art with labels: the whitened page as one picture, its words as invisible text so it still searches and selects
      const jpg = await doc.embedJpg(new Uint8Array(await (await toBlob(canvas, 'image/jpeg', 0.9)).arrayBuffer()));
      page.drawImage(jpg, { x: 0, y: 0, width: src.w, height: src.h });
      page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
      for (const w of words) type(page, split(w.text, src.family, false), w.box.x * k, src.h - w.baseY * k, (w.size / ROW_TO_SIZE) * k, w.color);
      page.pushOperators(popGraphicsState());
      canvas.width = canvas.height = 0;
      continue;
    }
    for (const f of src.fills) page.drawRectangle({ x: f.x * k, y: src.h - (f.y + f.h) * k, width: f.w * k, height: f.h * k, color: color(f.color) });

    const ink = pageInk(words), crop = async (from: HTMLCanvasElement, b: Box, filter = 'none', dy = 0, recolour = false, dx = 0) => {
      const c = document.createElement('canvas');
      c.width = b.w; c.height = b.h;
      const cx = c.getContext('2d')!;
      cx.filter = filter; cx.drawImage(from, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
      if (recolour && ink && !src.fills.some((f) => b.x + b.w / 2 >= f.x && b.x + b.w / 2 < f.x + f.w && b.y + b.h / 2 >= f.y && b.y + b.h / 2 < f.y + f.h)) { // not on a coloured fill
        const px = cx.getImageData(0, 0, b.w, b.h); toInk(px.data, ink); cx.putImageData(px, 0, 0);
      }
      const jpg = await doc.embedJpg(new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.9)).arrayBuffer()));
      c.width = c.height = 0;
      page.drawImage(jpg, { x: (b.x + dx) * k, y: src.h - (b.y + b.h + dy) * k, width: b.w * k, height: b.h * k });
    };
    // words that will be typed, and dust, are blanked out of every picture, or they would show twice or come back
    const blank = document.createElement('canvas'), blanked = figures.length > 0 || dust.length > 0;
    if (blanked) {
      blank.width = plan.w; blank.height = plan.h;
      const x = blank.getContext('2d')!;
      x.drawImage(canvas, 0, 0);
      // no fill found under a word (a tinted header band the fill finder missed on a slanted photo): blank with the ground
      // beside the word, not with white, or the band shows white holes
      const page0 = canvas.getContext('2d', { willReadFrequently: true })!;
      let pixels: Uint8ClampedArray | undefined; // the page read once, on first need: one read per word took seconds on dense pages
      const around = (b: Box) => {
        const g = 4, x0 = Math.max(0, Math.floor(b.x - g)), y0 = Math.max(0, Math.floor(b.y - g)), ww = Math.min(plan.w, Math.ceil(b.x + b.w + g)) - x0, hh = Math.min(plan.h, Math.ceil(b.y + b.h + g)) - y0;
        if (ww <= 2 * g || hh <= 2 * g) return '#fff';
        const d = (pixels ??= page0.getImageData(0, 0, plan.w, plan.h).data), ring: number[][] = [];
        // the strips left and right of the word, over its middle rows: above and below may already be outside a thin band
        for (let yy = Math.floor(hh / 4); yy < Math.ceil((3 * hh) / 4); yy++) for (let xx = 0; xx < ww; xx++) if (xx < 3 || xx >= ww - 3) { const i = ((y0 + yy) * plan.w + x0 + xx) * 4; ring.push([d[i], d[i + 1], d[i + 2]]); }
        ring.sort((a, b) => a[0] + a[1] + a[2] - b[0] - b[1] - b[2]);
        // a light percentile: in tight text the strips catch the next word's ink, which must not turn the blank grey
        const [r, gg, bb] = ring[Math.floor(0.9 * (ring.length - 1))];
        return `rgb(${r},${gg},${bb})`;
      };
      // only the words that will be typed are blanked: a word kept as a picture must keep its own pixels, or its patch is a hole
      for (const { box } of [...words, ...dust]) {
        // blank with the colour behind the word: the smallest fill holding its centre, else paper
        const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
        const under = src.fills.findLast((f) => cx >= f.x && cx < f.x + f.w && cy >= f.y && cy < f.y + f.h);
        x.fillStyle = under ? `rgb(${under.color})` : around(box);
        x.fillRect(box.x - 2, box.y - 2, box.w + 4, box.h + 4);
      }
      // removed dust never cuts into a picture that is kept: where they overlap, the kept picture's own pixels come back
      for (const d of dust) for (const p of patches) {
        const x0 = Math.max(d.box.x - 2, p.x), y0 = Math.max(d.box.y - 2, p.y), x1 = Math.min(d.box.x + d.box.w + 2, p.x + p.w), y1 = Math.min(d.box.y + d.box.h + 2, p.y + p.h);
        if (x1 > x0 && y1 > y0) x.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
      }
    }
    // typeset first: each typed word, kept word and piece of a line's own ink takes its place in the flow
    const { layout } = plan, blockOf = new Map(layout.blocks.flatMap((b) => b.lines.map((i) => [i, b] as const))), used = stopsUsed(layout);
    const inline = new Map(plan.patches.flatMap((p, i) => (p.at !== undefined && p.line !== undefined ? [[i, p] as const] : [])));
    const draws: { text: string; x: number; y: number; size: number; color: Rgb; bold: boolean }[] = [], moved = new Map<string, number>();
    layout.lines.forEach((line, li) => {
      const pt = (line.size / ROW_TO_SIZE) * k, y = src.h - line.baseline * k, block = blockOf.get(li)!, drop = (b: Box) => (b as Patch).dy ?? 0;
      // a picture that sits in the band of a typed line: its own text if it lies inside the line, else a fixed box
      const onLine = (b: Box) => b.y + drop(b) < line.baseline - 0.2 * line.size && b.y + drop(b) + b.h > line.baseline - 0.8 * line.size;
      // segments that are only a marker or a label break read as one line of typing; the real column stops stay
      const cols = lineColumns(line, used), space = width(split(' ', src.family, false), pt), alone = cols.length === 1;
      // every picture on this line is a fixed box: typed text never runs onto it
      const walls = [...plan.patches.filter((p, i) => !inline.has(i) && onLine(p)), ...figures.filter((f) => onLine(f))];
      let end = 0; // where the last column on this line ended
      for (const col of cols) {
        const x0 = col[0].x0, x1 = col[col.length - 1].x1, first = col[0].first, last = col[col.length - 1].last;
        // typed words and kept words in reading order: one flow with a normal space between neighbours
        const slots: { at: number; word?: PlacedWord; patch?: number }[] = [
          ...words.filter((w) => w.line === line.src && w.at >= first && w.at <= last).map((w) => ({ at: w.at, word: w })),
          ...[...inline].filter(([, p]) => p.line === line.src && p.at! >= first && p.at! <= last).map(([i, p]) => ({ at: p.at!, patch: i })),
        ].sort((a, b) => a.at - b.at);
        if (!slots.length) continue;
        // a kept word is as wide as its own crop, so the text beside it keeps one space away
        const wide = slots.map((s) => (s.word ? width(split(s.word.text, src.family, s.word.bold), pt) : plan.patches[s.patch!].w * k));
        const total = wide.reduce((n, v) => n + v, 0), span = total + space * (slots.length - 1), intact = slots.length === last - first + 1;
        const justify = line.justified && alone && intact && slots.length > 1;
        let x = x0 * k, gap = space;
        if (justify) { const e = (block.right * k - x - total) / (slots.length - 1); if (e >= 0 && e <= 4 * space) gap = e; }
        else if (alone && intact && block.align === 'center') x = ((x0 + x1) / 2) * k - span / 2;
        else if (alone && intact && block.align === 'right') x = x1 * k - span;
        // a cell of figures is right-aligned on the scan (quantities, prices): our wider digits grow leftwards, not into the rule
        else if (intact && slots.every((sl) => sl.word && /^\p{Sc}?(?=.*\d)[\d.,:%-]+$/u.test(sl.word.text))) x = x1 * k - span;
        let fit = 1;
        if (!justify) {
          // never start under a kept picture, or on the column before it
          // a column rule on the left is a wall too: a right-aligned figure grows leftwards towards it
          const across = (r: (typeof rules)[number]) => Math.abs(r.x1 - r.x0) < 0.2 * Math.abs(r.y1 - r.y0) && Math.min(r.y0, r.y1) < line.baseline && Math.max(r.y0, r.y1) > line.baseline - 0.7 * line.size;
          const from = Math.max(0, end, ...walls.filter((b) => b.x + b.w <= x0 + 2).map((b) => (b.x + b.w) * k), ...rules.filter((r) => across(r) && r.x0 + r.t / 2 <= x0).map((r) => (r.x0 + r.t) * k));
          // our font can run wider than the scan's: squeeze the line (to 75%) into the room before the next kept picture
          // a table's column rule is a wall too
          const ruled = rules.filter((r) => across(r) && r.x0 >= x1 - 2).map((r) => (r.x0 - r.t) * k);
          const room = Math.min(Infinity, ...walls.filter((b) => b.x >= x1 - 2).map((b) => b.x * k), ...ruled) - x;
          if (span > room) fit = Math.max(0.75, room / span);
          x = Math.max(from, Math.min(x, x + room - span * fit));
        }
        slots.forEach((s, i) => {
          if (s.word) draws.push({ text: s.word.text, x: RTL.test(s.word.text) ? s.word.box.x * k : x, y, size: pt * fit, color: s.word.color, bold: s.word.bold });
          else moved.set(`p${s.patch}`, x / k);
          x += (wide[i] + gap) * fit;
        });
        end = x;
      }
    });
    // kept words follow the line they belong to; pictures stay where they were
    const shift = (id: string, x: number) => (moved.has(id) ? moved.get(id)! - x : 0);
    for (const f of figures) await crop(blank, f);
    for (const [i, p] of plan.patches.entries()) await crop(blanked ? blank : canvas, p, 'none', p.dy, true, shift(`p${i}`, p.x)); // the page is already whitened against its own paper tone
    blank.width = blank.height = 0;
    canvas.width = canvas.height = 0;
    // words kept as pictures stay searchable and reach Word/CSV exports as invisible text
    const read = patches.flatMap((p) => (p.read && hasGlyphs(p.read.text) ? [p.read] : []));
    if (read.length) {
      page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
      for (const e of read) type(page, split(e.text, src.family, false), e.box.x * k, src.h - e.baseY * k, e.size * k, e.color);
      page.pushOperators(popGraphicsState());
    }
    for (const r of rules) page.drawLine({ start: { x: r.x0 * k, y: src.h - r.y0 * k }, end: { x: r.x1 * k, y: src.h - r.y1 * k }, thickness: r.t * k, color: color(r.color!), lineCap: LineCapStyle.Butt, ...(r.dash && { dashArray: r.dash.map((v) => v * k) }) });
    for (const b of plan.boxes) page.drawRectangle({ x: b.x * k, y: src.h - (b.y + b.h) * k, width: b.w * k, height: b.h * k, borderWidth: b.t * k, borderColor: color(b.color!) });
    // kept marks the person chose to type sit where they were
    for (const e of extra) type(page, split(e.text, src.family, e.bold), e.box.x * k, src.h - e.baseY * k, e.size * k, e.color, { bold: e.bold });
    for (const d of draws) type(page, split(d.text, src.family, d.bold), d.x, d.y, d.size, d.color, { bold: d.bold });
  }
  const sum = (f: (p: CleanPlan) => number) => plans.reduce((n, p) => n + f(p), 0);
  return { bytes: await doc.save(), plans, stats: { words: sum((p) => p.words.reduce((n, w) => n + w.text.split(' ').length, 0)), kept: sum((p) => (p.drawing ? 0 : p.patches.length)), figures: sum((p) => (p.drawing ? 0 : p.figures.length)) } };
}
