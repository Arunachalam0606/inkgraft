// Plan how to rebuild a scanned page as clean text, rules and picture crops. Pure, working-image pixels; tests/rebuild.test.ts
// OCR text is only ever copied: never corrected, guessed or altered.
import { threshold } from './filters.ts';
import { cutAtWalls, layoutPage, type ScanLayout } from './scanLayout.ts';

export interface Box { x: number; y: number; w: number; h: number }
export interface OcrWordPx { text: string; conf: number; box: Box; bold?: boolean; alts?: string[]; agreed?: boolean }
export type Rgb = [number, number, number];
export type Fill = Box & { color: Rgb };
export interface RgbaImg { data: Uint8ClampedArray; width: number; height: number }
export interface OcrLinePx { words: OcrWordPx[]; baseline: { x0: number; y0: number; x1: number; y1: number }; rowHeight: number; para?: number }
/** `edge` (on PagePlan): marks off the sheet or along its edge, kept as pictures until a person removes them. */
/** `from`: the box of typed hyphens or underscores this rule replaced, so a person can keep the original instead. */
export interface Rule { x0: number; y0: number; x1: number; y1: number; t: number; color?: Rgb; dash?: [on: number, off: number]; from?: Box }
/** `unsure`: typed, but below the confidence bar, so a person should check it. `line`/`at`: the word's place in `layout`'s input (line, word). */
export interface PlacedWord { id: number; line: number; at: number; text: string; box: Box; baseY: number; size: number; bold: boolean; color: Rgb; unsure?: boolean; alts?: string[]; speck?: boolean }
/** Original pixels kept on the page; `dy` moves the crop with the typed line it sits on (the layout may shift that line). */
/** `read`: what the reader made of a kept mark, so a person can choose to type it after all. */
export type Patch = Box & { line?: number; at?: number; dy?: number; base?: number; kind?: 'symbol' | 'dot' | 'junk'; read?: { text: string; box: Box; baseY: number; size: number; bold: boolean; color: Rgb } };
export interface PagePlan { words: PlacedWord[]; patches: Patch[]; rules: Rule[]; figures: Box[]; drawing?: boolean; boxes: (Box & { t: number; color?: Rgb })[]; layout: ScanLayout; edge?: Box[] }

export const MIN_CONF = 85;
export const MIN_CONF_DIGITS = 93; // a wrong digit or amount is worse than a patch of original pixels
export const ROW_TO_SIZE = 0.88; // cap on size from row height; Tesseract's row is 0.92 of the size for Arial, about 1.05 on a scanned Times page

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function inkMask(luma: ArrayLike<number>, w: number, h: number, cut = 160) {
  const m = new Uint8Array(w * h);
  for (let i = 0; i < m.length; i++) m[i] = luma[i] < cut ? 1 : 0;
  return m;
}

export interface Gray { data: Float32Array | Uint8ClampedArray; width: number; height: number }

/** Bilinear enlargement of one box of a luminance plane. */
export function upscale(g: ArrayLike<number>, w: number, b: Box, k: number): Gray & { data: Float32Array } {
  const W = Math.max(1, Math.round(b.w * k)), H = Math.max(1, Math.round(b.h * k)), out = new Float32Array(W * H);
  const axis = (n: number, size: number) => Array.from({ length: n }, (_, i) => {
    const s = Math.max(0, Math.min(size - 1, (i + 0.5) / k - 0.5)), a = Math.floor(s);
    return [a, Math.min(size - 1, a + 1), s - a];
  });
  const xs = axis(W, b.w), ys = axis(H, b.h);
  for (let y = 0; y < H; y++) {
    const [y0, y1, fy] = ys[y], r0 = (b.y + y0) * w + b.x, r1 = (b.y + y1) * w + b.x;
    for (let x = 0; x < W; x++) {
      const [x0, x1, fx] = xs[x];
      const top = g[r0 + x0] + (g[r0 + x1] - g[r0 + x0]) * fx, low = g[r1 + x0] + (g[r1 + x1] - g[r1 + x0]) * fx;
      out[y * W + x] = top + (low - top) * fy;
    }
  }
  return { data: out, width: W, height: H };
}

/** Adaptive black-and-white, the window about two text rows. `rowPx` is in the pixels of `g`. */
export const binarize = (g: Gray, rowPx: number): Gray => ({ ...g, data: threshold(g.data as Float32Array, g.width, g.height, 0.15, Math.max(9, Math.round(2 * rowPx) | 1)) });

/** What the reader sees (the output keeps the original pixels): small faint print enlarged, then made black on white. */
export function prepForOcr(g: ArrayLike<number>, w: number, h: number, rowPx: number, maxSide = 7800): Gray & { scale: number } {
  const scale = Math.min(rowPx < 18 ? 3 : 2, maxSide / Math.max(w, h));
  return { ...binarize(upscale(g, w, { x: 0, y: 0, w, h }, scale), rowPx * scale), scale };
}

/** Grey with its darkest and lightest 2% pushed to black and white. */
export function stretch(g: Gray): Gray {
  const s = Float32Array.from(g.data).sort(), lo = s[Math.floor(s.length * 0.02)], k = 255 / Math.max(32, s[Math.floor(s.length * 0.9)] - lo);
  return { ...g, data: Uint8ClampedArray.from(g.data, (v) => (v - lo) * k) };
}

/** A word's best reading among several. One that only a single retry produced never counts as sure. */
export function mergeReadings(first: OcrWordPx, retries: { text: string; conf: number }[]): OcrWordPx {
  const all = [first, ...retries.map((r) => ({ text: r.text.trim(), conf: r.conf }))].filter((r) => r.text);
  const best = all.reduce((a, b) => (b.conf > a.conf ? b : a), first);
  const confirmed = all.filter((r) => r.text === best.text).length > 1;
  return {
    ...first, text: best.text, conf: confirmed || best.text === first.text ? best.conf : Math.min(best.conf, MIN_CONF - 1),
    agreed: new Set(all.map((r) => r.text)).size < all.length, // any two alike: there is something to read
    alts: [...new Set(all.map((r) => r.text))].filter((t) => t !== best.text),
  };
}

/**
 * A second reader's opinion on an unsure word. Only an exact match with no digits or amounts makes it sure; otherwise it
 * stays on the review list, with the other reading offered. The text itself is never changed.
 */
export function secondReading(text: string, alts: string[], other: string): { sure: boolean; alts: string[] } {
  const read = other.trim();
  if (read === text.trim()) return { sure: !/[\p{N}\p{Sc}]/u.test(text), alts };
  return { sure: false, alts: read ? [read, ...alts.filter((a) => a !== read)] : alts };
}

const DECIMAL = /\d[.,]\d{1,4}$/, WHOLE = /^\p{Sc}?\d{2,}$/u, NUMBER = /^\p{Sc}?\d[\d,.]*$/u;
/**
 * Words that are probably an amount whose decimal point the reader lost ("522" for 5.22): a whole number of two or more
 * digits, right-aligned in a column where most numbers have decimals. Such a word must not be typed as sure.
 */
export function lostDecimals(lines: OcrLinePx[]): Set<OcrWordPx> {
  const nums = lines.flatMap((l) => l.words.filter((o) => NUMBER.test(o.text.trim()))), out = new Set<OcrWordPx>();
  for (const o of nums) {
    if (!WHOLE.test(o.text.trim())) continue;
    const right = o.box.x + o.box.w, col = nums.filter((n) => n !== o && Math.abs(n.box.x + n.box.w - right) <= Math.max(6, o.box.h));
    const dec = col.filter((n) => DECIMAL.test(n.text.trim())).length;
    if (dec >= 2 && dec >= 0.6 * col.length) out.add(o);
  }
  return out;
}

/** Lines without words the reader returned twice: a word lying mostly inside another word whose text already holds it ("15" inside "Mar 15 2024"). */
export function dropRepeats(lines: OcrLinePx[]): OcrLinePx[] {
  const all = lines.flatMap((l) => l.words);
  const inside = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)) >= 0.7 * a.w * a.h;
  const norm = (t: string) => t.replace(/[^\p{L}\p{N}]/gu, '');
  const repeat = (o: OcrWordPx) => norm(o.text) !== '' && all.some((b) => b !== o && b.text.length > o.text.length && inside(o.box, b.box) && norm(b.text).includes(norm(o.text)));
  return lines.map((l) => ({ ...l, words: l.words.filter((o) => !repeat(o)) }));
}

/**
 * Lines cut wherever the words leave a gap of six text heights (a column, not a space): the reader often returns one line across the whole
 * page (a company address on the left, an invoice date on the right), and one baseline for both pulls the far column
 * up or down onto the rules of a box. Each part keeps the line's baseline geometry and paragraph.
 */
export function splitColumns(lines: OcrLinePx[]): OcrLinePx[] {
  return lines.flatMap((l) => {
    const ws = [...l.words].sort((a, b) => a.box.x - b.box.x), h = median(ws.map((o) => o.box.h)), parts: OcrWordPx[][] = [];
    for (const o of ws) {
      const part = parts[parts.length - 1], prev = part?.[part.length - 1];
      if (prev && o.box.x - (prev.box.x + prev.box.w) < 6 * h) part.push(o); else parts.push([o]);
    }
    return parts.length < 2 ? [l] : parts.map((words) => ({ ...l, words }));
  });
}

export function keepAsPixels(word: OcrWordPx, hasGlyphs: boolean, lineMedianH: number) {
  // digits, amounts and bare punctuation (often a stray edge or stain) need near certainty
  const shaky = /[\p{N}\p{Sc}]/u.test(word.text) || !/\p{L}/u.test(word.text);
  return word.conf < MIN_CONF || (shaky && word.conf < MIN_CONF_DIGITS) || !hasGlyphs || word.box.h > 2.5 * lineMedianH;
}

