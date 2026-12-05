// Marks on old paper and old copies (coffee, water, foxing, ink, toner, dirty edges) and a photocopied book's shadows,
// as per-channel factors that only ever darken. Sizes are 300-DPI px (`px` = DPI/300), positions fractions of the page,
// so the preview and the export show the same marks. tests/scanStains.test.ts
import { hash, noise } from './scanFold.ts';
import { rng, type ScanLook } from './scanLook.ts';

export type StainKind = 'coffee' | 'water' | 'foxing' | 'ink' | 'toner' | 'edges';

const MM = 300 / 25.4;
const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const bell = (v: number) => Math.exp(-v * v);
const fbm = (x: number, y: number, seed: number) => 0.55 * noise(x, y, seed) + 0.3 * noise(x * 2.3, y * 2.3, seed + 1) + 0.15 * noise(x * 5.1, y * 5.1, seed + 2);

/** How much of each channel a mark takes away at full alpha. */
const BROWN = [0.3, 0.46, 0.68], PALE = [0.16, 0.24, 0.42], RUST = [0.28, 0.5, 0.72], INK = [0.82, 0.78, 0.62], BLACK = [0.9, 0.9, 0.9];

/** Darken the pixels of a box (300-DPI px) by `alpha(X, Y)`. */
type Paint = (box: [number, number, number, number], absorb: number[], alpha: (X: number, Y: number) => number) => void;

type Mark = (paint: Paint, r: () => number, W: number, H: number, seed: number, px: number) => void;

/** A round dot or drop; `rim` darkens its edge the way a dried drop does. */
function dot(paint: Paint, x: number, y: number, rad: number, dark: number, absorb: number[], px: number, seed: number, rim = 0) {
  const m = rad * 1.4 + 2 / px;
  paint([x - m, y - m, x + m, y + m], absorb, (X, Y) => {
    const d = Math.hypot(X - x, Y - y), edge = rad * (0.75 + 0.5 * noise((X - x) / (rad * 0.7) + 9, (Y - y) / (rad * 0.7) + 9, seed));
    const cover = clamp((edge - d) * px + 0.5);
    return cover && cover * dark * (1 - rim + rim * clamp((d / edge) ** 4 * 1.6));
  });
}

