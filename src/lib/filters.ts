// Scan-app style image filters on RGBA buffers (no DOM). Shared by Make Scanned Copy, PDF Filters and Scan Document; tests/filters.test.ts
export interface Img { data: Uint8ClampedArray; width: number; height: number }

export const FILTERS = [
  { id: 'original', label: 'Original' },
  { id: 'auto', label: 'Auto enhance' },
  { id: 'magic', label: 'Magic colour' },
  { id: 'lighten', label: 'Lighten' },
  { id: 'gray', label: 'Grayscale' },
  { id: 'bw', label: 'B&W' },
  { id: 'eco', label: 'Eco / fax' },
  { id: 'whiteboard', label: 'Whiteboard' },
  { id: 'photo', label: 'Photo' },
  { id: 'sepia', label: 'Sepia' },
] as const;
export type FilterId = (typeof FILTERS)[number]['id'];

/** A filter plus manual adjustments: brightness, contrast and saturation in -1..1, sharpness and shadow removal in 0..1. */
export interface FilterSet { id: FilterId; brightness: number; contrast: number; saturation: number; sharpness: number; shadows: number }
export const ORIGINAL: FilterSet = { id: 'original', brightness: 0, contrast: 0, saturation: 0, sharpness: 0, shadows: 0 };
/** Filters whose output is pure black and white (0/255), so it can be stored as a 1-bit image. */
export const isBinary = (f: FilterSet) => f.id === 'bw' || f.id === 'eco';

const luma = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

/** Luminance plane (0–255) of an RGBA image. */
export function lumaPlane({ data, width, height }: Img) {
  const g = new Float32Array(width * height);
  for (let i = 0; i < g.length; i++) g[i] = luma(data, i * 4);
  return g;
}

/** Separable Gaussian blur of a float plane, edges clamped. */
export function gauss(p: Float32Array, w: number, h: number, sigma: number) {
  if (sigma < 0.1) return p.slice();
  const r = Math.ceil(sigma * 3), k = new Float32Array(2 * r + 1);
  let s = 0;
  for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma));
  for (let i = 0; i < k.length; i++) k[i] /= s;
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let i = -r; i <= r; i++) a += k[i + r] * p[row + Math.min(w - 1, Math.max(0, x + i))];
      t[row + x] = a;
    }
  }
  // vertical pass row by row, so memory is read in order
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let i = -r; i <= r; i++) {
      const src = Math.min(h - 1, Math.max(0, y + i)) * w, kk = k[i + r];
      for (let x = 0; x < w; x++) o[row + x] += kk * t[src + x];
    }
  }
  return o;
}

/**
 * Adaptive (Bradley) threshold of a luminance plane: a pixel is ink when it is `t` darker than the mean of its
 * neighbourhood. Pixels darker than about half the paper level are always ink (so solid fills stay solid instead of
 * turning into outlines), very light ones always paper.
 */
export function threshold(g: Float32Array, w: number, h: number, t = 0.15, win = Math.max(9, Math.round(Math.min(w, h) / 20))) {
  const W = w + 1, I = new Uint32Array(W * (h + 1)); // integral image
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += Math.round(g[y * w + x]); I[(y + 1) * W + x + 1] = I[y * W + x + 1] + row; }
  }
  const hist = new Uint32Array(256);
  for (let i = 0; i < g.length; i++) hist[Math.min(255, Math.max(0, Math.round(g[i])))]++;
  let paper = 255;
  for (let c = 0, acc = 0; c < 256; c++) if ((acc += hist[c]) >= g.length * 0.9) { paper = c; break; }
  const dark = 0.55 * paper, out = new Uint8ClampedArray(w * h), r = win >> 1;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      // >>> 0: past 16 MP the running totals wrap, but a window's own sum is still exact modulo 2^32
      const mean = ((I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0]) >>> 0) / ((x1 - x0) * (y1 - y0));
      const v = g[y * w + x];
      out[y * w + x] = v < dark || (v < mean * (1 - t) && v < 220) ? 0 : 255;
    }
  }
  return out;
}