/** Font size in pixels for a line: from its row height, but never wider than the words really are. `unitWidth` = width at size 1. */
export function lineSize(rowHeight: number, words: OcrWordPx[], unitWidth: (text: string, bold?: boolean) => number) {
  // one character says little about the size
  const fits = words.filter((w) => w.text.length > 1).map((w) => w.box.w / unitWidth(w.text, w.bold)).filter((v) => Number.isFinite(v) && v > 0);
  const byRow = rowHeight / ROW_TO_SIZE;
  return fits.length ? Math.min(byRow, median(fits)) : byRow;
}

/** The page's ink: the median colour of its typed words, or undefined without any. */
export const pageInk = (words: { color: Rgb }[]): Rgb | undefined => (words.length ? ([0, 1, 2].map((c) => median(words.map((w) => w.color[c]))) as Rgb) : undefined);
/** Repaints a kept picture in the page's ink: its luminance picks a blend from `ink` (dark) to white (paper), so blue-grey scan ink and the paper tint read like the typed text beside it. */
export function toInk(rgba: Uint8ClampedArray, ink: Rgb) {
  for (let i = 0; i < rgba.length; i += 4) {
    const t = Math.min(1, (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) / 255);
    for (let c = 0; c < 3; c++) rgba[i + c] = Math.round(ink[c] + (255 - ink[c]) * t);
  }
}

/** The text or line's own colour, from its pixels furthest from the background (edges are blends). Near-black and white are snapped. */
export function inkColor(rgba: ArrayLike<number>, mask: Uint8Array, w: number, b: Box): Rgb {
  const ink: number[] = [], back: number[][] = [[], [], []];
  for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) {
    const p = y * w + x;
    if (mask[p]) ink.push(p * 4); else for (let c = 0; c < 3; c++) back[c].push(rgba[p * 4 + c]);
  }
  if (!ink.length) return [28, 30, 34];
  const bg = back.map(median), far = (i: number) => Math.abs(rgba[i] - bg[0]) + Math.abs(rgba[i + 1] - bg[1]) + Math.abs(rgba[i + 2] - bg[2]);
  if (back[0].length) ink.sort((p, q) => far(q) - far(p));
  const core = ink.slice(0, Math.ceil(ink.length / 2));
  const [r, g, bl] = [0, 1, 2].map((c) => median(core.map((i) => rgba[i + c]))), y = 0.299 * r + 0.587 * g + 0.114 * bl;
  if (Math.max(r, g, bl) - Math.min(r, g, bl) >= 40) return [r, g, bl];
  return y < 135 ? [28, 30, 34] : y > 180 ? [255, 255, 255] : [r, g, bl];
}

const apart = (a: ArrayLike<number>, i: number, c: ArrayLike<number>) => Math.max(Math.abs(a[i] - c[0]), Math.abs(a[i + 1] - c[1]), Math.abs(a[i + 2] - c[2]));
const CELL = 8;

/**
 * Where the sheet is, at cell level (CELL px): the largest bright connected region, with holes filled in so dark fills
 * and dense text count as paper. Desk, table and scanner lid beyond the sheet stay outside. All paper if none is found.
 */
export function paperMask(img: { data: ArrayLike<number>; width: number; height: number }): Uint8Array {
  const { data: d, width: w, height: h } = img, gw = Math.floor(w / CELL), gh = Math.floor(h / CELL), lum = new Float32Array(gw * gh);
  for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
    let sum = 0, n = 0;
    for (let y = cy * CELL; y < (cy + 1) * CELL; y += 2) for (let x = cx * CELL; x < (cx + 1) * CELL; x += 2, n++) { const i = (y * w + x) * 4; sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }
    lum[cy * gw + cx] = sum / n;
  }
  const cut = 0.75 * [...lum].sort((a, b) => a - b)[Math.floor(0.9 * (lum.length - 1))];
  const label = new Int32Array(gw * gh), sizes = [0];
  const flood = (s: number, ok: (k: number) => boolean, mark: number) => {
    const stack = [s];
    let n = 0;
    label[s] = mark;
    while (stack.length) {
      const k = stack.pop()!, cx = k % gw, cy = (k / gw) | 0;
      n++;
      for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]]) {
        const j = ny * gw + nx;
        if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && !label[j] && ok(j)) { label[j] = mark; stack.push(j); }
      }
    }
    return n;
  };
  for (let s = 0; s < lum.length; s++) if (!label[s] && lum[s] >= cut) sizes.push(flood(s, (k) => lum[k] >= cut, sizes.length));
  const big = sizes.indexOf(Math.max(...sizes)), out = new Uint8Array(gw * gh).fill(1);
  if (!lum.length || sizes.length < 2) return out;
  // outside = what the image edge reaches without crossing the sheet; the rest is the sheet with its holes
  const seen = new Uint8Array(gw * gh);
  const stack: number[] = [];
  for (let k = 0; k < lum.length; k++) if ((k % gw === 0 || k % gw === gw - 1 || k < gw || k >= lum.length - gw) && label[k] !== big) { seen[k] = 1; stack.push(k); }
  while (stack.length) {
    const k = stack.pop()!, cx = k % gw, cy = (k / gw) | 0;
    out[k] = 0;
    for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]]) {
      const j = ny * gw + nx;
      if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && !seen[j] && label[j] !== big) { seen[j] = 1; stack.push(j); }
    }
  }
  return out;
}

/** The share of `b` (px) that lies on the sheet, per `paperMask`. */
export function onPaper(mask: Uint8Array, w: number, h: number, b: Box): number {
  const gw = Math.floor(w / CELL), gh = Math.floor(h / CELL);
  const x0 = Math.min(gw - 1, Math.max(0, Math.floor(b.x / CELL))), x1 = Math.min(gw - 1, Math.max(x0, Math.floor((b.x + b.w) / CELL)));
  const y0 = Math.min(gh - 1, Math.max(0, Math.floor(b.y / CELL))), y1 = Math.min(gh - 1, Math.max(y0, Math.floor((b.y + b.h) / CELL)));
  let on = 0, all = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++, all++) on += mask[y * gw + x];
  return all ? on / all : 1;
}

/**
 * Flat shaded rectangles (table headers, bands, boxes) in a deskewed scan, before any tone correction: regions of one
 * colour with straight sides that differ from the paper just around them. `color` is corrected for the paper's own tint
 * and shading; `raw` is what the scan holds.
 */
