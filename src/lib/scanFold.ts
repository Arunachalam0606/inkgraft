// Physical folds (and a book's page curl) as a height field over the sheet: shading plus perspective displacement.
// Pure math. Lengths are 300-DPI px (`px` = DPI/300), positions fractions of the page. tests/scanFold.test.ts
import { rng } from './scanLook.ts';

export type FoldKind = 'none' | 'half' | 'tri' | 'quarter' | 'corner';

/** A crease through (x, y) in page fractions; `angle` is the direction of its normal, sign +1 ridge, -1 valley. */
export interface Crease { x: number; y: number; angle: number; sign: 1 | -1; theta: number }
export interface FoldSpec {
  creases: Crease[];
  corner: boolean; // only the side the normal points to is lifted
  azimuth: number; // where the light comes from
  noise: number; // seed of the wear along the creases
  curl?: { side: 'left' | 'right'; amp: number; r: number }; // page dipping into a book's binding (300-DPI px)
}

const MM = 300 / 25.4;

/** One 32-bit stream seed from integers and short labels, so each effect has its own numbers. */
export function hash(...parts: (number | string)[]) {
  let a = 0x811c9dc5;
  for (const part of parts) for (const c of `${part}|`) a = Math.imul(a ^ c.charCodeAt(0), 0x01000193);
  return a >>> 0;
}

/** Smooth value noise in 0–1 on an integer lattice. */
export function noise(x: number, y: number, seed: number) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const at = (i: number, j: number) => {
    let t = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ seed;
    t = Math.imul(t ^ (t >>> 13), 1274126177);
    return ((t ^ (t >>> 16)) >>> 0) / 4294967295;
  };
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * sx;
  const low = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * sx;
  return top + (low - top) * sy;
}

/**
 * Creases for a sheet of w × h (any unit, only the shape matters). `depth` 0–1 how hard it was folded, `memory` 0–1
 * how much of the fold the paper keeps: the leftover angle runs from 5° to 25° at full depth.
 */
export function foldSpec(kind: FoldKind, seed: number, page: number, w: number, h: number, depth: number, memory: number): FoldSpec {
  const r = rng(hash(seed, page, 'fold'));
  const azimuth = Math.PI / 4 + Math.floor(r() * 4) * (Math.PI / 2) + (r() - 0.5) * 0.7; // never along a crease
  const noiseSeed = hash(seed, page, 'wear');
  const theta = (depth * (5 + 20 * memory) * Math.PI) / 180;
  const jit = (v: number) => v + (r() * 2 - 1) * 0.015;
  const tilt = () => ((r() * 2 - 1) * 0.8 * Math.PI) / 180;
  const first: 1 | -1 = r() < 0.5 ? 1 : -1;
  const portrait = h >= w;
  // `across` = the crease runs across the long side
  const line = (at: number, across: boolean, sign: 1 | -1): Crease => {
    const horizontal = across === portrait, t = jit(at);
    return { x: horizontal ? 0.5 : t, y: horizontal ? t : 0.5, angle: (horizontal ? Math.PI / 2 : 0) + tilt(), sign, theta };
  };
  let creases: Crease[] = [];
  if (kind === 'half') creases = [line(0.5, true, first)];
  else if (kind === 'tri') creases = [line(1 / 3, true, first), line(2 / 3, true, -first as 1 | -1)];
  else if (kind === 'quarter') creases = [line(0.5, true, first), line(0.5, false, -first as 1 | -1)];
  else if (kind === 'corner') {
    const right = r() < 0.5, cut = (0.2 + 0.08 * r()) * Math.min(w, h);
    // midpoint of the crease, normal at 45° pointing out to the corner
    creases = [{ x: right ? 1 - cut / 2 / w : cut / 2 / w, y: cut / 2 / h, angle: (right ? -Math.PI / 4 : (-3 * Math.PI) / 4) + tilt() * 6, sign: 1, theta }];
  }
  return { creases, corner: kind === 'corner', azimuth, noise: noiseSeed };
}

/** Height (towards the camera) and its gradient at (X, Y) of a W × H sheet, all in 300-DPI px. */
function surface(spec: FoldSpec, W: number, H: number) {
  const soft = 1.5 * MM;
  const lines = spec.creases.map((c) => ({
    nx: Math.cos(c.angle), ny: Math.sin(c.angle), ox: c.x * W, oy: c.y * H, sign: c.sign,
    t: Math.tan(spec.corner ? c.theta : c.theta / 2),
  }));
  const out = { z: 0, gx: 0, gy: 0 };
  const at = (X: number, Y: number) => {
    let z = 0, gx = 0, gy = 0;
    for (const l of lines) {
      const d = (X - l.ox) * l.nx + (Y - l.oy) * l.ny, q = Math.sqrt(d * d + soft * soft);
      // a crease is a soft |d|; a dog-ear a soft max(d, 0) that lifts only its own side
      const height = spec.corner ? (l.t * (d + q)) / 2 : -l.sign * l.t * q;
      const slope = spec.corner ? (l.t * (1 + d / q)) / 2 : (-l.sign * l.t * d) / q;
      z += height; gx += slope * l.nx; gy += slope * l.ny;
    }
    const k = spec.curl;
    if (k) {
      const left = k.side === 'left', e = k.amp * Math.exp(-Math.max(0, left ? X : W - X) / k.r);
      z -= e; gx += ((left ? 1 : -1) * e) / k.r;
    }
    out.z = z; out.gx = gx; out.gy = gy;
    return out;
  };
  // the highest point stays at the scanner's focal plane, so the sheet only ever recedes and nothing is cropped
  let top = -Infinity;
  for (let j = 0; j <= 32; j++) for (let i = 0; i <= 32; i++) top = Math.max(top, at((i / 32) * W, (j / 32) * H).z);
  const f = 1.2 * Math.hypot(W, H);
  return { at, lines, soft, top, f };
}

