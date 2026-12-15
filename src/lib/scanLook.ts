// "Scanned copy" look: what an office flatbed/ADF scanner does to a page, on RGBA buffers (no DOM). tests/scanLook.test.ts
import { gauss, lumaPlane, sharpen, threshold, type Img } from './filters.ts';
import { foldField, foldSpec, hash, type FoldKind } from './scanFold.ts';
import { sheetBumps } from './scanCrumple.ts';
import { gutterSide, stainMap, type StainKind } from './scanStains.ts';

export interface ScanLook {
  mode: 'color' | 'gray' | 'bw';
  seed: number;
  doc: number; // hash of the opened file(s): two documents never get the same marks
  skew: number; // largest tilt in degrees, 0–1.5
  paper: number; // 0–1 warm off-white paper tone
  grain: number; // 0–1 sensor and paper noise
  blur: number; // 0–1 optical softness
  sharpen: number; // 0–1 the scanner's own sharpening afterwards
  light: number; // 0–1 uneven lamp illumination / vignette
  dust: number; // 0–1 toner speckles and dust on the glass
  lid: number; // 0–1 shadow line along the top edge from the lid
  ink: number; // 0–1 ink density: deeper midtones, blacks rich but never pure #000
  fold: FoldKind; // how the sheet was folded before scanning
  foldDepth: number; // 0–1 how hard it was creased
  foldMemory: number; // 0–1 how much of the fold the paper kept
  foldPages: number[] | 'all'; // 1-based page numbers
  crumple: number; // 0–1 how badly the sheet was crumpled
  crumplePages: number[] | 'all';
  stains: StainKind[]; // which marks may appear
  stainStrength: number; // 0–1
  stainPages: number; // 0–1 share of pages that get marks, picked by the seed; only used when stainOn is 'all'
  stainOn: number[] | 'all'; // chosen 1-based pages all get marks
  book: number; // 0–1 photocopied book: gutter shadow and curl, black surround, uneven toner
}

const FLAT = { fold: 'none', foldDepth: 0.8, foldMemory: 0.35, foldPages: 'all', crumple: 0, crumplePages: 'all' } as const;
const CLEAN = { stains: [] as StainKind[], stainStrength: 0.6, stainPages: 1, stainOn: 'all' as const, book: 0 };

export type PresetId = 'office' | 'copier' | 'phone' | 'book';
/** Presets, with the JPEG quality each implies. */
export const PRESETS: Record<PresetId, { label: string; quality: number; look: Omit<ScanLook, 'seed' | 'doc'> }> = {
  office: { label: 'Office scanner (clean)', quality: 0.8, look: { mode: 'color', skew: 0.5, paper: 0.35, grain: 0.25, blur: 0.4, sharpen: 0.5, light: 0.25, dust: 0.05, lid: 0.2, ink: 0.55, ...FLAT, ...CLEAN } },
  copier: { label: 'Old photocopier', quality: 0.7, look: { mode: 'gray', skew: 1.2, paper: 0.6, grain: 0.6, blur: 0.6, sharpen: 0.7, light: 0.5, dust: 0.6, lid: 0.7, ink: 0.9, ...FLAT, ...CLEAN, stains: ['toner'], stainStrength: 0.5 } },
  phone: { label: 'Phone scan app', quality: 0.68, look: { mode: 'color', skew: 0.3, paper: 0.15, grain: 0.45, blur: 0.5, sharpen: 0.8, light: 0.6, dust: 0, lid: 0, ink: 0.7, ...FLAT, ...CLEAN } },
  book: { label: 'Old photocopied book', quality: 0.72, look: { mode: 'gray', skew: 0.8, paper: 0.55, grain: 0.5, blur: 0.55, sharpen: 0.6, light: 0.35, dust: 0.35, lid: 0, ink: 0.85, ...FLAT, stains: ['foxing', 'coffee', 'water', 'toner', 'edges'], stainStrength: 0.55, stainPages: 0.8, stainOn: 'all', book: 0.8 } },
};