export function findFills(img: RgbaImg): (Fill & { raw: Rgb; paper: Rgb })[] {
  const { data: d, width: w, height: h } = img, gw = Math.floor(w / CELL), gh = Math.floor(h / CELL), sheet = paperMask(img);
  const cells = new Uint8Array(gw * gh * 3), px: number[][] = [[], [], []];
  for (let cy = 0; cy < gh; cy++) for (let cx = 0; cx < gw; cx++) {
    for (const c of px) c.length = 0;
    for (let y = cy * CELL; y < (cy + 1) * CELL; y += 2) for (let x = cx * CELL; x < (cx + 1) * CELL; x += 2) for (let c = 0; c < 3; c++) px[c].push(d[(y * w + x) * 4 + c]);
    for (let c = 0; c < 3; c++) cells[(cy * gw + cx) * 3 + c] = median(px[c]);
  }
  const colorOf = (list: number[]) => [0, 1, 2].map((c) => median(list.map((k) => cells[k * 3 + c]))) as Rgb;
  const region = new Int32Array(gw * gh), out: (Fill & { raw: Rgb; paper: Rgb })[] = [];
  let id = 0;
  for (let s = 0; s < region.length; s++) {
    if (region[s]) continue;
    const list = [s];
    region[s] = ++id;
    let x0 = gw, y0 = gh, x1 = 0, y1 = 0;
    for (let n = 0; n < list.length; n++) {
      const k = list[n], cx = k % gw, cy = (k / gw) | 0;
      x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
      for (const [nx, ny] of [[cx - 1, cy], [cx + 1, cy], [cx, cy - 1], [cx, cy + 1]]) {
        const j = ny * gw + nx;
        // neighbours join on a small step, so smooth shading stays one region and a printed edge splits it
        if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && !region[j] && apart(cells, j * 3, cells.subarray(k * 3, k * 3 + 3)) <= 6) { region[j] = id; list.push(j); }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (list.length < 12 || bw < 3 || bh < 2 || (bw > 0.97 * gw && bh > 0.97 * gh)) continue;
    // straight sides: most of the border (one cell in, past blended edges) belongs to the region; a round logo fails this
    const i = bw >= 2 * bh && bh > 4 ? 1 : 0, l = x0 + i, r = x1 - i, t = y0 + i, btm = y1 - i;
    let on = 0, all = 0;
    for (let y = t; y <= btm; y++) for (let x = l; x <= r; x++) if (x === l || x === r || y === t || y === btm) { all++; if (region[y * gw + x] === id) on++; }
    const corners = [[l, t], [r, t], [l, btm], [r, btm]].filter(([x, y]) => region[y * gw + x] === id).length;
    if (on < 0.75 * all || corners < 3) continue;
    const ring: number[] = [];
    for (let y = Math.max(0, y0 - 2); y <= Math.min(gh - 1, y1 + 2); y++) for (let x = Math.max(0, x0 - 2); x <= Math.min(gw - 1, x1 + 2); x++) {
      if (x < x0 - 1 || x > x1 + 1 || y < y0 - 1 || y > y1 + 1) ring.push(y * gw + x);
    }
    if (!ring.length) continue;
    const raw = colorOf(list), paper = colorOf(ring);
    if (Math.max(...raw.map((v, c) => Math.abs(v - paper[c]))) <= 14 || Math.max(...paper) < 150) continue;
    // beyond the sheet, or only the paper's own tint (a faint box round a word): not a fill
    const color = raw.map((v, c) => Math.min(255, Math.round((v * 255) / Math.max(1, paper[c])))) as Rgb;
    const grey = Math.max(...raw) - Math.min(...raw) < 20;
    // beyond the sheet, or a scanner's dark border; checked again after the walk below, which can reach either
    const offSheet = () => onPaper(sheet, w, h, { x: x0 * CELL, y: y0 * CELL, w: (x1 - x0 + 1) * CELL, h: bh * CELL }) < 0.5 || (grey && (x0 === 0 || y0 === 0 || x1 === gw - 1 || y1 === gh - 1));
    if (Math.min(...color) > 232 || offSheet()) continue;
    // a band crossed by column rules and dense headings breaks into pieces that fail the shape test (a table's grey header
    // row came out grey in the middle and white at both ends): walk along its own rows through cells of its colour, past
    // gaps of up to two cells (a rule or a letter)
    const like = (cx: number) => { let hit = 0; for (let y = y0; y <= y1; y++) if (apart(cells, (y * gw + cx) * 3, raw) <= 14) hit++; return hit >= Math.max(1, 0.5 * bh); };
    // only a pale band away from the image edge: ink matches ink, so a drawing's black bar walked along its own lines (a
    // fill that wide erased the drawing into straight rules), and a piece at the edge walked along the scanner's border
    const walk = Math.min(...raw) > 120 && x0 > 0 && y0 > 0 && x1 < gw - 1 && y1 < gh - 1;
    for (const dir of (walk ? [-1, 1] : []) as (1 | -1)[]) {
      let cx = dir < 0 ? x0 : x1, last = cx, miss = 0;
      for (;;) { cx += dir; if (cx < 0 || cx >= gw) break; if (like(cx)) { last = cx; miss = 0; } else if (++miss > 2) break; }
      if (dir < 0) x0 = last; else x1 = last;
    }
    if (offSheet()) continue;
    // cell edges are coarse: move each side to the first line of pixels that is mostly this colour
    const box = { x: x0 * CELL, y: y0 * CELL, r: (x1 + 1) * CELL, b: (y1 + 1) * CELL };
    const mostly = (vertical: boolean, at: number) => {
      let hit = 0, n = 0;
      for (let i = vertical ? box.y : box.x; i < (vertical ? box.b : box.r); i += 2, n++) if (apart(d, ((vertical ? i : at) * w + (vertical ? at : i)) * 4, raw) < 20) hit++;
      return hit > n / 2;
    };
    const edge = (vertical: boolean, at: number, dir: 1 | -1, limit: number) => {
      let i = Math.max(0, Math.min(limit - 1, at - dir * CELL));
      for (let n = 0; n < 2 * CELL && !mostly(vertical, i); n++) i += dir;
      return i;
    };
    const left = edge(true, box.x, 1, w), right = edge(true, box.r - 1, -1, w) + 1, top = edge(false, box.y, 1, h), bottom = edge(false, box.b - 1, -1, h) + 1;
    // another piece of a band already walked to its ends: one fill, not one per piece
    if (out.some((f) => left >= f.x - CELL && right <= f.x + f.w + CELL && top >= f.y - CELL && bottom <= f.y + f.h + CELL)) continue;
    out.push({ x: left, y: top, w: right - left, h: bottom - top, raw, paper, color });
  }
  return out.sort((a, b) => b.w * b.h - a.w * a.h);
}

/**
 * Paint the fills back, flat, into the tone-corrected image `clean`, and return a "marks only" copy: black ink on white
 * whatever the background was, so light text on a dark fill reads (and is found) like any other.
 */
export function separate(raw: RgbaImg, clean: RgbaImg, fills: ReturnType<typeof findFills>): RgbaImg {
  const { width: w, height: h } = clean, d = clean.data, bg = new Uint8Array(w * h);
  fills.forEach((f, n) => {
    for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) {
      const i = (y * w + x) * 4;
      bg[y * w + x] = Math.min(255, n + 1);
      for (let c = 0; c < 3; c++) d[i + c] = apart(raw.data, i, f.raw) < 28 ? f.color[c] : (raw.data[i + c] * 255) / Math.max(1, f.paper[c]);
    }
  });
  const flat = new Uint8ClampedArray(d.length), white = [255, 255, 255];
  // the blurred rim just outside a fill is a blend of fill and paper, not a mark
  const rim = new Map<number, Rgb>();
  for (const f of fills) for (let y = Math.max(0, f.y - 4); y < Math.min(h, f.y + f.h + 4); y++) for (let x = Math.max(0, f.x - 4); x < Math.min(w, f.x + f.w + 4); x++) {
    if (x < f.x || x >= f.x + f.w || y < f.y || y >= f.y + f.h) rim.set(y * w + x, f.color);
  }
  const blend = (i: number, c: Rgb) => c.every((v, k) => d[i + k] >= v - 25);
  for (let p = 0; p < w * h; p++) {
    const i = p * 4;
    flat[i] = flat[i + 1] = flat[i + 2] = !bg[p] && rim.has(p) && blend(i, rim.get(p)!) ? 255 : 255 - apart(d, i, bg[p] ? fills[bg[p] - 1].color : white) * 1.15;
    flat[i + 3] = 255;
  }
  return { data: flat, width: w, height: h };
}

/**
 * Deskewing by `angle` (radians) leaves pure white wedges at the edges; carry the paper into them so tone correction
 * sees one sheet. A wedge is at most |tan angle| times the other side wide, so a longer white run is real margin and
 * is left alone beyond that; the tone must be paper (luma 170 or more), never a letter stroke.
 */
export function extendEdges({ data: d, width: w, height: h }: RgbaImg, angle: number) {
  const white = (i: number) => d[i] === 255 && d[i + 1] === 255 && d[i + 2] === 255;
  const t = Math.abs(Math.tan(angle));
  const run = (start: number, step: number, n: number, other: number) => {
    let k = 0;
    while (k < n && white(start + k * step)) k++;
    if (!k || k >= n) return;
    // a bright-ish typical pixel just inside, so a dark edge line is not smeared into streaks
    const near = Array.from({ length: 8 }, (_, j) => start + (k + 2 + j * 3) * step).filter((p) => p + 2 < d.length && p >= 0).sort((p, q) => d[p] + d[p + 1] + d[p + 2] - d[q] - d[q + 1] - d[q + 2]);
    const tone = near[Math.min(5, near.length - 1)];
    if (tone === undefined || lumaAt(d, tone) < 170) return;
    for (let j = 0; j < Math.min(k, Math.ceil(t * other) + 2); j++) d.copyWithin(start + j * step, tone, tone + 3);
  };
  for (let y = 0; y < h; y++) { run(y * w * 4, 4, w / 4, h); run((y * w + w - 1) * 4, -4, w / 4, h); }
  for (let x = 0; x < w; x++) { run(x * 4, w * 4, h / 4, w); run(((h - 1) * w + x) * 4, -w * 4, h / 4, w); }
}

