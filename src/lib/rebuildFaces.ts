// Which self-hosted face is a scanned page set in, and which words are bold? Each sure word is drawn in the candidate
// faces and compared with its own ink. Browser only (canvas, FontFace).
import { fontUrl } from './openFonts.ts';
import type { OcrLinePx, OcrWordPx } from './rebuild';

export type Family = 'arimo' | 'tinos'; // the metrics of Arial and Times: the two faces most office documents use
const FAMILIES: Family[] = ['arimo', 'tinos'];
const file = (f: Family, subset: 'latin' | 'latin-ext', bold: boolean) => fontUrl(`${f}-${subset}-${bold ? 700 : 400}-normal.woff`);

export async function faceBytes(f: Family, subset: 'latin' | 'latin-ext', bold: boolean) {
  const res = await fetch(file(f, subset, bold));
  if (!res.ok) throw new Error('A font file is missing');
  return new Uint8Array(await res.arrayBuffer());
}

let loaded: Promise<unknown> | undefined;
const load = () => (loaded ??= Promise.all(FAMILIES.flatMap((f) => [false, true].map(async (bold) => {
  const face = new FontFace(`ig-${f}`, `url(${file(f, 'latin', bold)})`, { weight: bold ? '700' : '400' });
  document.fonts.add(await face.load());
}))));

const W = 96, H = 32;
/** `ink` squeezed into a fixed grid, so shapes compare whatever their size. */
function grid(c: CanvasRenderingContext2D, draw: () => void) {
  c.clearRect(0, 0, W, H); draw();
  const d = c.getImageData(0, 0, W, H).data, out = new Float32Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3] / 255;
  return out;
}

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 1;

export interface RatedWord { word: OcrWordPx; over: number; step: number; shape: number }

/** Sets `bold` on the rated words. Ink weight alone is noisy, so short words need clearer proof, a lone bold word needs a bold neighbour, and a mostly bold line is bold throughout. */
export function smoothBold(rated: RatedWord[], lines: OcrLinePx[]) {
  const page = median(rated.map((r) => r.over)), NEAR = 30;
  const mid = (r: RatedWord) => [r.word.box.x + r.word.box.w / 2, r.word.box.y + r.word.box.h / 2];
  // the usual weight around each word: light falling unevenly across a photo makes a whole region print heavier, not bold
  const usualAt = (r: RatedWord) => {
    if (rated.length <= NEAR) return page;
    const [x, y] = mid(r);
    return median(rated.map((o) => { const [ox, oy] = mid(o); return { d: (ox - x) ** 2 + (oy - y) ** 2, over: o.over }; }).sort((a, b) => a.d - b.d).slice(0, NEAR).map((o) => o.over));
  };
  // large letters have enough pixels for their shape to decide; small ones are judged by weight alone
  for (const r of rated) {
    const k = r.word.text.length <= 3 ? 0.9 : 0.45;
    r.word.bold = r.word.box.h >= 44 ? r.shape > 0 : r.over > usualAt(r) * (1 + k * (r.step - 1));
  }
  const raw = new Set(rated.filter((r) => r.word.bold).map((r) => r.word));
  for (const line of lines) {
    const ws = line.words;
    // a word must also stand clear of its own line's usual stroke, or it is a weak call; a word much taller than the
    // line is a row-spanning box that swallowed the next row's ink, so its weight means nothing
    const mine = rated.filter((r) => ws.includes(r.word)), plain = mine.filter((r) => !raw.has(r.word)).map((r) => r.over), usualH = median(ws.map((w) => w.box.h));
    const drop = (r: RatedWord) => { raw.delete(r.word); r.word.bold = false; };
    const proven = (r: RatedWord) => r.over >= median(plain) * (1 + 0.8 * (r.step - 1));
    // a bold word with no bold neighbour needs clearer proof than one in a bold run, or it is a weak call (but a single
    // bolded word of a sentence is real emphasis too, so the proof is its own weight, not the absence of neighbours)
    for (let i = 0; i < ws.length; i++) {
      if (!raw.has(ws[i]) || ws.length < 2 || raw.has(ws[i - 1]) || raw.has(ws[i + 1])) continue;
      const r = mine.find((m) => m.word === ws[i]);
      if (r && !proven(r)) drop(r);
    }
    // on a long line a short run of bold words is more often noise than emphasis: it needs clearer proof too
    if (plain.length > 1 && ws.length >= 6) {
      for (let i = 0; i < ws.length; i++) {
        if (!raw.has(ws[i]) || raw.has(ws[i - 1])) continue;
        let j = i;
        while (raw.has(ws[j + 1])) j++;
        if (j - i < 2) for (const r of mine.filter((m) => ws.indexOf(m.word) >= i && ws.indexOf(m.word) <= j)) if (!proven(r)) drop(r);
      }
    }
    // the bar follows the face's own bold/regular ink ratio: 1.3x is right for Arial's extra weight, but Times' bold is
    // only about a quarter heavier, so a fixed bar would drop every bold word on a Times page
    if (plain.length > 1) for (const r of mine) if (raw.has(r.word) && (r.over < median(plain) * (1 + 0.6 * (r.step - 1)) || r.word.box.h > 1.4 * usualH)) drop(r);
    if (ws.filter((w) => raw.has(w)).length >= 0.6 * ws.length) for (const w of ws) w.bold = true;
  }
}