/**
 * Local paper brightness per pixel: 90th percentile of luminance on a coarse grid (a cell far darker than its
 * neighbours is a solid dark box, not shaded paper, and takes their level), bilinearly upsampled.
 */
function paperLevel(g: Float32Array, w: number, h: number) {
  const T = Math.max(16, Math.round(Math.max(w, h) / 40)), gw = Math.ceil(w / T), gh = Math.ceil(h / T), grid = new Float32Array(gw * gh);
  const step = Math.max(1, Math.round(T / 24)), hist = new Uint32Array(256);
  for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
    hist.fill(0);
    let n = 0;
    for (let y = ty * T; y < Math.min(h, ty * T + T); y += step) for (let x = tx * T; x < Math.min(w, tx * T + T); x += step) { hist[Math.min(255, Math.round(g[y * w + x]))]++; n++; }
    let v = 255;
    for (let c = 0, acc = 0; c < 256; c++) if ((acc += hist[c]) >= n * 0.9) { v = c; break; }
    grid[ty * gw + tx] = Math.max(40, v);
  }
  const lvl = grid.slice();
  for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
    let m = 0;
    for (let y = Math.max(0, ty - 2); y <= Math.min(gh - 1, ty + 2); y++) for (let x = Math.max(0, tx - 2); x <= Math.min(gw - 1, tx + 2); x++) m = Math.max(m, lvl[y * gw + x]);
    if (lvl[ty * gw + tx] < 0.75 * m) grid[ty * gw + tx] = m; // far darker than nearby paper: ink, not shadow
  }
  const bg = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(gh - 1, Math.max(0, y / T - 0.5)), y0 = Math.floor(fy), y1 = Math.min(gh - 1, y0 + 1), ay = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(gw - 1, Math.max(0, x / T - 0.5)), x0 = Math.floor(fx), x1 = Math.min(gw - 1, x0 + 1), ax = fx - x0;
      bg[y * w + x] = (grid[y0 * gw + x0] * (1 - ax) + grid[y0 * gw + x1] * ax) * (1 - ay) + (grid[y1 * gw + x0] * (1 - ax) + grid[y1 * gw + x1] * ax) * ay;
    }
  }
  return bg;
}

/** Divide out uneven lighting so the paper becomes white (`amount` 0–1). */
function unshadow(img: Img, amount: number) {
  const { data: d, width: w, height: h } = img, bg = paperLevel(lumaPlane(img), w, h);
  for (let i = 0; i < w * h; i++) {
    const f = 1 + amount * (250 / bg[i] - 1);
    d[i * 4] *= f; d[i * 4 + 1] *= f; d[i * 4 + 2] *= f;
  }
}

/** Per-pixel colour map, alpha untouched. */
function map(d: Uint8ClampedArray, fn: (r: number, g: number, b: number) => [number, number, number]) {
  for (let i = 0; i < d.length; i += 4) { const [r, g, b] = fn(d[i], d[i + 1], d[i + 2]); d[i] = r; d[i + 1] = g; d[i + 2] = b; }
}

const saturate = (k: number) => (r: number, g: number, b: number): [number, number, number] => {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return [y + (r - y) * k, y + (g - y) * k, y + (b - y) * k];
};

/** Stretch luminance so the `lo` and `hi` percentiles land on black and white. */
function levels(img: Img, lo: number, hi: number, clipWhite = 255) {
  const hist = new Uint32Array(256), n = img.width * img.height;
  for (let i = 0; i < n; i++) hist[Math.round(luma(img.data, i * 4))]++;
  const at = (p: number) => { for (let c = 0, acc = 0; c < 256; c++) if ((acc += hist[c]) >= n * p) return c; return 255; };
  const a = at(lo), b = Math.min(clipWhite, Math.max(a + 16, at(hi)));
  const k = 255 / (b - a);
  map(img.data, (r, g, bl) => [(r - a) * k, (g - a) * k, (bl - a) * k]);
}

