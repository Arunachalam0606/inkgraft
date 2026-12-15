// Creasing that is not a clean fold: crumpled facets and loose wrinkles, as slopes of the paper added to the fold
// surface before it is lit. Pure math, lengths in 300-DPI px, so preview and export agree. tests/scanFold.test.ts
import { hash, noise, type FoldSpec } from './scanFold.ts';
import { rng } from './scanLook.ts';

const MM = 300 / 25.4;
const CELL = 3; // resolution of the slope grid, 300-DPI px (a quarter millimetre)

export interface Bumps {
  slope(X: number, Y: number): [number, number];
  warp(X: number, Y: number, axis: 0 | 1): number; // in-plane wobble of the print
  lift: number;
}

/** A sharp wrinkle: a roof-shaped ridge (or gutter) along a segment, fading out towards its ends. */
interface Wrinkle { x: number; y: number; angle: number; half: number; width: number; slope: number; bend: number }

/**
 * Slopes for a sheet of W × H: loose wrinkles, the pinch where two creases cross and, with `crumple` 0–1, facets.
 * `crumple` is expected to be reduced by the caller when the sheet is also folded.
 */
export function sheetBumps(spec: FoldSpec, seed: number, page: number, W: number, H: number, crumple: number): Bumps {
  const gw = Math.ceil(W / CELL) + 2, gh = Math.ceil(H / CELL) + 2;
  const sx = new Float32Array(gw * gh), sy = new Float32Array(gw * gh);
  const folded = spec.creases.length > 0 && !spec.corner;
  const r = rng(hash(seed, page, 'wrinkle'));
  const wrinkles: Wrinkle[] = [];
  const loose = (count: number, long: number, slope: number) => {
    for (let i = 0; i < count; i++) {
      wrinkles.push({ x: r() * W, y: r() * H, angle: r() * Math.PI, half: (0.35 + r()) * long * MM, width: (0.4 + 1.8 * r() * r()) * MM, slope: (r() < 0.5 ? -1 : 1) * slope * (0.4 + r()), bend: (r() - 0.5) * 0.12 });
    }
  };
  if (folded) {
    loose(4 + Math.floor(r() * 4), 14, 0.035);
    // the pinch where two creases cross: a few short wrinkles running out of the junction
    for (let i = 0; i < spec.creases.length; i++) for (let j = i + 1; j < spec.creases.length; j++) {
      const a = spec.creases[i], b = spec.creases[j];
      const ax = Math.cos(a.angle), ay = Math.sin(a.angle), bx = Math.cos(b.angle), by = Math.sin(b.angle), det = ax * by - ay * bx;
      if (Math.abs(det) < 0.3) continue;
      const ca = ax * a.x * W + ay * a.y * H, cb = bx * b.x * W + by * b.y * H;
      const x = (ca * by - cb * ay) / det, y = (ax * cb - bx * ca) / det;
      const rays = 3 + Math.floor(r() * 4);
      for (let k = 0; k < rays; k++) {
        const angle = a.angle + Math.PI / 4 + (Math.floor(r() * 4) * Math.PI) / 2 + (r() - 0.5) * 0.6, half = (2 + 5 * r()) * MM;
        wrinkles.push({ x: x + Math.cos(angle) * half * 0.8, y: y + Math.sin(angle) * half * 0.8, angle, half, width: (0.6 + r()) * MM, slope: (r() < 0.5 ? -1 : 1) * (0.05 + 0.08 * r()), bend: 0 });
      }
    }
  }
  if (crumple > 0) {
    // handled paper also carries long, thin creases lying in every direction
    // on a folded sheet the long creases show more than the facets between them
    loose(Math.round((folded ? 45 : 30) * crumple), folded ? 30 : 24, (folded ? 0.1 : 0.065) * Math.min(1, 0.55 + crumple));
    loose(Math.round(70 * crumple), 8, 0.055 * Math.min(1, 0.55 + crumple));
    wrinkles.push(...facets(sx, sy, gw, gh, W, H, rng(hash(seed, page, 'crumple')), folded ? 0.65 * crumple : crumple, hash(seed, page, 'patch')));
  }
  for (const w of wrinkles) {
    const c = Math.cos(w.angle), s = Math.sin(w.angle);
    const ex = Math.abs(c) * w.half + 4 * w.width + Math.abs(w.bend) * w.half, ey = Math.abs(s) * w.half + 4 * w.width + Math.abs(w.bend) * w.half;
    for (let j = Math.max(0, Math.floor((w.y - ey) / CELL)); j <= Math.min(gh - 1, Math.ceil((w.y + ey) / CELL)); j++) {
      for (let i = Math.max(0, Math.floor((w.x - ex) / CELL)); i <= Math.min(gw - 1, Math.ceil((w.x + ex) / CELL)); i++) {
        const X = i * CELL - w.x, Y = j * CELL - w.y, t = (X * c + Y * s) / w.half;
        if (t <= -1 || t >= 1) continue;
        const d = Y * c - X * s - w.bend * w.half * (1 - t * t);
        if (d > 4 * w.width || d < -4 * w.width) continue;
        const g = -w.slope * Math.max(-1, Math.min(1, d / (0.25 * MM))) * Math.exp(-Math.abs(d) / w.width) * (1 - t * t);
        sx[j * gw + i] -= g * s; sy[j * gw + i] += g * c;
      }
    }
  }
  // paper that has been handled never lies dead flat: a broad, faint unevenness
  const waves = hash(seed, page, 'waves'), broad = 60 * MM, amp = folded || crumple > 0 ? 0.065 : 0;
  // the broad unevenness, and the wander that keeps crumple ridges from being ruler straight, change slowly
  const coarse = 24, cw = Math.ceil(W / coarse) + 2, ch = Math.ceil(H / coarse) + 2;
  const wx = new Float32Array(cw * ch), wy = new Float32Array(cw * ch), jx = new Float32Array(cw * ch), jy = new Float32Array(cw * ch);
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) {
    const p = j * cw + i, X = i * coarse, Y = j * coarse;
    wx[p] = amp * (noise(X / broad, Y / broad, waves) - 0.5);
    wy[p] = amp * (noise(X / broad, Y / broad, waves + 1) - 0.5);
    if (crumple > 0) {
      jx[p] = 2.4 * MM * (noise(X / (13 * MM), Y / (13 * MM), waves + 4) - 0.5);
      jy[p] = 2.4 * MM * (noise(X / (13 * MM), Y / (13 * MM), waves + 5) - 0.5);
    }
  }
  const out: [number, number] = [0, 0];
  return {
    slope(X, Y) {
      const p = Math.min(cw - 1.001, Math.max(0, X / coarse)), q = Math.min(ch - 1.001, Math.max(0, Y / coarse));
      const m = Math.floor(p), n = Math.floor(q), b = n * cw + m, am = p - m, bm = q - n;
      const k00 = (1 - am) * (1 - bm), k10 = am * (1 - bm), k01 = (1 - am) * bm, k11 = am * bm;
      const u = Math.min(gw - 1.001, Math.max(0, (X + jx[b] * k00 + jx[b + 1] * k10 + jx[b + cw] * k01 + jx[b + cw + 1] * k11) / CELL));
      const v = Math.min(gh - 1.001, Math.max(0, (Y + jy[b] * k00 + jy[b + 1] * k10 + jy[b + cw] * k01 + jy[b + cw + 1] * k11) / CELL));
      const i = u | 0, j = v | 0, a = j * gw + i, ax = u - i, ay = v - j;
      const c00 = (1 - ax) * (1 - ay), c10 = ax * (1 - ay), c01 = (1 - ax) * ay, c11 = ax * ay;
      out[0] = sx[a] * c00 + sx[a + 1] * c10 + sx[a + gw] * c01 + sx[a + gw + 1] * c11 + wx[b] * k00 + wx[b + 1] * k10 + wx[b + cw] * k01 + wx[b + cw + 1] * k11;
      out[1] = sy[a] * c00 + sy[a + 1] * c10 + sy[a + gw] * c01 + sy[a + gw + 1] * c11 + wy[b] * k00 + wy[b + 1] * k10 + wy[b + cw] * k01 + wy[b + cw + 1] * k11;
      return out;
    },
    // crumpled paper never quite flattens, so the print wanders by up to 0.6 mm
    warp: (X, Y, axis) => (crumple > 0 ? 1.2 * MM * crumple * (noise(X / (16 * MM), Y / (16 * MM), waves + 2 + axis) - 0.5) : 0),
    lift: 0.5 * crumple,
  };
}