/** Sets `bold` on the words of `lines` and returns the page's family. `mask` is the page's ink. */
export async function matchFaces(lines: OcrLinePx[], mask: Uint8Array, width: number): Promise<Family> {
  await load();
  const canvas = (w: number, h: number) => Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true })!;
  const big = canvas(1200, 160), small = canvas(W, H);
  const render = (text: string, family: Family, bold: boolean) => {
    big.clearRect(0, 0, 1200, 160);
    big.font = `${bold ? 700 : 400} 80px ig-${family}`;
    big.fillText(text, 10, 110);
    const m = big.measureText(text);
    const x = 10 - m.actualBoundingBoxLeft, y = 110 - m.actualBoundingBoxAscent;
    return grid(small, () => small.drawImage(big.canvas, x, y, Math.min(1190, m.actualBoundingBoxLeft + m.actualBoundingBoxRight), m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, 0, 0, W, H));
  };
  const original = (word: OcrWordPx) => {
    const { x, y, w, h } = word.box;
    const crop = canvas(Math.max(1, w), Math.max(1, h)), img = crop.createImageData(Math.max(1, w), Math.max(1, h));
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (mask[(y + j) * width + x + i]) {
      img.data[(j * w + i) * 4 + 3] = 255;
      x0 = Math.min(x0, i); y0 = Math.min(y0, j); x1 = Math.max(x1, i); y1 = Math.max(y1, j);
    }
    crop.putImageData(img, 0, 0);
    return x1 > x0 && y1 > y0 ? grid(small, () => small.drawImage(crop.canvas, x0, y0, x1 - x0 + 1, y1 - y0 + 1, 0, 0, W, H)) : undefined;
  };
  const total = (a: Float32Array) => a.reduce((n, v) => n + v, 0);
  const overlap = (a: Float32Array, b: Float32Array) => { let both = 0, any = 0; for (let i = 0; i < a.length; i++) { both += Math.min(a[i], b[i]); any += Math.max(a[i], b[i]); } return both / (any || 1); };

  // shortcut: Latin letters only; other scripts are drawn in Noto Sans and never marked bold
  const sample = lines.flatMap((l) => l.words).filter((w) => w.conf >= 60 && /^[\x20-\x7e]{2,}$/.test(w.text) && /[A-Za-z0-9]{2}/.test(w.text));
  const seen = sample.flatMap((word) => { const ink = original(word); return ink ? [{ word, ink }] : []; });
  const scores = FAMILIES.map((f) => seen.slice(0, 60).reduce((n, { word, ink }) => n + Math.max(overlap(ink, render(word.text, f, false)), overlap(ink, render(word.text, f, true))), 0));
  const family = scores[1] > scores[0] ? 'tinos' : 'arimo';
  // bold: more ink than the regular face would leave, allowing for how heavy this particular scan prints
  const rated = seen.map(({ word, ink }) => {
    const regular = render(word.text, family, false), bold = render(word.text, family, true);
    return { word, over: total(ink) / (total(regular) || 1), step: total(bold) / (total(regular) || 1), shape: overlap(ink, bold) - overlap(ink, regular) };
  });
  smoothBold(rated, lines);
  return family;
}
