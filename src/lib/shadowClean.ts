// Remove shadows, uneven light, fingers and hands from a photo of a page (pure RGBA buffers, no DOM). tests/shadowClean.test.ts
import { gauss, type Img } from './filters.ts';

export interface CleanOpts {
  /** 0..1, how far the paper is pulled to flat white (default 0.85: conservative, keeps a hint of the real paper). */
  amount?: number;
  /** Flatten shadows and uneven light. */
  shadows?: boolean;
  /** Paint out skin-coloured blobs that enter from the page edge. */
  hands?: boolean;
}

/** A rectangle in image pixels. */
export interface Box { x: number; y: number; w: number; h: number }
/** One removed hand region. `text` = it sat on rows of text that continue beside it, so words were probably covered; `lines` are those rows (y, height) in image pixels. */
export interface HandRegion { box: Box; text: boolean; lines: { y: number; h: number }[] }
export interface CleanResult { img: Img; regions: HandRegion[]; /** Bounding box of the strongest shadow that was flattened. */ shadow?: Box }

const MAX_PIXELS = 40e6; // a 40 MP RGBA copy is 160 MB; beyond that the tab would run out of memory
const WORK = 240; // longest side of the working copy: paper light and hands are low-frequency
const R = 6; // closing radius at working size: ink and strokes thinner than ~2R px vanish, shading survives

/** Box-averaged copy of `src` at working size, one float plane per channel. */
function shrink({ data, width: w, height: h }: Img) {
  const k = Math.max(1, Math.max(w, h) / WORK), sw = Math.max(1, Math.round(w / k)), sh = Math.max(1, Math.round(h / k));
  const planes = [0, 1, 2].map(() => new Float32Array(sw * sh));
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const x0 = Math.floor((x * w) / sw), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / sw)), y0 = Math.floor((y * h) / sh), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / sh));
    const s = [0, 0, 0];
    for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) for (let c = 0; c < 3; c++) s[c] += data[(j * w + i) * 4 + c];
    const n = (x1 - x0) * (y1 - y0);
    for (let c = 0; c < 3; c++) planes[c][y * sw + x] = s[c] / n;
  }
  return { planes, sw, sh };
}

/** Separable square max (or min) filter of radius r. */
function morph(p: Float32Array, w: number, h: number, r: number, max: boolean) {
  const pick = max ? Math.max : Math.min, t = new Float32Array(p.length), o = new Float32Array(p.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = p[y * w + x];
    for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i++) v = pick(v, p[y * w + i]);
    t[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = t[y * w + x];
    for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j++) v = pick(v, t[j * w + x]);
    o[y * w + x] = v;
  }
  return o;
}

const dilate = (m: Uint8Array, w: number, h: number, r: number) => Uint8Array.from(morph(Float32Array.from(m), w, h, r, true));

/** Skin tone in YCbCr plus a warm-hue check: white and cream paper has Cr below the range, so it never matches. */
function isSkin(r: number, g: number, b: number) {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b, y = 0.299 * r + 0.587 * g + 0.114 * b;
  return y > 45 && cb >= 77 && cb <= 127 && cr >= 134 && cr <= 173 && r > g && r - b > 25;
}

/**
 * Skin blobs that look like a finger or hand: touching the page edge (a hand holds the page there) and under a third of
 * the page, or a large irregular shape lying on the paper. A compact blob in the middle is a printed photo and stays.
 */
function findHands(planes: Float32Array[], w: number, h: number) {
  const skin = new Uint8Array(w * h);
  for (let i = 0; i < skin.length; i++) skin[i] = isSkin(planes[0][i], planes[1][i], planes[2][i]) ? 1 : 0;
  const join = dilate(skin, w, h, 1), seen = new Uint8Array(w * h), out = new Uint8Array(w * h), stack: number[] = [];
  for (let s = 0; s < join.length; s++) {
    if (!join[s] || seen[s]) continue;
    const px: number[] = [];
    let x0 = w, y0 = h, x1 = 0, y1 = 0, edge = false, solid = 0;
    seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i - x) / w;
      px.push(i); solid += skin[i];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      if (x < 2 || y < 2 || x > w - 3 || y > h - 3) edge = true;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && join[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
    }
    const share = solid / (w * h), fill = px.length / ((x1 - x0 + 1) * (y1 - y0 + 1));
    if ((edge && share >= 0.004 && share <= 0.35) || (!edge && share >= 0.01 && share <= 0.35 && fill < 0.6)) for (const i of px) out[i] = 1;
  }
  return out;
}

