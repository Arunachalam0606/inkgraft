// Automatic page-edge detection for photos of documents (Adobe Scan / Lens style), pure, no DOM. tests/edges.test.ts
// Downscale -> blur -> Otsu split into paper and background -> largest bright region -> convex hull ->
// largest quadrilateral in the hull -> refine each side by a line fit on the region's boundary.
import { gauss, type Img } from './filters.ts';
import type { Pt } from './warp.ts';

const SIDE = 320; // working resolution (longest side)

/** Corners TL, TR, BR, BL in `img` pixels. `found` is false when no confident page was seen: then the corners are the whole image. */
export function detectPage(img: Img): { corners: Pt[]; found: boolean } {
  const { width: W, height: H, data } = img;
  const full: Pt[] = [[0, 0], [W, 0], [W, H], [0, H]], none = { corners: full, found: false };
  const k = Math.max(1, Math.max(W, H) / SIDE), w = Math.max(1, Math.round(W / k)), h = Math.max(1, Math.round(H / k));

  // box-average luminance down to w x h
  const sum = new Float32Array(w * h), cnt = new Float32Array(w * h);
  for (let y = 0; y < H; y++) {
    const row = Math.min(h - 1, Math.floor(y / k)) * w;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4, c = row + Math.min(w - 1, Math.floor(x / k));
      sum[c] += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; cnt[c]++;
    }
  }
  for (let i = 0; i < w * h; i++) sum[i] /= cnt[i] || 1;
  const g = gauss(sum, w, h, 2);

  // Otsu threshold, and how well it separates two classes
  const hist = new Float64Array(256);
  for (let i = 0; i < g.length; i++) hist[Math.min(255, Math.max(0, Math.round(g[i])))]++;
  const n = g.length;
  let total = 0, total2 = 0;
  for (let c = 0; c < 256; c++) { total += c * hist[c]; total2 += c * c * hist[c]; }
  let best = -1, t = 128, lo = 0, hi = 0, wb = 0, sb = 0;
  for (let c = 0; c < 255; c++) {
    wb += hist[c]; sb += c * hist[c];
    const wf = n - wb;
    if (!wb || !wf) continue;
    const mb = sb / wb, mf = (total - sb) / wf, between = wb * wf * (mb - mf) ** 2;
    if (between > best) { best = between; t = c; lo = mb; hi = mf; }
  }
  const variance = total2 / n - (total / n) ** 2, eta = best / (n * n) / Math.max(1e-9, variance);
  if (hi - lo < 40 || eta < 0.6) return none;

  // largest 4-connected bright region
  const label = new Int32Array(w * h).fill(-1), stack = new Int32Array(w * h);
  let bestLabel = -1, bestArea = 0;
  for (let s = 0, id = 0; s < w * h; s++) {
    if (g[s] <= t || label[s] >= 0) continue;
    let top = 0, area = 0;
    stack[top++] = s; label[s] = id;
    while (top) {
      const p = stack[--top], x = p % w;
      area++;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
        if (q >= 0 && q < w * h && label[q] < 0 && g[q] > t) { label[q] = id; stack[top++] = q; }
      }
    }
    if (area > bestArea) { bestArea = area; bestLabel = id; }
    id++;
  }
  if (bestArea < 0.08 * w * h) return none;
  const inR = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && label[y * w + x] === bestLabel;

  // convex hull of the region (row extremes, pixel edges) by monotone chain
  const pts: Pt[] = [];
  for (let y = 0; y < h; y++) {
    let a = -1, b = -1;
    for (let x = 0; x < w; x++) if (label[y * w + x] === bestLabel) { if (a < 0) a = x; b = x; }
    if (a >= 0) pts.push([a, y], [a, y + 1], [b + 1, y], [b + 1, y + 1]);
  }
  const hull = convexHull(pts);
  const quad = maxQuad(hull.length > 160 ? hull.filter((_, i) => i % Math.ceil(hull.length / 160) === 0) : hull);
  if (!quad) return none;

  // refine: fit a line to the region's boundary along the middle of each side, then intersect neighbouring sides
  const lines = quad.map((a, i) => fitSide(a, quad[(i + 1) % 4], inR, w, h));
  const corners = quad.map((c, i) => {
    const p = lines[(i + 3) % 4] && lines[i] ? intersect(lines[(i + 3) % 4]!, lines[i]!) : undefined;
    return p && Math.hypot(p[0] - c[0], p[1] - c[1]) < 0.05 * Math.max(w, h) ? p : c;
  });
  const area = Math.abs(polyArea(corners));
  if (bestArea / area < 0.85 || area < 0.1 * w * h) return none; // a page fills its outline; a blob does not

  // order TL, TR, BR, BL (by angle around the centre, starting top-left) in source pixels
  const cx = corners.reduce((s, p) => s + p[0], 0) / 4, cy = corners.reduce((s, p) => s + p[1], 0) / 4;
  const sorted = corners.slice().sort((p, q) => Math.atan2(p[1] - cy, p[0] - cx) - Math.atan2(q[1] - cy, q[0] - cx));
  const start = sorted.reduce((m, p, i) => (p[0] + p[1] < sorted[m][0] + sorted[m][1] ? i : m), 0);
  const out = [0, 1, 2, 3].map((i) => sorted[(start + i) % 4]).map(([x, y]): Pt => [Math.min(W, Math.max(0, x * (W / w))), Math.min(H, Math.max(0, y * (H / h)))]);
  return { corners: out, found: true };
}

