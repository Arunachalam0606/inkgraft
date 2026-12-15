import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPage, detectSheet } from '../src/lib/edges.ts';
import { rng } from '../src/lib/scanLook.ts';
import type { Pt } from '../src/lib/warp.ts';

/** Noisy wood-grain background with an optional bright quad (TL, TR, BR, BL) carrying a few dark text lines. */
function photo(w: number, h: number, quad: Pt[] | undefined, o: { paper?: number; wood?: number; noise?: number } = {}) {
  const r = rng(42), data = new Uint8ClampedArray(w * h * 4), s = w / 400;
  // signed distance to the nearest page edge (positive inside)
  const depth = (x: number, y: number) => Math.min(...quad!.map((a, i) => { const b = quad![(i + 1) % 4]; return ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]); }));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const n = (r() - 0.5) * 2 * (o.noise ?? 25);
    let c: number[];
    const d = quad ? depth(x + 0.5, y + 0.5) : -1;
    if (d >= 0) {
      const v = o.paper ?? 232, line = d > 25 * s && (y / s) % 14 < 2.5; // text lines inside a margin
      c = line ? [40, 40, 45] : [v + n * 0.4, v - 3 + n * 0.4, v - 8 + n * 0.4];
    } else {
      const grain = (o.wood ?? 95) * (0.8 + 0.2 * Math.sin(y / s * 0.35 + 3 * Math.sin(x / s * 0.02)));
      c = [grain * 1.3 + n, grain * 0.9 + n, grain * 0.55 + n];
    }
    data.set([c[0], c[1], c[2], 255], (y * w + x) * 4);
  }
  return { data, width: w, height: h };
}
const err = (a: Pt[], b: Pt[]) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));

test('finds a tilted page on a noisy wood background within 2% of the diagonal', () => {
  for (const [w, h] of [[400, 300], [1200, 900]]) {
    const s = w / 400, truth: Pt[] = ([[70, 40], [330, 70], [310, 270], [50, 245]] as Pt[]).map(([x, y]) => [x * s, y * s]);
    const { corners, found } = detectPage(photo(w, h, truth));
    assert.ok(found, `${w}x${h}: found`);
    const e = err(corners, truth) / Math.hypot(w, h);
    assert.ok(e < 0.02, `${w}x${h}: corner error ${(e * 100).toFixed(2)}% ${JSON.stringify(corners)}`);
  }
});

test('finds a strongly rotated page too', () => {
  const truth: Pt[] = [[150, 20], [360, 120], [260, 290], [40, 170]];
  const { corners, found } = detectPage(photo(400, 300, truth));
  assert.ok(found);
  assert.ok(err(corners, truth) / 500 < 0.02, JSON.stringify(corners));
});

test('falls back to the full image when the page barely stands out', () => {
  const { corners, found } = detectPage(photo(400, 300, [[70, 40], [330, 70], [310, 270], [50, 245]], { paper: 118, wood: 105, noise: 35 }));
  assert.equal(found, false);
  assert.deepEqual(corners, [[0, 0], [400, 0], [400, 300], [0, 300]]);
});

test('falls back when there is no page at all', () => {
  assert.equal(detectPage(photo(400, 300, undefined)).found, false);
});

test('detectSheet: a flatbed scan with a printed border is not cropped, a page on a desk is', () => {
  const w = 400, h = 300, data = new Uint8ClampedArray(w * h * 4).fill(235);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    data[(y * w + x) * 4 + 3] = 255;
    const edge = Math.min(x - 12, w - 13 - x, y - 12, h - 13 - y);
    if (edge >= 0 && edge < 3) data.fill(30, (y * w + x) * 4, (y * w + x) * 4 + 3);
  }
  assert.equal(detectSheet({ data, width: w, height: h }), undefined);
  assert.ok(detectSheet(photo(400, 300, [[30, 20], [370, 30], [360, 280], [20, 270]])));
});