function binarise(img: Img, t: number) {
  unshadow(img, 1);
  const bw = threshold(lumaPlane(img), img.width, img.height, t);
  for (let i = 0; i < bw.length; i++) img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = bw[i];
}

const BASE: Record<FilterId, (img: Img) => void> = {
  original: () => undefined,
  auto: (img) => { unshadow(img, 0.85); levels(img, 0.01, 0.995); map(img.data, saturate(1.15)); },
  magic: (img) => { unshadow(img, 1); levels(img, 0.02, 0.98, 235); map(img.data, saturate(1.45)); },
  lighten: (img) => { unshadow(img, 0.5); map(img.data, (r, g, b) => [255 * (r / 255) ** 0.7, 255 * (g / 255) ** 0.7, 255 * (b / 255) ** 0.7]); },
  gray: (img) => map(img.data, saturate(0)),
  bw: (img) => binarise(img, 0.12),
  eco: (img) => binarise(img, 0.24), // only clearly dark ink survives: thinner strokes, less toner, fax-like
  whiteboard: (img) => { unshadow(img, 1); levels(img, 0.01, 0.6, 215); map(img.data, saturate(1.8)); },
  photo: (img) => { levels(img, 0.005, 0.995); map(img.data, saturate(1.12)); },
  sepia: (img) => map(img.data, (r, g, b) => [0.393 * r + 0.769 * g + 0.189 * b, 0.349 * r + 0.686 * g + 0.168 * b, 0.272 * r + 0.534 * g + 0.131 * b]),
};

/** Brightness, contrast, saturation and sharpness. `scale` = resolution relative to 300 DPI (sizes the sharpening radius). */
function adjust(img: Img, f: FilterSet, scale: number) {
  const { brightness: b, contrast: c, saturation: s, sharpness: sh } = f;
  if (b || c || s) {
    const kc = c >= 0 ? 1 + 2 * c : 1 + c, sat = saturate(1 + s), tone = (v: number) => (v - 128) * kc + 128 + b * 80;
    map(img.data, (r, g, bl) => sat(tone(r), tone(g), tone(bl)));
  }
  if (sh > 0) sharpen(img, 2 * sh, Math.max(0.6, 1.2 * scale));
}

/** Unsharp mask on luminance, added equally to each channel (no colour fringes). */
export function sharpen(img: Img, amount: number, sigma: number) {
  const { data: d, width: w, height: h } = img, g = lumaPlane(img), bl = gauss(g, w, h, sigma);
  for (let i = 0; i < w * h; i++) {
    const delta = amount * (g[i] - bl[i]);
    d[i * 4] += delta; d[i * 4 + 1] += delta; d[i * 4 + 2] += delta;
  }
}

/** Apply a filter and its adjustments, returning a new image. `scale` = resolution relative to 300 DPI. */
export function applyFilter(src: Img, f: FilterSet, scale = 1): Img {
  const img = { data: new Uint8ClampedArray(src.data), width: src.width, height: src.height };
  if (f.shadows > 0) unshadow(img, f.shadows);
  // binary filters threshold last, so the adjustments steer what turns black; the others adjust their own result
  if (isBinary(f)) { adjust(img, f, scale); BASE[f.id](img); } else { BASE[f.id](img); adjust(img, f, scale); }
  return img;
}

/** Pack a black-and-white RGBA image into 1-bit rows (PDF DeviceGray, 1 = white), rows padded to whole bytes. */
export function packBits({ data, width, height }: Img) {
  const stride = Math.ceil(width / 8), out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (data[(y * width + x) * 4] >= 128) out[y * stride + (x >> 3)] |= 0x80 >> (x & 7);
  return out;
}