/** Small seeded PRNG (mulberry32): the same seed always gives the same scan. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Where the page lands on the scanner bed: tilt (degrees), scale and offset that keep the whole tilted page in frame. */
export function layout(w: number, h: number, o: Pick<ScanLook, 'seed' | 'skew'> & { doc?: number }, page = 0) {
  const r = rng(hash(o.doc ?? 0, o.seed, page, 'layout')), angle = (r() * 2 - 1) * Math.min(1.5, Math.max(0, o.skew));
  const t = (Math.abs(angle) * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const scale = 0.985 * Math.min(w / (w * c + h * s), h / (w * s + h * c));
  // a page never sits dead centre: use part of the leftover margin
  const dx = (r() * 2 - 1) * 0.6 * (w - scale * (w * c + h * s)) / 2, dy = (r() * 2 - 1) * 0.6 * (h - scale * (w * s + h * c)) / 2;
  return { angle, scale, dx, dy, r };
}

/**
 * Turn a rendered page into a scanned copy of the same pixel size. `px` = resolution relative to 300 DPI, so blur
 * radii, speck sizes and shadows stay physically the same at any DPI. `page` is the 0-based page index. Returns a new
 * image; `src` is not touched.
 */
export function scanLook(src: Img, o: ScanLook, px = 1, page = 0): Img {
  const { width: w, height: h, data: s } = src, n = w * h;
  const placed = layout(w, h, o, page), { angle, dx, dy, r } = placed;
  const scale = placed.scale * (1 - 0.05 * o.book); // a book copy shows more of the black around the page
  const a = (angle * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), cx = w / 2, cy = h / 2;
  const k = o.mode === 'color' ? 3 : 1;
  // paper tone and ink curve: lut maps a source level to a fraction of the paper colour
  const warm = [242, 236, 222].map((v) => 255 - o.paper * (255 - v));
  const paper = k === 3 ? warm : [0.299 * warm[0] + 0.587 * warm[1] + 0.114 * warm[2]];
  const black = 32 - 20 * o.ink, gamma = 1 + 0.6 * o.ink, lut = new Float32Array(256);
  for (let v = 0; v < 256; v++) lut[v] = (black + (255 - black) * (v / 255) ** gamma) / 255;
  const bed = (k === 3 ? [204, 205, 202] : [204]).map((v) => v + (14 - v) * Math.min(1, o.book * 1.25)); // a book is copied with the lid up
  const R = 6 * px, sx = 2.5 * px, sy = 3.5 * px; // soft shadow the paper edge casts, offset down-right
  const ga = r() * Math.PI * 2, gx = Math.cos(ga), gy = Math.sin(ga); // direction the lamp falls off towards
  const planes = Array.from({ length: k }, () => new Float32Array(n));
  const sample = new Float32Array(3);
  const folded = o.fold !== 'none' && o.foldDepth > 0 && (o.foldPages === 'all' || o.foldPages.includes(page + 1));
  const crumpled = o.crumple > 0 && (o.crumplePages === 'all' || o.crumplePages.includes(page + 1));
  let field: ReturnType<typeof foldField> | null = null;
  if (folded || crumpled || o.book > 0) {
    const spec = foldSpec(folded ? o.fold : 'none', hash(o.doc, o.seed), page, w / px, h / px, o.foldDepth, o.foldMemory);
    if (o.book > 0) spec.curl = { side: gutterSide(page), amp: 420 * o.book, r: 240 };
    // on a folded sheet the folds stay dominant
    const crush = crumpled ? o.crumple * (folded ? 0.5 : 1) : 0;
    const bumps = folded || crumpled ? sheetBumps(spec, hash(o.doc, o.seed), page, w / px, h / px, crush) : undefined;
    field = foldField(spec, w, h, px, bumps);
  }
  // flat paper sits a little under white once it has been creased, so the lit side of a crease can still show
  const dim = folded || crumpled ? 0.94 : 1;
  const marks = stainMap(o, w, h, px, page);

  for (let y = 0; y < h; y++) {
    const ny = y / h - 0.5, lidY = y / px;
    const lidF = 1 - o.lid * (0.2 * Math.exp(-(((lidY - 7) / 3) ** 2)) + 0.07 * Math.exp(-lidY / 40));
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      // a folded sheet: first find the point of the flat page that this pixel looks at
      const X = x + 0.5 - cx - dx + (field ? field.du[p] : 0), Y = y + 0.5 - cy - dy + (field ? field.dv[p] : 0);
      const u = (ca * X + sa * Y) / scale + cx, v = (-sa * X + ca * Y) / scale + cy;
      let cover = Math.min(1, Math.max(0, Math.min(u, w - u, v, h - v) * scale + 0.5));
      if (field?.cut) cover *= 1 - field.cut[p];
      if (cover > 0) {
        const fx = Math.min(w - 1.001, Math.max(0, u - 0.5)), fy = Math.min(h - 1.001, Math.max(0, v - 0.5));
        const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0, i = (y0 * w + x0) * 4, j = i + w * 4;
        for (let c = 0; c < 3; c++) sample[c] = (s[i + c] * (1 - ax) + s[i + 4 + c] * ax) * (1 - ay) + (s[j + c] * (1 - ax) + s[j + 4 + c] * ax) * ay;
        const back = field?.back?.[p];
        if (back) for (let c = 0; c < 3; c++) sample[c] += (255 - sample[c]) * back;
        if (k === 1) sample[0] = 0.299 * sample[0] + 0.587 * sample[1] + 0.114 * sample[2];
      }
      let shade = 1;
      if (cover < 1) {
        // the shadow widens and drops further where the sheet lifts off the bed
        const lift = field ? 1 + 2.2 * field.lift[p] : 1;
        const u2 = u - (sx * lift) / scale, v2 = v - (sy * lift) / scale;
        const out = Math.hypot(Math.max(0, -u2, u2 - w), Math.max(0, -v2, v2 - h)) * scale;
        // inside the page's rectangle only a turned-down corner leaves bare bed, under a faint shadow
        shade = field?.cut?.[p] && out === 0 ? 0.93 : 1 - 0.35 * Math.exp(-out / (R * lift));
      }
      const nx = x / w - 0.5, light = 1 - o.light * (0.16 * (nx * nx + ny * ny) + 0.06 * (nx * gx + ny * gy + 0.7));
      const f = light * lidF, facet = field ? field.shade[p] * dim : 1;
      for (let c = 0; c < k; c++) planes[c][p] = f * (cover * facet * (marks ? marks[c][p] : 1) * lut[Math.round(sample[c])] * paper[c] + (1 - cover) * bed[c] * shade);
    }
  }

  // toner specks and dust: small soft dark spots, a few larger
  const specks = Math.round(o.dust * (n / (px * px)) / 40000);
  for (let d = 0; d < specks; d++) {
    const x = r() * w, y = r() * h, rad = (0.6 + r() * 1.2) * px * (r() < 0.1 ? 2.5 : 1), dark = 0.35 + 0.6 * r();
    for (let yy = Math.max(0, Math.floor(y - rad - 1)); yy <= Math.min(h - 1, Math.ceil(y + rad + 1)); yy++) {
      for (let xx = Math.max(0, Math.floor(x - rad - 1)); xx <= Math.min(w - 1, Math.ceil(x + rad + 1)); xx++) {
        const cov = Math.min(1, Math.max(0, rad + 0.5 - Math.hypot(xx + 0.5 - x, yy + 0.5 - y)));
        for (let c = 0; c < k; c++) planes[c][yy * w + xx] *= 1 - dark * cov;
      }
    }
  }

  // optics: slight softness, then the scanner's sharpening keeps text crisp
  const soft = planes.map((p) => gauss(p, w, h, o.blur * 1.1 * px));
  const img: Img = { data: new Uint8ClampedArray(n * 4), width: w, height: h };
  const d = img.data;
  for (let p = 0; p < n; p++) {
    d[p * 4] = soft[0][p]; d[p * 4 + 1] = soft[k === 3 ? 1 : 0][p]; d[p * 4 + 2] = soft[k === 3 ? 2 : 0][p]; d[p * 4 + 3] = 255;
  }
  if (o.sharpen > 0) sharpen(img, o.sharpen * 1.6, 1.2 * px);
  if (o.grain > 0) {
    const amp = o.grain * 9;
    for (let p = 0; p < n; p++) {
      const g = (r() + r() + r() - 1.5) * amp; // roughly Gaussian sensor noise
      d[p * 4] += g; d[p * 4 + 1] += g; d[p * 4 + 2] += g;
    }
  }
  if (o.mode === 'bw') {
    const bw = threshold(lumaPlane(img), w, h, 0.15, Math.max(9, Math.round(31 * px)));
    for (let p = 0; p < n; p++) d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = bw[p];
  }
  return img;
}
