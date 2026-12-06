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

/**
 * Clean a photographed or scanned page. Hands are found first and replaced by paper tone; then the paper light is
 * estimated per channel (a closing removes the thin ink), and the page is divided by it so shadows flatten and the paper
 * turns white while ink and printed colours keep their tone. Returns a new image. Text hidden under a hand is gone for
 * good: only the paper is rebuilt, never the words.
 */
export function shadowClean(src: Img, { amount = 0.85, shadows = true, hands = true }: CleanOpts = {}): Img {
  if (src.width * src.height > MAX_PIXELS) throw new Error('This image is too large to clean (over 40 megapixels). Use a smaller photo or a lower resolution.');
  const { width: w, height: h } = src, out = { data: new Uint8ClampedArray(src.data), width: w, height: h };
  if (amount <= 0 || (!shadows && !hands) || w < 8 || h < 8) return out;
  const { planes, sw, sh } = shrink(src);
  // a soft alpha of the hand mask: dilated a few px so the shaded edge goes too, then blurred
  let mask = new Uint8Array(sw * sh), alpha: Float32Array | undefined;
  if (hands) {
    mask = dilate(findHands(planes, sw, sh), sw, sh, 3);
    if (mask.some((v) => v)) alpha = gauss(Float32Array.from(mask, (v) => v), sw, sh, 1.5);
  }
  diffuse(planes, mask, sw, sh);
  // paper light: closing (max then min) drops the ink, a blur smooths the blocky result
  const bg = planes.map((p) => gauss(morph(morph(p, sw, sh, R, true), sw, sh, R, false), sw, sh, 2));
  // a shadow dims every channel alike; a coloured photo or a black block does not, so those are content and keep their tone
  const top = bg.map((p) => Float32Array.from(p).sort()[Math.floor(p.length * 0.95)]), shade = new Float32Array(sw * sh);
  for (let i = 0; i < shade.length; i++) {
    const r = bg.map((p, c) => p[i] / top[c]), spread = Math.max(...r) - Math.min(...r);
    shade[i] = (r[0] + r[1] + r[2]) / 3 < 0.35 ? 0 : Math.min(1, Math.max(0, (0.15 - spread) / 0.1));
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
  return out;
}