const lumaAt = (d: ArrayLike<number>, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

/**
 * Paper becomes white: pixels within 30 of the paper tone round them (per 64 px tile, so tinted or unevenly lit paper
 * goes white too); tiles that are not light (desk) fall back to a plain brightness cut. Ink and shading darker than
 * luma 160 are never touched.
 */
export function whitenPaper(img: { data: Uint8ClampedArray; width?: number; height?: number }) {
  const d = img.data, w = img.width ?? d.length / 4, h = img.height ?? 1, T = 64;
  for (let ty = 0; ty < h; ty += T) for (let tx = 0; tx < w; tx += T) {
    const idx: number[] = [];
    for (let y = ty; y < Math.min(h, ty + T); y += 2) for (let x = tx; x < Math.min(w, tx + T); x += 2) idx.push((y * w + x) * 4);
    idx.sort((a, b) => lumaAt(d, a) - lumaAt(d, b));
    const t = idx[Math.floor(0.85 * (idx.length - 1))], tone = lumaAt(d, t) >= 170 ? [d[t], d[t + 1], d[t + 2]] : undefined;
    for (let y = ty; y < Math.min(h, ty + T); y++) for (let x = tx; x < Math.min(w, tx + T); x++) {
      const i = (y * w + x) * 4, l = lumaAt(d, i);
      if (tone ? l >= 160 && Math.max(Math.abs(d[i] - tone[0]), Math.abs(d[i + 1] - tone[1]), Math.abs(d[i + 2] - tone[2])) <= 30 : l > 215) d[i] = d[i + 1] = d[i + 2] = 255;
    }
  }
}

const minRun = (side: number) => Math.max(40, Math.round(side * 0.04));
const inside = (b: Box, x0: number, y0: number, x1: number, y1: number) => x0 >= b.x && y0 >= b.y && x1 < b.x + b.w && y1 < b.y + b.h;

/**
 * Horizontal and vertical ruled lines, at most 6 px thick, solid ones first, then dashed or dotted ones. A run wholly
 * inside one text box is a letter stroke, not a rule.
 */
export function findRules(mask: Uint8Array, w: number, h: number, text: Box[], dashes = true): Rule[] {
  const solid = scanRules(mask, w, h, text, false);
  if (!dashes) return solid;
  // dashes are looked for only where there is no text and no solid line, or closing the gaps would join up words
  const rest = mask.slice();
  const clear = (b: Box) => { for (let y = b.y; y < b.y + b.h; y++) rest.fill(0, y * w + b.x, y * w + b.x + b.w); };
  for (const b of text) clear(grow(b, 0, w, h));
  for (const r of solid) clear(grow(ruleBox(r), r.t / 2 + 2, w, h));
  return [...solid, ...scanRules(rest, w, h, [], true)];
}

function gridLines(rules: Rule[], w: number, h: number) {
  const tol = Math.max(2, Math.round(Math.min(w, h) * 0.01)), longest = (r: Rule) => Math.max(r.x1 - r.x0, r.y1 - r.y0);
  const cluster = (list: Rule[], at: (r: Rule) => number, side: number) => {
    const groups: Rule[][] = [];
    for (const r of [...list].sort((a, b) => at(a) - at(b))) {
      const g = groups[groups.length - 1];
      if (g && at(r) - at(g[g.length - 1]) <= tol) g.push(r); else groups.push([r]);
    }
    // a line of the table spans a good part of the page; a short underline or tick does not
    return groups.filter((g) => g.reduce((n, r) => n + longest(r), 0) >= side * 0.1);
  };
  return { tol, longest, across: cluster(rules.filter((r) => r.y0 === r.y1), (r) => r.y0, w), down: cluster(rules.filter((r) => r.x0 === r.x1), (r) => r.x0, h) };
}

/** A drawing has dozens of long strokes each way; a ruled table has many rows but few columns, or a dozen lines each way at most. */
export const isDrawingGrid = (rules: Rule[], w: number, h: number) => { const { across, down } = gridLines(rules, w, h); return across.length > 12 && down.length > 12; };

/**
 * Rules that make a table (three or more lines each way, found by clustering on y and x) become one straight grid across
 * the table's full extent; the slanted, split and dashed pieces inside it are dropped. Anything else is left alone.
 */
export function snapGrid(rules: Rule[], w: number, h: number): Rule[] {
  const { tol, longest, across, down } = gridLines(rules, w, h);
  // a drawing has dozens of long strokes each way; a table has a dozen lines at most, so snapping would invent rules
  if (across.length < 3 || down.length < 3 || across.length > 12 || down.length > 12) return rules;
  const med = (g: Rule[], at: (r: Rule) => number) => at([...g].sort((a, b) => at(a) - at(b))[g.length >> 1]);
  const ys = across.map((g) => med(g, (r) => r.y0)), xs = down.map((g) => med(g, (r) => r.x0));
  const area = { x0: Math.min(...across.flat().map((r) => r.x0)), x1: Math.max(...across.flat().map((r) => r.x1)), y0: Math.min(...down.flat().map((r) => r.y0)), y1: Math.max(...down.flat().map((r) => r.y1)) };
  const made = new Set([...across.flat(), ...down.flat()]);
  const keep = rules.filter((r) => !made.has(r) && !((r.dash || longest(r) < Math.min(w, h) * 0.1) && (r.x0 === r.x1 || r.y0 === r.y1) && r.x0 >= area.x0 - tol && r.x1 <= area.x1 + tol && r.y0 >= area.y0 - tol && r.y1 <= area.y1 + tol));
  const t = (g: Rule[]) => Math.max(1, ...g.filter((r) => !r.dash).map((r) => r.t));
  return [
    ...keep,
    ...across.map((g, i): Rule => ({ x0: area.x0, y0: ys[i], x1: area.x1, y1: ys[i], t: t(g) })),
    ...down.map((g, i): Rule => ({ x0: xs[i], y0: area.y0, x1: xs[i], y1: area.y1, t: t(g) })),
  ];
}

/**
 * A printed dashed rule is ink standing clearly off the paper round it; the soft shading of a fold, a crease or the
 * ragged edge of a scan binarizes into dash-like specks too, but sits at almost the paper's own tone. The comparison is
 * relative, so a pale printed line on tinted paper still counts as ink.
 */
export function printedDashes(faint: Uint8Array, rgba: ArrayLike<number>, w: number, h: number, rules: Rule[], contrast = 50): Rule[] {
  return rules.filter((r) => {
    if (!r.dash) return true;
    // tone histograms, not pixel lists: a slanted line's box can be most of the page
    const pad = Math.max(2, Math.round(r.t / 2)), ink = new Uint32Array(256), paper = new Uint32Array(256);
    let ni = 0, np = 0;
    const x0 = Math.max(0, Math.round(Math.min(r.x0, r.x1)) - 2 * pad), x1 = Math.min(w - 1, Math.round(Math.max(r.x0, r.x1)) + 2 * pad);
    const y0 = Math.max(0, Math.round(Math.min(r.y0, r.y1)) - 2 * pad), y1 = Math.min(h - 1, Math.round(Math.max(r.y0, r.y1)) + 2 * pad);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * w + x, l = Math.min(255, Math.max(0, Math.round(lumaAt(rgba, i * 4))));
      if (faint[i]) { ink[l]++; ni++; } else { paper[l]++; np++; }
    }
    if (!ni || !np) return true; // nothing to compare: leave it alone
    const median = (hist: Uint32Array, n: number) => { let s = 0; for (let v = 0; v < 256; v++) if ((s += hist[v]) > n >> 1) return v; return 255; };
    return median(paper, np) - median(ink, ni) >= contrast;
  });
}

/**
 * A line found inside the strip of junk along the sheet's edge is that edge's own texture (a fold, a shadow, the ragged
 * cut), not printed content: drop it there, the same way the marks themselves are only offered as junk.
 */
export function rulesOnEdge(rules: Rule[], edge: Box[], w = 0, h = 0): Rule[] {
  const inside = (b: Box) => edge.some((e) => {
    const w = Math.min(b.x + b.w, e.x + e.w) - Math.max(b.x, e.x), h = Math.min(b.y + b.h, e.y + e.h) - Math.max(b.y, e.y);
    return w > 0 && h > 0 && w * h >= 0.5 * b.w * b.h;
  });
  // a line that runs into the sheet's own crop border is that border's texture: printed content keeps a margin
  const runsOff = (b: Box) => (w > 0 && (b.x <= 2 || b.x + b.w >= w - 2)) || (h > 0 && (b.y <= 2 || b.y + b.h >= h - 2));
  return rules.filter((r) => { const b = r.from ?? ruleBox(r); return !inside(b) && !runsOff(b); });
}

const ruleBox = (r: Rule): Box => ({ x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 });

function scanRules(mask: Uint8Array, w: number, h: number, text: Box[], dashed: boolean): Rule[] {
  const out: Rule[] = [];
  for (const vertical of [false, true]) {
    const len = vertical ? h : w, lines = vertical ? w : h, min = minRun(len), gap = dashed ? Math.max(6, Math.round(len * 0.015)) : 0;
    type Seg = { a: number; b: number; lo: number; hi: number; area: number; sum: number; pieces: number; rows: number };
    const segs: Seg[] = [];
    let open: Seg[] = [];
    const ink = (i: number, j: number) => mask[vertical ? i * w + j : j * w + i];
    for (let j = 0; j < lines; j++) {
      open = open.filter((s) => j - s.hi <= 1);
      let start = -1, end = -1, count = 0, pieces = 0;
      for (let i = 0; i <= len; i++) {
        if (i < len && ink(i, j)) {
          if (start < 0) start = i;
          if (end !== i - 1 || !pieces) pieces++;
          end = i; count++;
          continue;
        }
        if (start < 0 || (i < len && i - end <= gap)) continue;
        const a = start, b = end, n = count, k = pieces;
        start = -1; end = -1; count = 0; pieces = 0;
        if (b - a + 1 < min || (dashed && k < 4) || text.some((t) => (vertical ? inside(t, j, a, j, b) : inside(t, a, j, b, j)))) continue;
        const s = open.find((s) => a <= s.b + 6 && b >= s.a - 6);
        if (s) { s.a = Math.min(s.a, a); s.b = Math.max(s.b, b); s.hi = j; s.area += n; s.sum += j * n; s.pieces += k; s.rows++; }
        else { const next = { a, b, lo: j, hi: j, area: n, sum: j * n, pieces: k, rows: 1 }; segs.push(next); open.push(next); }
      }
    }
    // area over length, so a slightly tilted hairline still counts as thin while a solid block does not
    const thick = (s: Seg) => s.area / (s.b - s.a + 1);
    const thin = segs.filter((s) => thick(s) <= 6 && s.hi - s.lo <= 14);
    for (const s of thin) {
      const t = thick(s), c = s.sum / s.area, span = s.b - s.a + 1;
      // a line has paper on both sides (another thin line, as in a double rule, is not in the way); the long middle of a
      // solid shape does not
      const side = (j: number) => {
        if (j < 0 || j >= lines || thin.some((o) => o !== s && j >= o.lo && j <= o.hi && o.a < s.b && o.b > s.a)) return 0;
        let n = 0;
        for (let i = s.a; i <= s.b; i++) n += ink(i, j);
        return n / span;
      };
      if (side(s.lo - 4) > 0.5 || side(s.hi + 4) > 0.5) continue;
      // along the page edge a thick run is the scanner's border, not part of the page
      if ((c < lines * 0.01 || c > lines * 0.99) && t > 3) continue;
      const rule: Rule = vertical ? { x0: c, y0: s.a, x1: c, y1: s.b + 1, t: Math.max(1, t) } : { x0: s.a, y0: c, x1: s.b + 1, y1: c, t: Math.max(1, t) };
      if (dashed) {
        const each = s.pieces / s.rows, filled = Math.min(1, s.area / s.rows / span);
        if (filled < 0.2) continue; // scattered specks
        if (filled < 0.9) rule.dash = [(span * filled) / each, (span * (1 - filled)) / each];
        rule.t = Math.max(1, Math.min(t / filled, s.hi - s.lo + 1));
        rule.from = vertical ? { x: s.lo - 1, y: s.a, w: s.hi - s.lo + 3, h: span } : { x: s.a, y: s.lo - 1, w: span, h: s.hi - s.lo + 3 }; // the original dashes, to keep
      }
      out.push(rule);
    }
  }
  return out;
}

/** Four solid lines whose ends meet make one rectangle, so it is drawn closed. */
export function joinBoxes(rules: Rule[]): { rules: Rule[]; boxes: (Box & { t: number; color?: Rgb })[] } {
  const used = new Set<Rule>(), boxes: (Box & { t: number; color?: Rgb })[] = [];
  const solid = rules.filter((r) => !r.dash), across = solid.filter((r) => r.y0 === r.y1).sort((a, b) => a.y0 - b.y0), down = solid.filter((r) => r.x0 === r.x1);
  for (const top of across) {
    if (used.has(top)) continue;
    const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(3, 1.5 * top.t);
    const side = (x: number) => down.find((r) => !used.has(r) && near(r.x0, x) && near(r.y0, top.y0));
    const left = side(top.x0), right = side(top.x1);
    if (!left || !right || left === right || !near(left.y1, right.y1)) continue;
    const bottom = across.find((r) => r !== top && !used.has(r) && near(r.y0, left.y1) && near(r.x0, top.x0) && near(r.x1, top.x1));
    if (!bottom) continue;
    for (const r of [top, bottom, left, right]) used.add(r);
    boxes.push({ x: left.x0, y: top.y0, w: right.x0 - left.x0, h: bottom.y0 - top.y0, t: top.t, color: top.color });
  }
  return { rules: rules.filter((r) => !used.has(r)), boxes };
}

