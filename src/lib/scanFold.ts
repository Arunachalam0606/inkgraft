// Physical folds (and a book's page curl) as a height field over the sheet: shading plus perspective displacement.
// Pure math. Lengths are 300-DPI px (`px` = DPI/300), positions fractions of the page. tests/scanFold.test.ts
import { rng } from './scanLook.ts';
import type { Bumps } from './scanCrumple.ts';

export type FoldKind = 'none' | 'half' | 'tri' | 'quarter' | 'eighths' | 'corner';

/**
 * A crease through (x, y) in page fractions; `angle` is the direction of its normal, sign +1 ridge, -1 valley.
 * `flips` lists earlier creases: on the far side of each one the sheet was doubled over, so ridge and valley swap.
 */
export interface Crease { x: number; y: number; angle: number; sign: 1 | -1; theta: number; flips?: number[] }
export interface FoldSpec {
  creases: Crease[];
  corner: boolean; // a dog-ear: the side the normal points to is turned over onto the front
  azimuth: number; // where the light comes from
  noise: number; // seed of the wear along the creases
  curl?: { side: 'left' | 'right'; amp: number; r: number }; // page dipping into a book's binding (300-DPI px)
}

const MM = 300 / 25.4;
const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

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
  const flip = (): 1 | -1 => (r() < 0.5 ? 1 : -1);
  const portrait = h >= w;
  const creases: Crease[] = [];
  // a crease at `at` of `panels` equal panels; `across` = it runs across the long side
  const line = (at: number, panels: number, across: boolean, sign: 1 | -1, flips?: number[]) => {
    const horizontal = across === portrait, t = at + ((r() * 2 - 1) * 0.025) / panels;
    const tilt = ((r() * 2 - 1) * Math.PI) / 180;
    creases.push({ x: horizontal ? 0.5 : t, y: horizontal ? t : 0.5, angle: (horizontal ? Math.PI / 2 : 0) + tilt, sign, theta: theta * (0.75 + 0.5 * r()), flips });
  };
  const first = flip();
  if (kind === 'half') line(0.5, 2, true, first);
  else if (kind === 'tri') {
    // a letter fold turns both flaps the same way, a Z fold opposite ways
    const second = r() < 0.5 ? first : (-first as 1 | -1);
    line(1 / 3, 3, true, first); line(2 / 3, 3, true, second);
  } else if (kind === 'quarter' || kind === 'eighths') {
    const acrossFirst = r() < 0.5;
    line(0.5, 2, acrossFirst, first);
    line(0.5, 2, !acrossFirst, flip(), [0]);
    if (kind === 'eighths') {
      const third = flip(), long = acrossFirst ? 1 : 0; // the crease that runs along the long side
      line(0.25, 4, true, third, [long]); line(0.75, 4, true, -third as 1 | -1, [long]);
    }
  } else if (kind === 'corner') {
    const right = r() < 0.5, bottom = r() < 0.3, cut = (0.1 + 0.12 * r()) * Math.min(w, h), skew = 0.75 + 0.5 * r();
    // the crease cuts `cut` off one side and `cut × skew` off the other
    const nx = (right ? 1 : -1) / cut, ny = (bottom ? 1 : -1) / (cut * skew);
    creases.push({ x: right ? 1 - cut / 2 / w : cut / 2 / w, y: bottom ? 1 - (cut * skew) / 2 / h : (cut * skew) / 2 / h, angle: Math.atan2(ny, nx), sign: 1, theta });
  }
  return { creases, corner: kind === 'corner', azimuth, noise: noiseSeed };
}

const STEP = 4; // spacing of the crease profile tables, 300-DPI px