const MARKS: Record<StainKind, Mark> = {
  // the foot of a mug: a crisp tide line, a fainter band inside it, parts where it never touched, a few drops
  coffee(paint, r, W, H, seed, px) {
    const cx = (0.12 + 0.76 * r()) * W, cy = (0.1 + 0.8 * r()) * H, R = (32 + 9 * r()) * MM;
    const ring = (ox: number, oy: number, weight: number, s: number) => {
      const m = R * 1.12;
      paint([ox - m, oy - m, ox + m, oy + m], BROWN, (X, Y) => {
        const d0 = Math.hypot(X - ox, Y - oy);
        if (d0 > m) return 0;
        const c = (X - ox) / (d0 || 1), q = (Y - oy) / (d0 || 1);
        const d = d0 - R * (1 + 0.07 * (fbm(c * 1.6 + 5, q * 1.6 + 5, s) - 0.5)) + 5 * (fbm(X / 14, Y / 14, s + 3) - 0.5);
        if (d > 4) return 0;
        const touched = clamp((fbm(c * 1.3 + 3, q * 1.3 + 3, s + 4) - 0.34) * 4);
        const wide = (1.5 + 3.5 * noise(c * 2 + 7, q * 2 + 7, s + 5)) * MM;
        const mottle = 0.55 + 0.9 * fbm(X / 45, Y / 45, s + 6);
        const tide = bell((d + 4) / 5) * 0.75 + (d < -4 ? 0.34 * bell((d + 4) / wide) : 0);
        const wash = d < 0 ? 0.05 * clamp(fbm(X / 190, Y / 190, s + 8) * 2 - 0.5) : 0;
        return weight * (tide * touched * mottle + wash) * clamp((4 - d) * px * 0.5);
      });
    };
    ring(cx, cy, 1, seed);
    if (r() < 0.45) ring(cx + (r() - 0.5) * R * 0.8, cy + (r() - 0.5) * R * 0.8, 0.45, seed + 20);
    const drops = 3 + Math.floor(r() * 7), side = r() * Math.PI * 2;
    for (let i = 0; i < drops; i++) {
      const a = side + (r() - 0.5) * 1.8, far = R * (1.1 + 0.8 * r() * r());
      dot(paint, cx + Math.cos(a) * far, cy + Math.sin(a) * far, (0.3 + 2.2 * r() ** 3) * MM, 0.45 + 0.3 * r(), BROWN, px, seed + i, 0.5);
    }
  },
  // a dried splash of water: pale, irregular, with its edge where the dirt settled
  water(paint, r, W, H, seed) {
    const cx = r() * W, cy = (0.1 + 0.85 * r()) * H, R = (22 + 30 * r()) * MM, m = R * 1.5;
    paint([cx - m, cy - m, cx + m, cy + m], PALE, (X, Y) => {
      const d = Math.hypot(X - cx, Y - cy) / R;
      if (d > 1.45) return 0;
      const q = d + 0.8 * (fbm(X / (R * 0.55), Y / (R * 0.55), seed) - 0.5) + 0.07 * (fbm(X / 22, Y / 22, seed + 3) - 0.5);
      const wash = q < 1 ? 0.1 + 0.22 * q ** 6 + 0.12 * (fbm(X / 120, Y / 120, seed + 6) - 0.5) : 0;
      return wash + 0.5 * bell((q - 1) / 0.018) * (0.5 + noise(X / 90, Y / 90, seed + 9));
    });
  },
  // foxing: clusters of small rust-brown spots
  foxing(paint, r, W, H, seed, px) {
    const clusters = 4 + Math.floor(r() * 5);
    for (let c = 0; c < clusters; c++) {
      const cx = r() * W, cy = r() * H, spread = (6 + 22 * r()) * MM, count = 6 + Math.floor(r() * 30);
      for (let i = 0; i < count; i++) {
        const a = r() * Math.PI * 2, far = spread * r() * r() * 1.6;
        dot(paint, cx + Math.cos(a) * far, cy + Math.sin(a) * far, (0.15 + 1.3 * r() ** 4) * MM, 0.25 + 0.6 * r(), RUST, px, seed + i);
      }
    }
  },
  // ink dragged by a hand: a blurred streak with fibres along the drag
  ink(paint, r, W, H, seed) {
    const cx = (0.1 + 0.8 * r()) * W, cy = (0.1 + 0.8 * r()) * H, a = (r() - 0.5) * 1.4, c = Math.cos(a), s = Math.sin(a);
    const long = (10 + 14 * r()) * MM, wide = (2 + 3 * r()) * MM, m = long * 1.6;
    paint([cx - m, cy - m, cx + m, cy + m], INK, (X, Y) => {
      const along = (X - cx) * c + (Y - cy) * s, across = (Y - cy) * c - (X - cx) * s + 14 * (noise(along / 90, 0, seed) - 0.5);
      const env = Math.exp(-((along / long) ** 4) - (across / wide) ** 2);
      if (env < 0.01) return 0;
      const fibre = clamp((fbm(across / 7, along / 110, seed + 1) - 0.32) * 2.4);
      // heavier where the drag started
      return env * (0.08 + 0.62 * fibre) * clamp(0.65 - (0.5 * along) / long) * (0.7 + 0.6 * noise(X / 5, Y / 5, seed + 4));
    });
  },
  // a copier's drum and glass: grey bands down the page, toner specks, fine scratches
  toner(paint, r, W, H, seed, px) {
    const bands = 1 + Math.floor(r() * 3);
    for (let i = 0; i < bands; i++) {
      const x = r() * W, half = (0.15 + 2.5 * r() ** 3) * MM, dark = 0.12 + 0.22 * r();
      paint([x - 3 * half, 0, x + 3 * half, H], BLACK, (X, Y) =>
        dark * bell((X - x) / half) * clamp(fbm(i * 7, Y / 420, seed) * 2.2 - 0.55) * (0.3 + 1.4 * fbm(X / 4, Y / 11, seed + i)));
    }
    const scratches = 3 + Math.floor(r() * 6);
    for (let i = 0; i < scratches; i++) {
      const x = r() * W, y = r() * H, a = r() < 0.6 ? Math.PI / 2 + (r() - 0.5) * 0.25 : r() * Math.PI;
      const c = Math.cos(a), s = Math.sin(a), half = (3 + 22 * r() * r()) * MM, bend = (r() - 0.5) * half * 0.12, dark = 0.3 + 0.4 * r(), thick = 0.8 + 1.2 * r();
      const ex = Math.abs(c) * half + Math.abs(bend) + 6, ey = Math.abs(s) * half + Math.abs(bend) + 6;
      paint([x - ex, y - ey, x + ex, y + ey], BLACK, (X, Y) => {
        const t = ((X - x) * c + (Y - y) * s) / half;
        if (t < -1 || t > 1) return 0;
        const off = (Y - y) * c - (X - x) * s - bend * (1 - t * t);
        return dark * clamp((thick - Math.abs(off)) * px + 0.5) * (1 - t * t) * clamp(noise(t * 9, i, seed) * 2);
      });
    }
    // last: their number follows the page size, which rounds differently at preview resolution
    const specks = Math.round((W * H) / 45000);
    for (let i = 0; i < specks; i++) dot(paint, r() * W, r() * H, 1 + 4 * r() ** 4, 0.35 + 0.6 * r(), BLACK, px, seed + i);
  },
  // handled and shelved: grime that creeps a few millimetres in from every edge
  edges(paint, _r, W, H, seed) {
    const reach = 9 * MM;
    const alpha = (X: number, Y: number) => {
      const d = Math.min(X, W - X, Y, H - Y);
      if (d > reach) return 0;
      const ragged = d + 4 * MM * (fbm(X / 60, Y / 60, seed) - 0.5);
      return (0.75 * Math.exp(-Math.max(0, ragged) / (1.7 * MM))) * clamp(fbm(X / 350, Y / 350, seed + 3) * 2.4 - 0.5) * (0.6 + 0.8 * noise(X / 6, Y / 6, seed + 6));
    };
    const grime = [0.5, 0.58, 0.7];
    paint([0, 0, W, reach], grime, alpha);
    paint([0, H - reach, W, H], grime, alpha);
    paint([0, reach, reach, H - reach], grime, alpha);
    paint([W - reach, reach, W, H - reach], grime, alpha);
  },
};