const grow = (b: Box, p: number, w: number, h: number): Box => {
  const x = Math.max(0, Math.floor(b.x - p)), y = Math.max(0, Math.floor(b.y - p));
  return { x, y, w: Math.min(w, Math.ceil(b.x + b.w + p)) - x, h: Math.min(h, Math.ceil(b.y + b.h + p)) - y };
};
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const union = (boxes: Box[]): Box => {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};

/** Boxes around ink that is neither text nor a rule: logos, stamps, signatures, handwriting, pictures. */
/** `dots`: also box a small mark of at least 6 ink pixels (a dot, a speck), which is otherwise left out. */
export function findFigures(mask: Uint8Array, w: number, h: number, text: Box[], rules: Rule[] = [], dots = false): Box[] {
  const left = mask.slice();
  const lineBoxes = rules.map((r) => ({ x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 }));
  // a word's soft edge (a blurred photo, a faint scan) reaches past its box in proportion to its size: a fixed margin leaves slivers
  for (const b of [...text.map((t) => grow(t, Math.max(3, Math.round(0.2 * Math.min(t.w, t.h))), w, h)), ...lineBoxes.map((b, i) => grow(b, rules[i].t / 2 + 2, w, h))]) {
    for (let y = b.y; y < b.y + b.h; y++) left.fill(0, y * w + b.x, y * w + b.x + b.w);
  }
  const C = 8, gw = Math.ceil(w / C), gh = Math.ceil(h / C), cells = new Uint16Array(gw * gh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (left[y * w + x]) cells[((y / C) | 0) * gw + ((x / C) | 0)]++;
  const seen = new Uint8Array(gw * gh);
  let boxes: Box[] = [];
  for (let s = 0; s < cells.length; s++) {
    if (seen[s] || cells[s] < 2) continue; // a lone pixel is dust
    const stack = [s];
    let n = 0, ink = 0, x0 = gw, y0 = gh, x1 = 0, y1 = 0;
    seen[s] = 1;
    while (stack.length) {
      const c = stack.pop()!, cx = c % gw, cy = (c / gw) | 0;
      n++; ink += cells[c]; x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
      for (let y = Math.max(0, cy - 1); y <= Math.min(gh - 1, cy + 1); y++) for (let x = Math.max(0, cx - 1); x <= Math.min(gw - 1, cx + 1); x++) {
        const k = y * gw + x;
        if (!seen[k] && cells[k] >= 2) { seen[k] = 1; stack.push(k); }
      }
    }
    if (n >= 6) boxes.push(grow({ x: x0 * C, y: y0 * C, w: (x1 - x0 + 1) * C, h: (y1 - y0 + 1) * C }, 6, w, h));
    else if (dots && ink >= 6) boxes.push(grow({ x: x0 * C, y: y0 * C, w: (x1 - x0 + 1) * C, h: (y1 - y0 + 1) * C }, 2, w, h));
  }
  for (let merged = true; merged;) {
    merged = false;
    const next: Box[] = [];
    for (const b of boxes) {
      const i = next.findIndex((o) => overlap(o, b));
      if (i < 0) next.push(b); else { next[i] = union([next[i], b]); merged = true; }
    }
    boxes = next;
  }
  return boxes;
}

/** A fast run of straight, evenly spaced dashes or dots (even slanted a few degrees) becomes one axis-aligned rule: median line, first to last piece, one dash pattern. `covered` are the pieces it replaces. */
export function findDashRows(mask: Uint8Array, w: number, h: number, skip: Box[], rules: Rule[]): { rules: Rule[]; covered: Box[] } {
  const rest = mask.slice();
  const clear = (b: Box) => { for (let y = b.y; y < b.y + b.h; y++) rest.fill(0, y * w + b.x, y * w + b.x + b.w); };
  for (const b of skip) clear(grow(b, 0, w, h));
  for (const r of rules) clear(grow(ruleBox(r), r.t / 2 + 2, w, h));
  const seen = new Uint8Array(w * h), pieces: Box[] = [];
  for (let s = 0; s < rest.length; s++) {
    if (!rest[s] || seen[s]) continue;
    const stack = [s];
    let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
    seen[s] = 1;
    while (stack.length) {
      const k = stack.pop()!, x = k % w, y = (k / w) | 0;
      n++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) {
        const j = yy * w + xx;
        if (rest[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    const b = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
    if (n >= 3 && Math.min(b.w, b.h) <= 10 && Math.max(b.w, b.h) <= 80) pieces.push(b);
  }
  if (pieces.length > 4000) return { rules: [], covered: [] }; // a halftone or a drawing, not a page of dashed rules
  const out: Rule[] = [], covered: Box[] = [];
  for (const vertical of [false, true]) {
    // along = the rule's direction, across = its thickness
    const lo = (p: Box) => (vertical ? p.y : p.x), len = (p: Box) => (vertical ? p.h : p.w), thick = (p: Box) => (vertical ? p.w : p.h), mid = (p: Box) => (vertical ? p.x + p.w / 2 : p.y + p.h / 2);
    const chains: Box[][] = [], ends = new Map<number, Box[][]>(); // chains by where their last piece sits across the line
    const bucket = (c: Box[]) => Math.round(mid(c[c.length - 1]) / 4);
    for (const p of [...pieces].sort((a, b) => lo(a) - lo(b))) {
      let best: Box[] | undefined, at = Infinity;
      const k = Math.round(mid(p) / 4);
      // a piece joins a chain whose last piece is within 2.5 + 0.1 d across, d < 3 len + 12 along: at most 28 px, 7 buckets
      for (let j = k - 7; j <= k + 7; j++) for (const c of ends.get(j) ?? []) {
        const q = c[c.length - 1], d = lo(p) - lo(q);
        // a few degrees of slant is fine; a piece off the line is not
        if (d > 0 && d < 3 * Math.max(len(p), len(q)) + 12 && Math.abs(mid(p) - mid(q)) <= 2.5 + 0.1 * d && d < at) { best = c; at = d; }
      }
      if (best) { const from = ends.get(bucket(best))!; from.splice(from.indexOf(best), 1); best.push(p); } else chains.push(best = [p]);
      ends.set(bucket(best), [...(ends.get(bucket(best)) ?? []), best]);
    }
    for (const c of chains) {
      if (c.length < 5) continue;
      const pitches = c.slice(1).map((p, i) => lo(p) - lo(c[i])), pitch = median(pitches), on = median(c.map(len)), t = median(c.map(thick));
      if (t > 8 || pitches.filter((d) => Math.abs(d - pitch) <= 0.4 * pitch).length < 0.7 * pitches.length) continue;
      const a0 = lo(c[0]), a1 = lo(c[c.length - 1]) + len(c[c.length - 1]), at = median(c.map(mid)), off = pitch - on;
      out.push({ ...(vertical ? { x0: at, y0: a0, x1: at, y1: a1 } : { x0: a0, y0: at, x1: a1, y1: at }), t: Math.max(1, t), ...(off >= Math.max(1.5, 0.2 * on) && { dash: [on, off] as [number, number] }) });
      const pieces = c.map((p) => grow(p, 1, w, h));
      out[out.length - 1].from = union(pieces);
      covered.push(...pieces);
    }
  }
  // a drawing or a halftone is full of aligned specks; a page has a handful of dashed rules
  return out.length > 40 ? { rules: [], covered: [] } : { rules: out, covered };
}

/** Runs of hyphens, dashes or underscores the reader took for a word. */
const RULE_TEXT = /^[_\-–—]{3,}$/;
export const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;

/** Likely a speck of dust or ink, not text: one low-confidence punctuation mark, tiny, alone on its line. Only a suggestion. */
const isSpeck = (o: OcrWordPx, onLine: number) => onLine === 1 && o.conf < MIN_CONF && !/[\p{L}\p{N}]/u.test(o.text) && o.text.trim().length <= 2 && o.box.w <= 14 && o.box.h <= 14;

/** What a person decides for one item: keep the original pixels, remove it as dust, type what was read, or draw the rule. */
export type Choice = 'picture' | 'dust' | 'text' | 'rule';
export type ItemKind = 'word' | 'dust' | 'symbol' | 'image' | 'dot' | 'junk' | 'group' | 'edge' | 'rule' | 'drawing';
export type EditMap = Map<string, { text: string; confirmed: boolean; choice?: Choice; explicit?: boolean }>;
/** One thing on a page a person approves. `id` is `page-w`/`p`/`f`/`r` plus the index; `fallback` is the choice until they make one. `suggest` only suggests: nothing is removed until it is chosen. */
export interface PageItem { id: string; page: number; kind: ItemKind; box: Box; text: string; alts: string[]; options: Choice[]; fallback: Choice; suggest?: 'dust' | 'rule' }
const isDot = (b: Box) => Math.max(b.w, b.h) <= 40;

/** More small marks (or marks off the sheet) than this on one page are offered as one group, so a noisy scan cannot flood the list. */
const MAX_SMALL = 3;
const MAX_ITEMS = 300;
type Small = { id: string; box: Box };
/** Specks, dots and junk lines: the marks a person usually removes. */
function smallMarks(plan: { words: PlacedWord[]; patches: Patch[]; figures?: Box[] }, page: number): Small[] {
  return [
    ...plan.words.filter((w) => w.unsure && w.speck).map((w) => ({ id: `${page}-${w.id}`, box: w.box })),
    ...plan.patches.flatMap((p, i) => (p.kind === 'dot' || p.kind === 'junk' ? [{ id: `${page}-p${i}`, box: p as Box }] : [])),
    ...(plan.figures ?? []).flatMap((f, i) => (isDot(f) ? [{ id: `${page}-f${i}`, box: f }] : [])),
  ];
}
const isSliver = (w: PlacedWord) => !!w.unsure && !w.speck && (w.text.trim().length <= 2 || !/[\p{L}\p{N}]/u.test(w.text));
/** An unsure sliver (one or two characters, or punctuation only) beside a word on its line is judged with that word, not on its own: sliver id to that word. */
export function joinSlivers(words: PlacedWord[]): Map<number, PlacedWord> {
  const next = new Map<number, PlacedWord>();
  for (const w of words) {
    if (!isSliver(w)) continue;
    let best: PlacedWord | undefined, near = Infinity;
    for (const o of words) {
      if (o === w || o.line !== w.line || o.speck) continue;
      const gap = Math.max(o.box.x - (w.box.x + w.box.w), w.box.x - (o.box.x + o.box.w), 0);
      if (gap <= 0.8 * Math.max(o.box.h, w.box.h) && gap < near) { best = o; near = gap; }
    }
    if (best) next.set(w.id, best);
  }
  const joined = new Map<number, PlacedWord>();
  for (const w of words) {
    let to = next.get(w.id);
    for (let i = 0; to && next.has(to.id) && i < 5; i++) to = next.get(to.id); // a sliver beside a sliver follows it to a real word
    if (to && !next.has(to.id)) joined.set(w.id, to);
  }
  return joined;
}
const MAX_RULES = 1; // more rebuilt dashed lines than this on a page are one item, so a crease cannot fill the list
const ruleGroupId = (page: number) => `${page}-rg`;
const groupId = (page: number) => `${page}-g`;
const edgeId = (page: number) => `${page}-e`;

/** Everything on a page that is not plainly typed text: unsure words, kept marks, junk lines, pictures, small dots, rules rebuilt from dashes. A page kept as a picture lists nothing. */
export function pageItems(plan: PagePlan, page: number): PageItem[] {
  if (plan.drawing) return [];
  const items: PageItem[] = [];
  const joined = joinSlivers(plan.words);
  for (const w of plan.words) if (w.unsure && !joined.has(w.id)) items.push({ id: `${page}-${w.id}`, page, kind: w.speck ? 'dust' : 'word', box: w.box, text: w.text, alts: w.alts ?? [], options: ['text', 'picture', 'dust'], fallback: 'picture', ...(w.speck && { suggest: 'dust' as const }) });
  for (const [id, to] of joined) { // the item of the word a sliver joins covers the sliver too
    const it = items.find((i) => i.id === `${page}-${to.id}`);
    if (it) it.box = union([it.box, plan.words.find((w) => w.id === id)!.box]);
  }
  plan.patches.forEach((p, i) => items.push({ id: `${page}-p${i}`, page, kind: p.kind ?? 'symbol', box: p, text: p.read?.text ?? '', alts: [], options: p.read ? ['picture', 'dust', 'text'] : ['picture', 'dust'], fallback: 'picture', ...((p.kind === 'dot' || p.kind === 'junk') && { suggest: 'dust' as const }) }));
  plan.figures.forEach((f, i) => items.push({ id: `${page}-f${i}`, page, kind: isDot(f) ? 'dot' : 'image', box: f, text: '', alts: [], options: ['picture', 'dust'], fallback: 'picture', ...(isDot(f) && { suggest: 'dust' as const }) }));
  // a rule found or rebuilt from dashes: the scan's own pixels stay until the person picks the straight line
  const ruled = plan.rules.flatMap((r, i) => (r.from ? [{ id: `${page}-r${i}`, box: r.from }] : []));
  if (ruled.length > MAX_RULES) items.push({ id: ruleGroupId(page), page, kind: 'rule', box: union(ruled.map((r) => r.box)), text: `${ruled.length} dashed lines`, alts: [], options: ['rule', 'picture'], fallback: 'picture', suggest: 'rule' });
  else for (const r of ruled) items.push({ id: r.id, page, kind: 'rule', box: r.box, text: '', alts: [], options: ['rule', 'picture'], fallback: 'picture', suggest: 'rule' });
  const edge = plan.edge?.length ? { box: union(plan.edge), n: plan.edge.length } : undefined;
  const small = smallMarks(plan, page);
  // small marks and marks off the sheet are one decision (dust), so one group holds both
  if (small.length + (edge?.n ?? 0) <= MAX_SMALL) {
    if (edge) items.unshift({ id: edgeId(page), page, kind: 'edge', box: edge.box, text: `${edge.n} edge marks`, alts: [], options: ['picture', 'dust'], fallback: 'picture', suggest: 'dust' });
    return items;
  }
  const ids = new Set(small.map((m) => m.id));
  return [{ id: groupId(page), page, kind: 'group', box: union([...small.map((m) => m.box), ...(plan.edge ?? [])]), text: `${small.length + (edge?.n ?? 0)} small marks`, alts: [], options: ['picture', 'dust'], fallback: 'picture', suggest: 'dust' }, ...items.filter((it) => !ids.has(it.id))];
}
/** The choice that 'Confirm all' applies: one the person set themselves (explicit) always wins, else the item's suggestion (remove dust, straight line), else what stays by default. Unsure words, symbols, pictures and drawings carry no suggestion, so they stay pictures. */
export const confirmChoice = (it: Pick<PageItem, 'id' | 'fallback' | 'kind' | 'suggest'>, edits: EditMap): Choice => {
  const e = edits.get(it.id);
  return e?.explicit && e.choice ? e.choice : it.suggest ?? it.fallback;
};
/** One line saying what 'Confirm all suggestions' will do, from the items that would change and those kept as pictures. */
export function confirmSummary(items: Pick<PageItem, 'id' | 'fallback' | 'kind' | 'suggest'>[], edits: EditMap): string {
  const n = (kinds: ItemKind[], c: Choice) => items.filter((i) => kinds.includes(i.kind) && confirmChoice(i, edits) === c).length;
  const part = (count: number, one: string, many = `${one}s`) => (count ? [`${count} ${count > 1 ? many : one}`] : []);
  const does = [
    ...part(n(['edge'], 'dust'), 'edge strip'), ...part(n(['dust', 'dot'], 'dust'), 'likely speck'), ...part(n(['junk'], 'dust'), 'junk line'), ...part(n(['group'], 'dust'), 'group of small marks', 'groups of small marks'),
  ];
  const lines = n(['rule'], 'rule'), unsure = n(['word'], 'picture'), pics = items.filter((i) => ['symbol', 'image', 'drawing'].includes(i.kind) && confirmChoice(i, edits) === 'picture').length;
  const out = [does.length ? `removes ${does.join(', ')}` : '', ...(lines ? [`straightens ${lines} dashed line${lines > 1 ? 's' : ''}`] : [])].filter(Boolean).join(', ');
  const keeps = [...part(unsure, 'unsure word'), ...part(pics, 'symbol or picture', 'symbols or pictures')].join(' and ');
  return [out, keeps && `keeps ${keeps} as pictures`].filter(Boolean).join('; ') || 'keeps everything as it is';
}
export const itemChoice = (it: Pick<PageItem, 'id' | 'fallback'>, edits: EditMap) => edits.get(it.id)?.choice ?? it.fallback;

/** The plan after the person's choices. Nothing is removed unless they chose dust: a suggestion alone keeps the original pixels. `extra` are kept marks they chose to type. */
/**
 * A line with no sure word: everything on it stays a picture, so there is no typed text for its pictures to line up with,
 * and moving them with the layout only carries them off their place (onto a box rule, over the next line).
 */
const unsureLine = (words: PlacedWord[], line: number) => words.every((w) => w.line !== line || w.unsure);

export function applyEdits(plan: { words: PlacedWord[]; patches: Patch[]; figures?: Box[]; rules?: Rule[]; edge?: Box[]; layout?: PagePlan['layout'] }, edits: EditMap, page: number, hasGlyphs: (t: string) => boolean) {
  const words: (PlacedWord & { checked: boolean })[] = [], patches: Patch[] = [], dust: { box: Box }[] = [], extra: NonNullable<Patch['read']>[] = [], figures: Box[] = [], rules: Rule[] = [];
  const smallIds = smallMarks(plan as { words: PlacedWord[]; patches: Patch[]; figures?: Box[] }, page).map((m) => m.id);
  const members = new Set([...smallIds, ...(plan.edge?.length ? [edgeId(page)] : [])]), grouped = smallIds.length + (plan.edge?.length ? 1 : 0) > MAX_SMALL;
  const get = (id: string) => edits.get(grouped && members.has(id) ? groupId(page) : id);
  /** How far the layout moved this word's line: typed text and planned patches already follow it, and so must a kept word. */
  const shift = (w?: PlacedWord) => {
    if (w?.line !== undefined && unsureLine(plan.words, w.line)) return undefined;
    const at = w?.line === undefined ? undefined : plan.layout?.lines.find((l) => l.src === w.line);
    return at && w?.baseY !== undefined ? at.baseline - w.baseY : undefined;
  };
  const kept = (b: Box, w?: PlacedWord) => {
    const dy = shift(w);
    patches.push({ x: Math.max(0, b.x - 2), y: Math.max(0, b.y - 2), w: b.w + 4, h: b.h + 4, ...(w?.baseY !== undefined && { base: w.baseY }), ...(w?.line !== undefined && { line: w.line }), ...(w?.at !== undefined && { at: w.at }), ...(dy !== undefined && { dy }) });
  };
  const joined = joinSlivers(plan.words);
  for (const w of plan.words) {
    const key = joined.get(w.id) ?? w, edit = w.unsure ? get(`${page}-${key.id}`) : undefined, text = edit && key === w ? edit.text.trim() : w.text, choice = edit?.confirmed ? (edit.choice ?? 'text') : edit?.choice === 'dust' ? 'dust' : 'picture'; // nothing unsure is typed until a person confirms it
    if (w.unsure && choice === 'dust') dust.push(w);
    else if (w.unsure && choice === 'picture') kept(w.box, w);
    else if (text && hasGlyphs(text)) words.push({ ...w, text, checked: !w.unsure || !!edit?.confirmed });
    else kept(w.box, w);
  }
  // a picture under a word that is now typed would print the same ink twice and leave a blank gap: the typed word replaces it
  const typed = words.map((w) => w.box), underTyped = (b: Box) => typed.some((t) => {
    const w = Math.min(b.x + b.w, t.x + t.w) - Math.max(b.x, t.x), h = Math.min(b.y + b.h, t.y + t.h) - Math.max(b.y, t.y);
    return w > 0 && h > 0 && w * h >= 0.5 * b.w * b.h;
  });
  plan.patches.forEach((p, i) => {
    const edit = get(`${page}-p${i}`), text = (edit?.text ?? p.read?.text ?? '').trim();
    if (edit?.choice === 'dust') dust.push({ box: p });
    else if (edit?.choice === 'text' && p.read && text && hasGlyphs(text)) extra.push({ ...p.read, text, baseY: p.read.baseY + (p.dy ?? 0) });
    else if (!underTyped(p)) patches.push(p);
  });
  (plan.figures ?? []).forEach((f, i) => { if (get(`${page}-f${i}`)?.choice === 'dust') dust.push({ box: f }); else figures.push(f); });
  const many = (plan.rules ?? []).filter((r) => r.from).length > MAX_RULES;
  (plan.rules ?? []).forEach((r, i) => {
    if (r.from && edits.get(many ? ruleGroupId(page) : `${page}-r${i}`)?.choice !== 'rule') kept(r.from);
    else rules.push(r);
  });
  // marks off the sheet or along its edge stay as pictures unless a person removes them
  for (const b of plan.edge ?? []) { if (get(edgeId(page))?.choice === 'dust') dust.push({ box: b }); else kept(b); }
  return { words, patches, dust, extra, figures, rules };
}

/** Where the tool changed the page, for the preview only: typed text, rebuilt rules, removed marks, and the whole page when it is kept as a picture. */
export type Mark = { kind: 'text' | 'rule' | 'removed' | 'drawing'; box: Box };
export function changeMarks(plan: PagePlan & { w: number; h: number }, applied: { words: PlacedWord[]; dust: { box: Box }[]; rules: Rule[] }): Mark[] {
  if (plan.drawing) return [{ kind: 'drawing', box: { x: 0, y: 0, w: plan.w, h: plan.h } }];
  const marks: Mark[] = [], lines = new Map<number, Box[]>();
  for (const w of applied.words) lines.set(w.line, [...(lines.get(w.line) ?? []), w.box]);
  for (const boxes of lines.values()) marks.push({ kind: 'text', box: union(boxes) });
  for (const r of applied.rules) marks.push({ kind: 'rule', box: { x: Math.min(r.x0, r.x1) - r.t, y: Math.min(r.y0, r.y1) - r.t, w: Math.abs(r.x1 - r.x0) + 2 * r.t, h: Math.abs(r.y1 - r.y0) + 2 * r.t } });
  for (const d of applied.dust) marks.push({ kind: 'removed', box: d.box });
  return marks;
}

/** A page of line art and labels, not of text: retyping its labels gives ghosts and stray words, so it is kept as a cleaned picture. */
function looksLikeDrawing(plan: PagePlan, mask: Uint8Array, sheet: Uint8Array, w: number, h: number, read: number, grid: boolean, prose = 0) {
  if (grid) return true;
  if (plan.rules.length > 40) return false; // a long ruled table or form: its few words are still text
  // a low-resolution letter reads many words as unsure, but they still run in lines; a drawing's labels are short
  if (prose >= 8) return false;
  const gw = Math.floor(w / CELL);
  // ruled lines are the page's structure, not a drawing: they do not count as ink outside the words
  mask = mask.slice();
  for (const r of plan.rules) { const b = grow(ruleBox(r), r.t / 2 + 2, w, h); for (let y = b.y; y < b.y + b.h; y++) mask.fill(0, y * w + b.x, y * w + b.x + b.w); }
  let ink = 0, inWords = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x] && sheet[Math.min(gw - 1, (x / CELL) | 0) + ((y / CELL) | 0) * gw]) ink++;
  for (const { box, unsure } of plan.words) {
    if (unsure) continue;
    for (let y = Math.max(0, box.y - 2); y < Math.min(h, box.y + box.h + 2); y++) for (let x = Math.max(0, box.x - 2); x < Math.min(w, box.x + box.w + 2); x++) inWords += mask[y * w + x];
  }
  const doubtful = plan.patches.filter((p) => p.kind !== 'junk').length + plan.words.filter((o) => o.unsure).length;
  return (ink > 0 && inWords < 0.5 * ink) || (read > 0 && read < 80 && doubtful / read > 0.35);
}

export function planPage(lines: OcrLinePx[], mask: Uint8Array, rgba: ArrayLike<number>, w: number, h: number, hasGlyphs: (text: string) => boolean, unitWidth: (text: string, bold?: boolean) => number, faint = mask, keepUnsure = false, ruleMask = mask): PagePlan {
  const plan: PagePlan = { words: [], patches: [], rules: [], figures: [], boxes: [], layout: { lines: [], tabs: [], blocks: [], sizes: [] } };
  let read = 0; // words that count toward the page
  const typedLines: OcrLinePx[] = [], bases: number[] = []; // bases: OCR baseline of each typed line
  const text: Box[] = [], typedRules: Rule[] = [], edge: Box[] = [];
  lines = splitColumns(dropRepeats(lines));
  const pageH = median(lines.flatMap((l) => l.words.map((o) => o.box.h)));
  const lost = lostDecimals(lines);
  const sheet = paperMask({ data: rgba, width: w, height: h }), onSheet = (b: Box) => onPaper(sheet, w, h, b) >= 0.5;
  // a short, thin mark well outside the text block and in the outer 5% of the page is the scanner's edge shadow read as
  // "1" or "|" (alone, or joined onto a line across the margin): offered as an edge mark, never typed. A wide mark there
  // (a dotted leader by a signature) is left alone. The block's sides come from longer words on lines of two or more,
  // so the marks themselves cannot widen it.
  const short = (o: OcrWordPx) => o.text.trim().length <= 2;
  const body = lines.filter((l) => l.words.filter((o) => o.text.trim()).length >= 2).flatMap((l) => l.words.filter((o) => !short(o)).map((o) => o.box));
  const textL = Math.min(...body.map((b) => b.x)), textR = Math.max(...body.map((b) => b.x + b.w)), strip = 0.05 * w;
  const inMargin = (o: OcrWordPx) => body.length > 0 && short(o) && o.box.w <= 0.6 * o.box.h
    && ((o.box.x > textR + 2 * pageH && o.box.x + o.box.w > w - strip) || (o.box.x + o.box.w < textL - 2 * pageH && o.box.x < strip));
  for (const line of lines) {
    // a long "|" or "___" word is a ruled line the OCR read as text: leave it to the rule finder
    // words off the sheet (desk, or a dark band the paper mask drops) would be typed over a blank page: leave them out
    // typed hyphens or underscores are a rule: drawn across the word's box, dashed for hyphens, solid for the rest
    const ruled = line.words.filter((o) => RULE_TEXT.test(o.text.trim()) && o.box.w >= 3 * o.box.h && onSheet(o.box));
    for (const o of ruled) {
      const n = o.text.trim().length, hyphens = !/_/.test(o.text), pitch = o.box.w / n, cy = o.box.y + o.box.h / 2, t = Math.max(1, Math.min(6, o.box.h));
      typedRules.push({ x0: o.box.x, y0: cy, x1: o.box.x + o.box.w, y1: cy, t, from: o.box, ...(hyphens && pitch >= 2 && { dash: [0.6 * pitch, 0.4 * pitch] as [number, number] }) });
      text.push(o.box);
    }
    edge.push(...line.words.filter((o) => !ruled.includes(o) && o.text.trim() && !onSheet(o.box)).map((o) => grow(o.box, 0, w, h)));
    // the edge item owns a margin mark's pixels: listed as text too, so the figure finder does not keep its ink a second time
    const margin = line.words.filter((o) => !ruled.includes(o) && o.text.trim() && onSheet(o.box) && inMargin(o)).map((o) => grow(o.box, 0, w, h));
    edge.push(...margin);
    text.push(...margin);
    const words = line.words.filter((o) => !ruled.includes(o) && o.text.trim() && onSheet(o.box) && !inMargin(o) && !(/^[|_\-–—=]+$/.test(o.text) && Math.max(o.box.w, o.box.h) >= minRun(Math.min(w, h))))
      .map((o) => ({ ...o, box: grow(o.box, 0, w, h), ...(lost.has(o) && { conf: Math.min(o.conf, MIN_CONF_DIGITS - 1) }) }));
    if (!words.length) continue;
    // a box never runs into the next word on its line: the reader sometimes boxes "Net" over "Net 10 EOM", and a typed
    // word's box is blanked out of every picture, so the kept "10" beside it would vanish
    for (const o of words) {
      const next = words.filter((n) => n !== o && n.box.x > o.box.x).reduce<OcrWordPx | undefined>((a, n) => (!a || n.box.x < a.box.x ? n : a), undefined);
      if (next && o.box.x + o.box.w > next.box.x) o.box = { ...o.box, w: Math.max(1, next.box.x - o.box.x - 1) };
    }
    read += words.length;
    const medianH = median(words.map((o) => o.box.h)), firstPatch = plan.patches.length;
    // a short reading far narrower than its letters need at this line's size is a mark read as text (":" read as "H")
    const narrow = (o: OcrWordPx) => o.text.trim().length <= 3 && !/[1Iiljtf|!.,:;'"()\[\]]/.test(o.text) && o.box.w < 0.4 * unitWidth(o.text.trim()) * (line.rowHeight / ROW_TO_SIZE);
    // digits are near equal width in every face: a number far narrower than its digits need has a digit too many ("101" for "10")
    const fit = lineSize(line.rowHeight, words, unitWidth);
    // a number of only 1s is exempt: a "1" inks far less than its advance, so quantity 1 would always look cramped
    const cramped = (o: OcrWordPx) => /^\p{Sc}?\d[\d.,]*$/u.test(o.text.trim()) && /[02-9]/.test(o.text) && o.box.w < 0.7 * unitWidth(o.text.trim()) * fit;
    const shaky = words.map((o) => keepAsPixels(o, hasGlyphs(o.text), medianH) || narrow(o) || cramped(o));
    // pictures either way: no letters in our fonts, far taller than the line, or nothing readable (handwriting, stamps,
    // stray marks). keepUnsure also keeps everything below the confidence bar.
    const kept = words.map((o, i) => (keepUnsure ? shaky[i]
      : !hasGlyphs(o.text) || o.box.h > 2.5 * medianH || (o.conf < 30 && !o.agreed) || (o.conf < 60 && !/[\p{L}\p{N}]/u.test(o.text))
        // against the page's usual word: a signature read as one big letter, specks and dashes read as words
        || (shaky[i] && (o.box.h > 2.5 * pageH || /^\|+$/.test(o.text) || (/[\p{L}\p{N}]/u.test(o.text) && o.box.h < 0.6 * pageH)))));
    text.push(...words.map((o) => o.box));
    // pixels are the only copy of a kept word: text hidden under it would survive a cover in Edit PDF
    // a box that spans two rows is clipped to this line's band, or it would carry the next row's ink along with the line
    const { x0, y0, x1, y1 } = line.baseline, slope = x1 === x0 ? 0 : (y1 - y0) / (x1 - x0), row = line.rowHeight;
    const patch = (box: Box, clipped = false, o?: OcrWordPx) => {
      const g = grow(box, 2, w, h);
      // the padding must not take the edge of a neighbouring word: once that word is typed elsewhere, its sliver would show as a "|"
      for (const n of words) {
        if (n.box === box || n.box.y > g.y + g.h || n.box.y + n.box.h < g.y) continue;
        if (n.box.x >= box.x + box.w && n.box.x < g.x + g.w) g.w = n.box.x - g.x;
        if (n.box.x + n.box.w <= box.x && n.box.x + n.box.w > g.x) { g.w -= n.box.x + n.box.w - g.x; g.x = n.box.x + n.box.w; }
      }
      const base = y0 + slope * (g.x + g.w / 2 - x0), top = base - 1.1 * row, bottom = top + 1.45 * row;
      const kind = o && Math.max(box.w, box.h) <= 14 && !/[\p{L}\p{N}]/u.test(o.text) ? 'dot' as const : 'symbol' as const;
      const read = o && o.text.trim() && hasGlyphs(o.text) ? { text: o.text, box: o.box, baseY: y0 + slope * (o.box.x + o.box.w / 2 - x0), size: lineSize(row, [o], unitWidth), bold: !!o.bold, color: inkColor(rgba, mask, w, o.box) } : undefined;
      if (clipped && g.h > 1.5 * row && bottom > Math.max(g.y, top)) { const y = Math.max(g.y, top); plan.patches.push({ ...g, y, h: Math.min(g.y + g.h, bottom) - y, line: typedLines.length, base, kind, read }); }
      else plan.patches.push({ ...g, line: typedLines.length, base, kind, read });
    };
    const sure = words.filter((_, i) => !kept[i] && !shaky[i]);
    // scanner-edge junk: no word to trust and mostly unreadable or tiny. One item to approve; the pixels stay until removed.
    if (words.length >= 3 && !sure.length && words.filter((o) => o.conf < 30 || o.box.h < 0.6 * pageH).length >= 0.6 * words.length) {
      const box = union(words.map((o) => o.box)), g = grow(box, 2, w, h), text = words.map((o) => o.text).join(' ');
      plan.patches.push({ ...g, kind: 'junk', read: hasGlyphs(text) ? { text, box, baseY: y0 + slope * (box.x + box.w / 2 - x0), size: lineSize(row, words, unitWidth), bold: false, color: inkColor(rgba, mask, w, box) } : undefined });
      continue;
    }
    if (keepUnsure && kept.filter(Boolean).length > words.length / 2) { patch(union(words.map((o) => o.box))); continue; }
    const size = lineSize(line.rowHeight, sure.length ? sure : words.filter((_, i) => !kept[i]), unitWidth);
    // words stay single here; the layout groups them into segments, and the writer joins each segment into one run
    const typed: OcrWordPx[] = [];
    words.forEach((o, i) => {
      if (kept[i]) {
        patch(o.box, sure.length > 0, o);
        // only the clipped crop is kept, so ink of the same mark outside it (a ring around a star) is still found as a figure
        text[text.indexOf(o.box)] = plan.patches[plan.patches.length - 1];
        return;
      }
      // a baseline never sits below the word's own box: the reader may put a heading far across the page ("INVOICE") on the
      // line of a bigger word ("NORTHWIND"), whose baseline would drop it onto the rule below it
      const baseY = Math.min(y0 + slope * (o.box.x + o.box.w / 2 - x0), o.box.y + o.box.h);
      plan.words.push({ id: plan.words.length, line: typedLines.length, at: typed.length, text: o.text, box: o.box, baseY, size, bold: !!o.bold, color: inkColor(rgba, mask, w, o.box), ...(shaky[i] && { unsure: true, alts: o.alts ?? [], ...(isSpeck(o, words.length) && { speck: true }) }) });
      typed.push({ ...o, box: { ...o.box, y: baseY - o.box.h } }); // the layout reads a baseline from the word bottoms: use the OCR baseline, not descenders
    });
    if (typed.length) { typedLines.push({ words: typed, baseline: line.baseline, rowHeight: size * ROW_TO_SIZE, para: line.para }); bases.push(median(typed.map((o) => o.box.y + o.box.h))); }
    else for (const p of plan.patches.slice(firstPatch)) delete p.line; // no typed line to move with
  }
  plan.layout = layoutPage(typedLines, { pageW: w, para: typedLines.map((l) => l.para!) });
  // a patch moves with its line: the layout may have pushed the line apart from its neighbours or onto its block's pitch.
  // It must sit in the line's own span: a patch far left of it (a leader beside a signature) belongs to that signature, not to a line of words further right
  const onSpan = (b: Box, l: { x0: number; x1: number; size: number }) => b.x < l.x1 + 2 * l.size && b.x + b.w > l.x0 - 2 * l.size;
  for (const p of plan.patches) {
    const at = p.line === undefined ? undefined : plan.layout.lines.find((l) => l.src === p.line);
    if (at && onSpan(p, at) && !unsureLine(plan.words, p.line!)) p.dy = at.baseline - (p.base ?? bases[p.line!]); // from the line's own height at the patch: a tilted line is straightened under it
  }
  const found = findRules(ruleMask, w, h, text), dashed = findDashRows(ruleMask, w, h, text, found);
  const onSheetRules = [...found, ...dashed.rules, ...typedRules].filter((r) => onSheet({ x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 }));
  plan.rules = snapGrid(printedDashes(faint, rgba, w, h, onSheetRules), w, h).map((r) => {
    const c = inkColor(rgba, mask, w, grow({ x: r.x0, y: r.y0, w: r.x1 - r.x0, h: r.y1 - r.y0 }, r.t / 2, w, h));
    // a dashed rule is sampled from faint, blended pieces: draw it in the text ink, not lavender
    return { ...r, color: r.dash && lumaAt(c, 0) > 110 && Math.max(...c) - Math.min(...c) < 40 ? ([28, 30, 34] as Rgb) : c };
  });
  // a rule straightened off its slanted ink (a photo's table lines) samples paper, and would be drawn white or near white:
  // it takes the colour of the page's other rules, or the text ink
  const pale = (c?: Rgb) => !!c && lumaAt(c, 0) > 140 && Math.max(...c) - Math.min(...c) < 40;
  const inked = plan.rules.filter((r) => !pale(r.color)).map((r) => r.color!);
  const usual = inked.length ? inked.sort((a, b) => lumaAt(a, 0) - lumaAt(b, 0))[inked.length >> 1] : ([28, 30, 34] as Rgb);
  for (const r of plan.rules) if (pale(r.color)) r.color = usual;
  // fainter marks still belong on the page; the pieces of a dashed rule are drawn as that rule
  const left = faint.slice();
  for (const b of dashed.covered) for (let y = b.y; y < b.y + b.h; y++) left.fill(0, y * w + b.x, y * w + b.x + b.w);
  const inner = (b: Box) => onSheet(b) && onPaper(sheet, w, h, grow(b, 2 * CELL, w, h)) >= 0.9; // not the strip along the sheet's edge
  const figures = findFigures(left, w, h, text, plan.rules, true);
  plan.figures = figures.filter(inner);
  edge.push(...figures.filter((b) => !inner(b)), ...plan.patches.filter((b) => !onSheet(b)));
  plan.patches = plan.patches.filter(onSheet);
  if (edge.length) plan.edge = edge;
  plan.rules = rulesOnEdge(plan.rules, plan.edge ?? [], w, h); // the sheet's own edge texture is not a ruled line
  const prose = lines.filter((l) => l.words.filter((o) => /[\p{L}\p{N}]{2,}/u.test(o.text)).length >= 4).length;
  plan.drawing = looksLikeDrawing(plan, mask, sheet, w, h, read, isDrawingGrid(found.concat(dashed.rules), w, h), prose);
  Object.assign(plan, joinBoxes(plan.rules));
  // a rule or box side between two words splits them into columns typed at their own places (table cells, box insides)
  const upright = plan.rules.filter((r) => !r.dash && Math.abs(r.x1 - r.x0) < 0.2 * Math.abs(r.y1 - r.y0)).map((r) => ({ x: (r.x0 + r.x1) / 2, y0: Math.min(r.y0, r.y1), y1: Math.max(r.y0, r.y1) }));
  plan.layout = cutAtWalls(plan.layout, typedLines, [...upright, ...plan.boxes.flatMap((b) => [{ x: b.x, y0: b.y, y1: b.y + b.h }, { x: b.x + b.w, y0: b.y, y1: b.y + b.h }])]);
  if (pageItems(plan, 0).length > MAX_ITEMS) plan.drawing = true; // a noisy scan is kept whole, not listed in thousands
  return plan;
}