/** Height (towards the camera) and its gradient at (X, Y) of a W × H sheet, all in 300-DPI px. */
function surface(spec: FoldSpec, W: number, H: number) {
  const soft = 1.1 * MM, size = Math.ceil(Math.hypot(W, H) / STEP) + 2;
  const lines = spec.creases.map((c, i) => {
    const nx = Math.cos(c.angle), ny = Math.sin(c.angle), ox = c.x * W, oy = c.y * H;
    const t = Math.tan(c.theta / 2);
    // panels are tilted most next to the crease and relax towards their middle
    const extent = Math.abs(nx) * W + Math.abs(ny) * H;
    const across = spec.creases.filter((o) => Math.abs(Math.cos(o.angle - c.angle)) > 0.9).length + 1;
    const reach = 0.3 * (extent / across);
    const slope = new Float32Array(size), height = new Float32Array(size);
    for (let k = 0; k < size; k++) {
      const a = k * STEP;
      slope[k] = spec.corner ? 0 : t * Math.tanh(a / soft) * (0.12 + 0.95 * Math.exp(-a / reach));
      if (k) height[k] = height[k - 1] + ((slope[k - 1] + slope[k]) / 2) * STEP;
    }
    // along the crease: it wanders by a fraction of a millimetre, and the worn line varies in width and strength
    const seed = hash(spec.noise, i);
    const wob = new Float32Array(size * 2), wide = new Float32Array(size * 2), wear = new Float32Array(size * 2);
    for (let k = 0; k < size * 2; k++) {
      const s = (k - size) * STEP;
      wob[k] = MM * (1.1 * (noise(s / (32 * MM), 0, seed) - 0.5) + 0.3 * (noise(s / (4 * MM), 3, seed) - 0.5));
      wide[k] = 0.5 + noise(s / (14 * MM), 5, seed);
      wear[k] = clamp(0.15 + 1.9 * noise(s / (18 * MM), 7, seed) * (0.45 + noise(s / (2.5 * MM), 9, seed)) - 0.1);
    }
    return { nx, ny, ox, oy, sign: c.sign, flips: c.flips ?? [], t, slope, height, wob, wide, wear };
  });
  const lut = (a: Float32Array, v: number) => {
    const k = Math.min(a.length - 1.001, Math.max(0, v)), i = Math.floor(k);
    return a[i] + (a[i + 1] - a[i]) * (k - i);
  };
  const out = { z: 0, gx: 0, gy: 0 };
  // per crease, filled by `at`: signed distance from the wobbling line, position along it, and its mountain/valley there
  const d = new Float32Array(lines.length), along = new Float32Array(lines.length), side = new Float32Array(lines.length);
  const at = (X: number, Y: number) => {
    let z = 0, gx = 0, gy = 0;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      along[i] = (X - l.ox) * -l.ny + (Y - l.oy) * l.nx;
      d[i] = (X - l.ox) * l.nx + (Y - l.oy) * l.ny + lut(l.wob, along[i] / STEP + size);
      let sign: number = l.sign;
      for (const j of l.flips) sign *= Math.max(-1, Math.min(1, d[j] / (2 * MM)));
      side[i] = sign;
      if (spec.corner) continue;
      const a = Math.abs(d[i]), slope = -sign * lut(l.slope, a / STEP) * Math.sign(d[i]);
      z -= l.sign * lut(l.height, a / STEP); gx += slope * l.nx; gy += slope * l.ny;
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
  let top = -Infinity, low = Infinity;
  for (let j = 0; j <= 32; j++) for (let i = 0; i <= 32; i++) {
    const z = at((i / 32) * W, (j / 32) * H).z;
    top = Math.max(top, z); low = Math.min(low, z);
  }
  const f = 1.2 * Math.hypot(W, H);
  return { at, lines, d, along, side, lut, size, top, low, f };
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
 * Per pixel: `shade` multiplies the paper (1 = flat), (du, dv) is added to the pixel centre to find what it shows and
 * `lift` 0–1 says how far the sheet stands off the bed there. A dog-ear adds `back` (the blank back of the turned
 * flap covers the print) and `cut` (the corner that is no longer there).
 */
export function foldField(spec: FoldSpec, w: number, h: number, px: number, bumps?: Bumps): Field {
  // above 150 DPI, work at half resolution and interpolate: four times quicker, and creases are wider than a pixel
  if (px <= 0.5) return fieldAt(spec, w, h, px, bumps);
  const hw = Math.ceil(w / 2), hh = Math.ceil(h / 2), f = fieldAt(spec, hw, hh, px / 2, bumps);
  const up = (a: Float32Array, gain = 1) => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const v = Math.min(hh - 1.001, Math.max(0, y / 2 - 0.25)), j = v | 0, ay = v - j;
      for (let x = 0; x < w; x++) {
        const u = Math.min(hw - 1.001, Math.max(0, x / 2 - 0.25)), i = u | 0, ax = u - i, p = j * hw + i;
        out[y * w + x] = gain * ((a[p] * (1 - ax) + a[p + 1] * ax) * (1 - ay) + (a[p + hw] * (1 - ax) + a[p + hw + 1] * ax) * ay);
      }
    }
    return out;
  };
  return { shade: up(f.shade), du: up(f.du, 2), dv: up(f.dv, 2), lift: up(f.lift), back: f.back && up(f.back), cut: f.cut && up(f.cut) };
}