/** Where a point of the flat sheet appears, in pixels of a w × h image. */
export function foldForward(spec: FoldSpec, x: number, y: number, w: number, h: number, px: number): [number, number] {
  const s = surface(spec, w / px, h / px), k = s.f / (s.f - (s.at(x / px, y / px).z - s.top));
  return [w / 2 + (x - w / 2) * k, h / 2 + (y - h / 2) * k];
}

/** The reverse: which point of the flat sheet lands on this pixel (fixed-point, the height is small). */
export function foldInverse(spec: FoldSpec, x: number, y: number, w: number, h: number, px: number, s = surface(spec, w / px, h / px)): [number, number] {
  let u = x, v = y;
  for (let i = 0; i < 3; i++) {
    const k = (s.f - (s.at(u / px, v / px).z - s.top)) / s.f;
    u = w / 2 + (x - w / 2) * k; v = h / 2 + (y - h / 2) * k;
  }
  return [u, v];
}

/**
 * Per pixel: `shade` multiplies the paper (1 = flat) and (du, dv) is added to the pixel centre to find what it shows.
 */
export function foldField(spec: FoldSpec, w: number, h: number, px: number) {
  const n = w * h, shade = new Float32Array(n), du = new Float32Array(n), dv = new Float32Array(n);
  const s = surface(spec, w / px, h / px);
  const el = (35 * Math.PI) / 180, lx = Math.cos(el) * Math.cos(spec.azimuth), ly = Math.cos(el) * Math.sin(spec.azimuth), lz = Math.sin(el);
  const width = 0.4 * MM, valley = 3 * MM;
  // the displacement is smooth: solve it on a 16 px (at 300 DPI) grid and interpolate
  const step = 16 * px, gw = Math.ceil(w / step) + 1, gh = Math.ceil(h / step) + 1;
  const grid = new Float32Array(gw * gh * 2);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const [u, v] = foldInverse(spec, i * step, j * step, w, h, px, s);
    grid[(j * gw + i) * 2] = u - i * step; grid[(j * gw + i) * 2 + 1] = v - j * step;
  }
  for (let y = 0; y < h; y++) {
    const gy0 = (y + 0.5) / step, j = Math.floor(gy0), ay = gy0 - j;
    for (let x = 0; x < w; x++) {
      const p = y * w + x, gx0 = (x + 0.5) / step, i = Math.floor(gx0), ax = gx0 - i, a = (j * gw + i) * 2, b = a + gw * 2;
      du[p] = (grid[a] * (1 - ax) + grid[a + 2] * ax) * (1 - ay) + (grid[b] * (1 - ax) + grid[b + 2] * ax) * ay;
      dv[p] = (grid[a + 1] * (1 - ax) + grid[a + 3] * ax) * (1 - ay) + (grid[b + 1] * (1 - ax) + grid[b + 3] * ax) * ay;
      const u = x + 0.5 + du[p], v = y + 0.5 + dv[p];
      const X = u / px, Y = v / px, { gx, gy } = s.at(X, Y);
      const lambert = Math.max(0, (-gx * lx - gy * ly + lz) / Math.sqrt(gx * gx + gy * gy + 1)) / lz;
      // paper relaxes away from a crease, and a lamp cannot make paper much whiter than flat paper already is
      let near = Infinity;
      for (const l of s.lines) near = Math.min(near, Math.abs((X - l.ox) * l.nx + (Y - l.oy) * l.ny));
      const fade = s.lines.length && !spec.curl ? 0.4 + 0.6 * Math.exp(-near / (35 * MM)) : 1;
      let k = 1 + (lambert > 1 ? 0.22 : 0.55) * (lambert - 1) * fade;
      for (let i = 0; i < s.lines.length; i++) {
        const l = s.lines[i], d = (X - l.ox) * l.nx + (Y - l.oy) * l.ny;
        if (d > 4 * valley || d < -4 * valley) continue;
        const along = (X - l.ox) * -l.ny + (Y - l.oy) * l.nx;
        if (l.sign < 0 && !spec.corner) k *= 1 - 0.045 * Math.min(1, l.t * 12) * Math.exp(-((d / valley) ** 2));
        if (d > 5 * width || d < -5 * width) continue;
        // worn crease: a thin highlight on the lit side, a shadow on the other, broken where the fibres gave way
        const wear = 0.7 + 0.9 * noise(along / (9 * MM), i, spec.noise) * (0.5 + noise(along / MM, i + 7, spec.noise));
        const lit = (l.sign * (l.nx * lx + l.ny * ly)) >= 0 ? 1 : -1, q = d / width;
        k += lit * Math.min(0.18, l.t * 1.4) * wear * q * Math.exp(0.5 - (q * q) / 2);
      }
      shade[p] = k;
    }
  }
  return { shade, du, dv };
}