/** Fill `mask` pixels of each plane from the pixels around them, by relaxing towards the average of the four neighbours. */
function diffuse(planes: Float32Array[], mask: Uint8Array, w: number, h: number) {
  const idx: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) idx.push(i);
  if (!idx.length || idx.length === mask.length) return;
  for (const p of planes) {
    let s = 0;
    for (let i = 0; i < p.length; i++) if (!mask[i]) s += p[i];
    const mean = s / (p.length - idx.length);
    for (const i of idx) p[i] = mean;
    for (let it = 0; it < 2 * Math.max(w, h); it++) for (const i of idx) {
      const x = i % w;
      let a = 0, n = 0;
      if (x > 0) { a += p[i - 1]; n++; } if (x < w - 1) { a += p[i + 1]; n++; }
      if (i >= w) { a += p[i - w]; n++; } if (i < p.length - w) { a += p[i + w]; n++; }
      p[i] = a / n;
    }
  }
}

/** Bilinear sample of a working-size plane at full-resolution pixel (x, y). */
function sample(p: Float32Array, sw: number, sh: number, x: number, y: number, w: number, h: number) {
  const fx = Math.min(sw - 1, Math.max(0, ((x + 0.5) * sw) / w - 0.5)), fy = Math.min(sh - 1, Math.max(0, ((y + 0.5) * sh) / h - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), ax = fx - x0, ay = fy - y0;
  return (p[y0 * sw + x0] * (1 - ax) + p[y0 * sw + x1] * ax) * (1 - ay) + (p[y1 * sw + x0] * (1 - ax) + p[y1 * sw + x1] * ax) * ay;
}

/** Connected blobs of a 0/1 mask as bounding boxes in mask coordinates. */
function blobs(mask: Uint8Array, w: number, h: number) {
  const seen = new Uint8Array(mask.length), out: { x0: number; y0: number; x1: number; y1: number }[] = [], stack: number[] = [];
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || seen[s]) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    seen[s] = 1; stack.push(s);
    while (stack.length) {
      const i = stack.pop()!, x = i % w, y = (i - x) / w;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) if (j >= 0 && mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
    }
    out.push({ x0, y0, x1, y1 });
  }
  return out;
}

/** Rows of ink (y, height) in the columns [xa, xb) of `src` between ya and yb: a row counts when 2% of the strip (ascender and descender tips are thin) is clearly darker than its paper. */
function inkRows({ data, width: w }: Img, xa: number, xb: number, ya: number, yb: number) {
  const lum = (x: number, y: number) => { const o = (y * w + x) * 4; return 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]; };
  const all: number[] = [];
  for (let y = ya; y < yb; y += 2) for (let x = xa; x < xb; x += 2) all.push(lum(x, y));
  const cut = all.sort((a, b) => a - b)[Math.floor(all.length * 0.9)] * 0.6, gap = Math.max(4, Math.round(w / 120)), rows: { y: number; h: number }[] = [];
  let start = -1, last = -1;
  const close = () => { if (start >= 0 && last - start >= 2) rows.push({ y: start, h: last - start + 1 }); start = -1; };
  for (let y = ya; y < yb; y++) {
    let n = 0;
    for (let x = xa; x < xb; x++) if (lum(x, y) < cut) n++;
    if (n >= 0.02 * (xb - xa)) { if (start < 0) start = y; else if (y - last > gap) { close(); start = y; } last = y; }
  }
  close();
  return rows;
}

/** Text rows that pass beside a removed region: seen in the strips left and right of it (both, when the page has room for both). */
function textRows(src: Img, b: Box) {
  const { width: w, height: h } = src, m = Math.max(24, Math.round(w * 0.35)), e = Math.round(h * 0.02), ya = Math.max(0, b.y - e), yb = Math.min(h, b.y + b.h + e);
  const strips = [[Math.max(0, b.x - m), b.x], [b.x + b.w, Math.min(w, b.x + b.w + m)]].filter(([a, c]) => c - a >= 8);
  if (!strips.length || yb - ya < 3) return [];
  const [first, ...rest] = strips.map(([a, c]) => inkRows(src, a, c, ya, yb));
  const found = first.map((r) => {
    let y0 = r.y, y1 = r.y + r.h;
    for (const o of rest) { const hit = o.find((q) => q.y < r.y + r.h && q.y + q.h > r.y); if (!hit) return undefined; y0 = Math.min(y0, hit.y); y1 = Math.max(y1, hit.y + hit.h); }
    return { y: y0, h: y1 - y0 };
  }).filter((r): r is { y: number; h: number } => !!r && r.y < b.y + b.h && r.y + r.h > b.y);
  // a line without descenders (or ascenders) measures short, but its neighbours share one font: grow it to the tallest, downward
  const tall = Math.max(0, ...found.map((r) => r.h));
  return found.map((r) => (r.h >= tall * 0.6 ? { y: r.y, h: tall } : r));
}