export interface Field { shade: Float32Array; du: Float32Array; dv: Float32Array; lift: Float32Array; back: Float32Array | null; cut: Float32Array | null }

function fieldAt(spec: FoldSpec, w: number, h: number, px: number, bumps?: Bumps): Field {
  const n = w * h, shade = new Float32Array(n), du = new Float32Array(n), dv = new Float32Array(n), lift = new Float32Array(n);
  const back = spec.corner ? new Float32Array(n) : null, cut = spec.corner ? new Float32Array(n) : null;
  const W = w / px, H = h / px, s = surface(spec, W, H);
  const el = (35 * Math.PI) / 180, lx = Math.cos(el) * Math.cos(spec.azimuth), ly = Math.cos(el) * Math.sin(spec.azimuth), lz = Math.sin(el);
  const flat = !spec.creases.length && !bumps;
  // the displacement is smooth: solve it on a 16 px (at 300 DPI) grid and interpolate
  const step = 16 * px, gw = Math.ceil(w / step) + 1, gh = Math.ceil(h / step) + 1;
  const grid = new Float32Array(gw * gh * 3);
  // where a crease reaches the edge of the sheet, the outline kinks inwards
  const kinks: [number, number][] = [];
  if (!spec.corner) for (const l of s.lines) {
    for (const dir of [-1, 1]) {
      const tx = -l.ny * dir, ty = l.nx * dir;
      const far = Math.min(tx > 1e-6 ? (W - l.ox) / tx : tx < -1e-6 ? -l.ox / tx : Infinity, ty > 1e-6 ? (H - l.oy) / ty : ty < -1e-6 ? -l.oy / ty : Infinity);
      kinks.push([l.ox + tx * far, l.oy + ty * far]);
    }
  }
  const depth = s.lines.length ? clamp(s.lines[0].t * 10) : 0;
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    let [u, v] = foldInverse(spec, i * step, j * step, w, h, px, s);
    const X = u / px, Y = v / px;
    for (const [kx, ky] of kinks) {
      const dist = Math.hypot(X - kx, Y - ky);
      if (dist > 40 * MM) continue;
      // sample further out here, so the edge is seen further in
      const pull = depth * 1.9 * MM * px * Math.exp(-dist / (9 * MM));
      if (Math.min(kx, W - kx) < Math.min(ky, H - ky)) u += kx < W / 2 ? -pull : pull;
      else v += ky < H / 2 ? -pull : pull;
    }
    const g = (j * gw + i) * 3;
    // the wobble of crumpled print is as smooth as the rest of the displacement
    grid[g] = u - i * step + (bumps ? bumps.warp(X, Y, 0) * px : 0); grid[g + 1] = v - j * step + (bumps ? bumps.warp(X, Y, 1) * px : 0);
    grid[g + 2] = clamp((s.top - s.at(X, Y).z) / (14 * MM)) + (bumps ? bumps.lift : 0);
  }
  const mm = MM;
  for (let y = 0; y < h; y++) {
    const gy0 = (y + 0.5) / step, j = Math.floor(gy0), ay = gy0 - j;
    for (let x = 0; x < w; x++) {
      const p = y * w + x, gx0 = (x + 0.5) / step, i = Math.floor(gx0), ax = gx0 - i, a = (j * gw + i) * 3, b = a + gw * 3;
      du[p] = (grid[a] * (1 - ax) + grid[a + 3] * ax) * (1 - ay) + (grid[b] * (1 - ax) + grid[b + 3] * ax) * ay;
      dv[p] = (grid[a + 1] * (1 - ax) + grid[a + 4] * ax) * (1 - ay) + (grid[b + 1] * (1 - ax) + grid[b + 4] * ax) * ay;
      lift[p] = (grid[a + 2] * (1 - ax) + grid[a + 5] * ax) * (1 - ay) + (grid[b + 2] * (1 - ax) + grid[b + 5] * ax) * ay;
      if (flat && !spec.curl) { shade[p] = 1; continue; }
      const X = (x + 0.5 + du[p]) / px, Y = (y + 0.5 + dv[p]) / px;
      let { gx, gy } = s.at(X, Y);
      if (bumps) { const g = bumps.slope(X, Y); gx += g[0]; gy += g[1]; }
      const lambert = Math.max(0, (-gx * lx - gy * ly + lz) / Math.sqrt(gx * gx + gy * gy + 1)) / lz;
      // a lamp cannot make a curled page much whiter than flat paper already is
      let k = 1 + (lambert > 1 ? (spec.curl ? 0.22 : 0.5) : 0.55) * (lambert - 1);
      // steeply lit facets roll off instead of burning out to white
      if (bumps && k > 1.03) k = 1.03 + 0.05 * Math.tanh((k - 1.03) / 0.05);
      if (!spec.corner) for (let c = 0; c < s.lines.length; c++) {
        const l = s.lines[c], d = s.d[c];
        if (d > 9 * mm || d < -9 * mm) continue;
        const at = s.along[c] / STEP + s.size;
        const strength = Math.min(1, l.t * 11) * Math.abs(s.side[c]), wide = s.lut(l.wide, at), wear = s.lut(l.wear, at);
        // positive towards the light of a ridge: that side catches it, the other is in the crease's own shadow
        const q = (s.side[c] * (l.nx * lx + l.ny * ly) >= 0 ? d : -d) / mm;
        // a thin dark line on the shadow side, a broader soft highlight on the lit side
        const dark = (q + 0.35 * wide) / (0.28 * wide), light = (q - 0.55 * wide) / (0.75 * wide);
        k += strength * (0.085 * wear * Math.exp(-light * light) - 0.2 * wear * Math.exp(-dark * dark));
        // and the paper stays a little dished beside it
        if (s.side[c] < 0) k *= 1 - 0.035 * strength * Math.exp(-((d / (3.5 * mm)) ** 2));
        else k += 0.025 * strength * Math.exp(-((d / (3.5 * mm)) ** 2));
      }
      if (spec.corner) {
        const l = s.lines[0], d = s.d[0];
        const inside = (qx: number, qy: number) => Math.min(qx, W - qx, qy, H - qy);
        cut![p] = clamp(d * px + 0.5);
        // the flap is the cut corner mirrored in the crease: a point is under it when its mirror image is on the sheet
        const m = inside(X - 2 * d * l.nx, Y - 2 * d * l.ny);
        if (d < 1) {
          const cover = clamp(m * px + 0.5) * (1 - cut![p]);
          back![p] = cover;
          // rounded where it turns over, a touch darker towards the tip; a soft shadow beside its free edges
          const roll = Math.exp(d / (2.2 * mm)), tip = clamp(-d / (30 * mm));
          const cast = m < 0 ? 1 - 0.24 * Math.exp(m / (2.2 * mm)) * clamp(-d / (3 * mm)) : 1;
          const edge = 1 - 0.1 * Math.exp(-Math.abs(m) / (0.35 * mm));
          k = cover * (0.99 + 0.05 * roll - 0.05 * tip) * edge + (1 - cover) * k * cast;
        }
      }
      shade[p] = k;
    }
  }
  return { shade, du, dv, lift, back, cut };
}