/**
 * Which marks the 0-based `page` gets: every page chosen by number, or with 'all' the stained share, then at least one
 * of each family.
 */
export function pageStains(o: Pick<ScanLook, 'doc' | 'seed' | 'stains' | 'stainPages' | 'stainOn' | 'stainStrength'>, page: number): StainKind[] {
  const r = rng(hash(o.doc, o.seed, page, 'stain'));
  const share = r(); // always drawn, so choosing pages does not change which marks a page gets
  const stained = o.stainOn === 'all' ? share < o.stainPages : o.stainOn.includes(page + 1);
  if (!o.stains.length || o.stainStrength <= 0 || !stained) return [];
  // copier and handling grime is on every stained page; accidents are one, sometimes more
  const always = o.stains.filter((k) => k === 'toner' || k === 'edges');
  const accidents = o.stains.filter((k) => k !== 'toner' && k !== 'edges').map((k) => [r(), k] as const).sort((a, b) => a[0] - b[0]);
  return [...always, ...accidents.filter((_, i) => i === 0 || r() < 0.3).map(([, k]) => k)];
}

/** The side of the binding: a right-hand (odd) page is bound on its left. */
export const gutterSide = (page: number) => (page % 2 === 0 ? 'left' : 'right');

/** One factor plane per channel (all ≤ 1) for a w × h image, or null when the page stays clean. */
export function stainMap(o: ScanLook, w: number, h: number, px: number, page: number): Float32Array[] | null {
  const kinds = pageStains(o, page);
  if (!kinds.length && o.book <= 0) return null;
  const k = o.mode === 'color' ? 3 : 1, W = w / px, H = h / px;
  const planes = Array.from({ length: k }, () => new Float32Array(w * h).fill(1));
  const strength = 1.5 * o.stainStrength;
  const paint: Paint = ([x0, y0, x1, y1], absorb, alpha) => {
    const a = k === 3 ? absorb : [0.299 * absorb[0] + 0.587 * absorb[1] + 0.114 * absorb[2]];
    for (let y = Math.max(0, Math.floor(y0 * px)); y < Math.min(h, Math.ceil(y1 * px)); y++) {
      for (let x = Math.max(0, Math.floor(x0 * px)); x < Math.min(w, Math.ceil(x1 * px)); x++) {
        const v = alpha((x + 0.5) / px, (y + 0.5) / px) * strength;
        if (v <= 0) continue;
        for (let c = 0; c < k; c++) planes[c][y * w + x] *= 1 - a[c] * Math.min(1, v);
      }
    }
  };
  for (const kind of kinds) MARKS[kind](paint, rng(hash(o.doc, o.seed, page, kind)), W, H, hash(o.doc, o.seed, page, kind, 'noise'), px);
  if (o.book > 0) {
    // the shadow down the binding, and toner that did not take evenly
    const seed = hash(o.doc, o.seed, page, 'book'), left = gutterSide(page) === 'left', margin = 0.025 * o.book * W;
    // the patches are broad: sample them every 40 px and interpolate
    const cell = 40, gw = Math.ceil(W / cell) + 2, gh = Math.ceil(H / cell) + 2;
    const patchy = Float32Array.from({ length: gw * gh }, (_, i) => 0.13 * clamp(fbm(((i % gw) * cell) / 520, (Math.floor(i / gw) * cell) / 520, seed + 1) * 2 - 0.65));
    for (let y = 0; y < h; y++) {
      const Y = (y + 0.5) / px, j = Math.floor(Y / cell), ay = Y / cell - j, wander = 1 + 0.5 * (noise(Y / 700, 0, seed) - 0.5);
      for (let x = 0; x < w; x++) {
        const X = (x + 0.5) / px, d = Math.max(0, (left ? X : W - X) - margin);
        const gutter = d < 1200 ? 0.55 * Math.exp(-d / (190 * wander)) + 0.4 * Math.exp(-d / 45) : 0;
        const i = Math.floor(X / cell), ax = X / cell - i, a = j * gw + i;
        const patch = (patchy[a] * (1 - ax) + patchy[a + 1] * ax) * (1 - ay) + (patchy[a + gw] * (1 - ax) + patchy[a + gw + 1] * ax) * ay;
        const toner = patch + 0.05 * noise(X / 9, Y / 9, seed + 4);
        const f = (1 - o.book * gutter) * (1 - o.book * toner);
        for (let c = 0; c < k; c++) planes[c][y * w + x] *= f;
      }
    }
  }
  return planes;
}