/**
 * Clean a photographed or scanned page. Hands are found first and replaced by paper tone; then the paper light is
 * estimated per channel (a closing removes the thin ink), and the page is divided by it so shadows flatten and the paper
 * turns white while ink and printed colours keep their tone. Returns a new image. Text hidden under a hand is gone for
 * good: only the paper is rebuilt, never the words. Use `shadowCleanDetailed` to also learn where hands were removed.
 */
export const shadowClean = (src: Img, o?: CleanOpts): Img => shadowCleanDetailed(src, o).img;

/** `shadowClean` plus the removed hand regions (flagged when they covered rows of text) and the flattened shadow's box. */
export function shadowCleanDetailed(src: Img, { amount = 0.85, shadows = true, hands = true }: CleanOpts = {}): CleanResult {
  if (src.width * src.height > MAX_PIXELS) throw new Error('This image is too large to clean (over 40 megapixels). Use a smaller photo or a lower resolution.');
  const { width: w, height: h } = src, out = { data: new Uint8ClampedArray(src.data), width: w, height: h };
  if (amount <= 0 || (!shadows && !hands) || w < 8 || h < 8) return { img: out, regions: [] };
  const { planes, sw, sh } = shrink(src);
  // a soft alpha of the hand mask: dilated a few px so the shaded edge goes too, then blurred
  let mask = new Uint8Array(sw * sh), alpha: Float32Array | undefined;
  if (hands) {
    mask = dilate(findHands(planes, sw, sh), sw, sh, 3);
    if (mask.some((v) => v)) alpha = gauss(Float32Array.from(mask, (v) => v), sw, sh, 1.5);
  }
  const kx = w / sw, ky = h / sh, regions = blobs(mask, sw, sh).map((q): HandRegion => {
    const x = Math.floor(q.x0 * kx), y = Math.floor(q.y0 * ky), box = { x, y, w: Math.min(w, Math.ceil((q.x1 + 1) * kx)) - x, h: Math.min(h, Math.ceil((q.y1 + 1) * ky)) - y }, lines = textRows(src, box);
    return { box, text: lines.length > 0, lines };
  });
  diffuse(planes, mask, sw, sh);
  // paper light: closing (max then min) drops the ink, a blur smooths the blocky result
  const bg = planes.map((p) => gauss(morph(morph(p, sw, sh, R, true), sw, sh, R, false), sw, sh, 2));
  // a shadow dims every channel alike; a coloured photo or a black block does not, so those are content and keep their tone
  const top = bg.map((p) => Float32Array.from(p).sort()[Math.floor(p.length * 0.95)]), shade = new Float32Array(sw * sh);
  let sx0 = sw, sy0 = sh, sx1 = -1, sy1 = -1, dim = 0;
  for (let i = 0; i < shade.length; i++) {
    const r = bg.map((p, c) => p[i] / top[c]), spread = Math.max(...r) - Math.min(...r);
    shade[i] = (r[0] + r[1] + r[2]) / 3 < 0.35 ? 0 : Math.min(1, Math.max(0, (0.15 - spread) / 0.1));
    if (shadows && shade[i] > 0.5 && (r[0] + r[1] + r[2]) / 3 < 0.85) { const x = i % sw, y = (i - x) / sw; dim++; sx0 = Math.min(sx0, x); sx1 = Math.max(sx1, x); sy0 = Math.min(sy0, y); sy1 = Math.max(sy1, y); }
  }
  const d = out.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, a = alpha ? Math.min(1, 2 * sample(alpha, sw, sh, x, y, w, h)) * Math.min(1, amount * 2) : 0;
    for (let c = 0; c < 3; c++) {
      const b = Math.max(60, sample(bg[c], sw, sh, x, y, w, h));
      let v = a > 0 ? d[o + c] * (1 - a) + b * a : d[o + c];
      if (shadows) v *= 1 + amount * sample(shade, sw, sh, x, y, w, h) * Math.min(3, 255 / b - 1);
      d[o + c] = v;
    }
  }
  // a plain brightness cut: the tile-tone whitenPaper in rebuild.ts would whiten a skin-coloured printed photo as paper
  if (shadows) for (let i = 0; i < d.length; i += 4) if (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] > 215) d[i] = d[i + 1] = d[i + 2] = 255;
  const shadow = dim >= 0.01 * sw * sh ? { x: Math.floor(sx0 * kx), y: Math.floor(sy0 * ky), w: Math.ceil((sx1 + 1 - sx0) * kx), h: Math.ceil((sy1 + 1 - sy0) * ky) } : undefined;
  return { img: out, regions, shadow };
}