/**
 * The sheet's corners when it clearly sits inside the image (covers 50-97% of it), for scans that are not photos: a
 * flatbed scan with a printed border or a thin desk edge must not be cropped.
 */
export function detectSheet(img: Img): Pt[] | undefined {
  const { corners: c, found } = detectPage(img), { width: W, height: H, data } = img;
  const area = Math.abs(c.reduce((a, p, i) => a + p[0] * c[(i + 1) % 4][1] - c[(i + 1) % 4][0] * p[1], 0)) / 2 / (W * H);
  if (!found || area < 0.5 || area > 0.97) return undefined;
  // a real background is clearly darker than the sheet; a printed border or a pale scanner edge is not
  const sum = [0, 0], n = [0, 0], sx = Math.max(1, W >> 8);
  for (let y = 0; y < H; y += sx) for (let x = 0; x < W; x += sx) {
    const side = c.every((a, i) => { const b = c[(i + 1) % 4]; return (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0; }) ? 1 : 0, i = (y * W + x) * 4;
    sum[side] += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; n[side]++;
  }
  return n[0] && n[1] && sum[1] / n[1] - sum[0] / n[0] >= 45 ? c : undefined;
}


const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const polyArea = (p: Pt[]) => p.reduce((s, a, i) => s + (a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1]), 0) / 2;

function convexHull(points: Pt[]): Pt[] {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), lower: Pt[] = [], upper: Pt[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of p.reverse()) { while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Largest-area quadrilateral with vertices on a convex polygon (O(n^3), n is small). */
function maxQuad(hull: Pt[]): Pt[] | undefined {
  const n = hull.length;
  if (n < 4) return undefined;
  let best = 0, q: Pt[] | undefined;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    let l = 0, li = -1, r = 0, ri = -1;
    for (let m = i + 1; m < j; m++) { const a = Math.abs(cross(hull[i], hull[j], hull[m])); if (a > l) { l = a; li = m; } }
    for (let m = j + 1; m < n + i; m++) { const a = Math.abs(cross(hull[i], hull[j], hull[m % n])); if (a > r) { r = a; ri = m % n; } }
    if (li >= 0 && ri >= 0 && l + r > best) { best = l + r; q = [hull[i], hull[li], hull[j], hull[ri]]; }
  }
  return q;
}

type Line = { p: Pt; d: Pt }; // point and unit direction

/** Total-least-squares line through region boundary pixels near the middle 80% of side a-b. */
function fitSide(a: Pt, b: Pt, inR: (x: number, y: number) => boolean, w: number, h: number): Line | undefined {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
  const xs: number[] = [], ys: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inR(x, y) || (inR(x - 1, y) && inR(x + 1, y) && inR(x, y - 1) && inR(x, y + 1))) continue;
    const px = x + 0.5, py = y + 0.5, along = (px - a[0]) * ux + (py - a[1]) * uy, off = Math.abs((px - a[0]) * uy - (py - a[1]) * ux);
    if (off < 3 && along > 0.1 * len && along < 0.9 * len) { xs.push(px); ys.push(py); }
  }
  if (xs.length < 8) return undefined;
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length, my = ys.reduce((s, v) => s + v, 0) / ys.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < xs.length; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: [mx, my], d: [Math.cos(th), Math.sin(th)] };
}

function intersect(l1: Line, l2: Line): Pt | undefined {
  const den = l1.d[0] * l2.d[1] - l1.d[1] * l2.d[0];
  if (Math.abs(den) < 1e-6) return undefined;
  const s = ((l2.p[0] - l1.p[0]) * l2.d[1] - (l2.p[1] - l1.p[1]) * l2.d[0]) / den;
  return [l1.p[0] + s * l1.d[0], l1.p[1] + s * l1.d[1]];
}