/**
 * Crumpled paper is a patchwork of nearly flat facets that meet in straight ridges: a jittered triangle mesh with
 * random heights at three sizes. Some corners are rounded (their normals are blended), the rest stay sharp.
 */
function facets(sx: Float32Array, sy: Float32Array, gw: number, gh: number, W: number, H: number, r: () => number, strength: number, patch: number) {
  const ridges: Wrinkle[] = [];
  const last = new Float32Array(gw * gh * 2); // what the current size already put in a cell
  const scales = [{ cell: 29, slope: 0.115 }, { cell: 12, slope: 0.07 }, { cell: 5, slope: 0.032 }];
  scales.forEach(({ cell, slope }, level) => {
    const size = cell * MM, stretch = 1.15 + r() * 0.5, turn = r() * Math.PI, c = Math.cos(turn), s = Math.sin(turn);
    const radius = Math.hypot(W, H) / 2, ni = Math.ceil((2 * radius) / (size * stretch)) + 3, nj = Math.ceil((2 * radius) / size) + 3;
    const n = ni * nj, x = new Float32Array(n), y = new Float32Array(n), z = new Float32Array(n);
    const vx = new Float32Array(n), vy = new Float32Array(n), count = new Float32Array(n), round = new Float32Array(n);
    for (let j = 0; j < nj; j++) for (let i = 0; i < ni; i++) {
      const v = j * ni + i, u = (i - (ni - 1) / 2 + (r() - 0.5) * 0.85) * size * stretch, q = (j - (nj - 1) / 2 + (r() - 0.5) * 0.85) * size;
      x[v] = W / 2 + u * c - q * s; y[v] = H / 2 + u * s + q * c;
      z[v] = (r() - 0.5) * 2 * size * slope; round[v] = r() ** 0.5;
    }
    const tris: { a: number; b: number; c: number; gx: number; gy: number }[] = [];
    const add = (a: number, b: number, d: number) => {
      const x1 = x[b] - x[a], y1 = y[b] - y[a], x2 = x[d] - x[a], y2 = y[d] - y[a], det = x1 * y2 - x2 * y1;
      if (Math.abs(det) < 1) return;
      let gx = ((z[b] - z[a]) * y2 - (z[d] - z[a]) * y1) / det, gy = (x1 * (z[d] - z[a]) - x2 * (z[b] - z[a])) / det;
      // a sliver would be a cliff: no facet leans more than twice the size's usual slope
      const lean = Math.min(1, (2 * slope) / (Math.hypot(gx, gy) || 1));
      gx *= lean; gy *= lean;
      tris.push({ a, b, c: d, gx, gy });
      // some ridges were pressed hard enough to leave a line of their own
      if (level < 2 && r() < 0.2) {
        const [m, q] = r() < 0.5 ? [a, b] : [b, d], ex = x[q] - x[m], ey = y[q] - y[m];
        ridges.push({ x: x[m] + ex / 2, y: y[m] + ey / 2, angle: Math.atan2(ey, ex), half: Math.hypot(ex, ey) * 0.62, width: (0.5 + 1.6 * r()) * MM, slope: (r() - 0.5) * 0.13 * strength, bend: (r() - 0.5) * 0.08 });
      }
      for (const v of [a, b, d]) { vx[v] += gx; vy[v] += gy; count[v]++; }
    };
    for (let j = 0; j + 1 < nj; j++) for (let i = 0; i + 1 < ni; i++) {
      const a = j * ni + i, b = a + 1, d = a + ni, e = d + 1;
      if (r() < 0.5) { add(a, b, e); add(a, e, d); } else { add(a, b, d); add(b, e, d); }
    }
    for (let v = 0; v < n; v++) if (count[v]) { vx[v] /= count[v]; vy[v] /= count[v]; }
    for (const t of tris) {
      const { a, b, c: d } = t;
      const i0 = Math.max(0, Math.ceil(Math.min(x[a], x[b], x[d]) / CELL)), i1 = Math.min(gw - 1, Math.floor(Math.max(x[a], x[b], x[d]) / CELL));
      const j0 = Math.max(0, Math.ceil(Math.min(y[a], y[b], y[d]) / CELL)), j1 = Math.min(gh - 1, Math.floor(Math.max(y[a], y[b], y[d]) / CELL));
      if (i0 > i1 || j0 > j1) continue;
      const det = (y[b] - y[d]) * (x[a] - x[d]) + (x[d] - x[b]) * (y[a] - y[d]);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const X = i * CELL, Y = j * CELL;
        const wa = ((y[b] - y[d]) * (X - x[d]) + (x[d] - x[b]) * (Y - y[d])) / det;
        const wb = ((y[d] - y[a]) * (X - x[d]) + (x[a] - x[d]) * (Y - y[d])) / det, wc = 1 - wa - wb;
        if (wa < -1e-4 || wb < -1e-4 || wc < -1e-4) continue;
        const m = wa * round[a] + wb * round[b] + wc * round[d], p = j * gw + i;
        const gx = t.gx + m * (wa * vx[a] + wb * vx[b] + wc * vx[d] - t.gx), gy = t.gy + m * (wa * vy[a] + wb * vy[b] + wc * vy[d] - t.gy);
        // some areas are crushed harder than others, and the finest creasing only shows in patches
        const heavy = noise(X / (55 * MM), Y / (55 * MM), patch + level);
        const w = strength * (level === 2 ? Math.max(0, heavy * 2.6 - 0.8) : 0.45 + 1.1 * heavy);
        // edges shared by two triangles are written twice, so assign the level's share once per cell
        sx[p] += gx * w - last[p * 2]; sy[p] += gy * w - last[p * 2 + 1];
        last[p * 2] = gx * w; last[p * 2 + 1] = gy * w;
      }
    }
    last.fill(0);
  });
  return ridges;
}
