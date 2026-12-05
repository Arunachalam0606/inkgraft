import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldField, foldForward, foldInverse, foldSpec, type FoldSpec } from '../src/lib/scanFold.ts';

const W = 240, H = 330;
const valley = (azimuth: number): FoldSpec => ({ creases: [{ x: 0.5, y: 0.5, angle: Math.PI / 2, sign: -1, theta: 0.25 }], corner: false, azimuth, noise: 1 });

test('a flat sheet has shade 1 and no displacement', () => {
  const f = foldField(foldSpec('none', 3, 0, W, H, 1, 0.35), W, H, 0.1);
  assert.ok(f.shade.every((v) => Math.abs(v - 1) < 1e-6));
  assert.ok(f.du.every((v) => Math.abs(v) < 1e-4) && f.dv.every((v) => Math.abs(v) < 1e-4));
});

test('the two facets of a valley shade opposite ways and swap with the light', () => {
  const at = (az: number, y: number) => foldField(valley(az), W, H, 0.1).shade[y * W + 120];
  const a = [at(Math.PI / 2, 80), at(Math.PI / 2, 250)], b = [at(-Math.PI / 2, 80), at(-Math.PI / 2, 250)];
  assert.ok((a[0] - 1) * (a[1] - 1) < 0, `${a}`);
  assert.ok((a[0] - 1) * (b[0] - 1) < 0 && (a[1] - 1) * (b[1] - 1) < 0, `${a} / ${b}`);
});

test('the worn line is lighter and darker than both facets', () => {
  const { shade } = foldField(valley(Math.PI / 2), 2400, 3300, 1);
  const col = Array.from({ length: 121 }, (_, i) => shade[(1590 + i) * 2400 + 1200]);
  const facets = [shade[800 * 2400 + 1200], shade[2500 * 2400 + 1200]];
  assert.ok(Math.max(...col) > Math.max(...facets) + 0.01, 'highlight');
  assert.ok(Math.min(...col) < Math.min(...facets) - 0.01, 'shadow');
});

test('forward and inverse displacement agree', () => {
  for (const kind of ['half', 'tri', 'quarter', 'corner'] as const) {
    const s = foldSpec(kind, 11, 2, 2480, 3508, 1, 1);
    s.curl = { side: 'left', amp: 160, r: 260 };
    for (let y = 100; y < 3500; y += 340) for (let x = 100; x < 2480; x += 230) {
      const [u, v] = foldInverse(s, x, y, 2480, 3508, 1), [a, b] = foldForward(s, u, v, 2480, 3508, 1);
      assert.ok(Math.hypot(a - x, b - y) < 0.5, `${kind} at ${x},${y}: ${a},${b}`);
    }
  }
});

test('preview and export resolutions give the same shading', () => {
  for (const kind of ['half', 'tri', 'quarter', 'corner'] as const) {
    const s = foldSpec(kind, 5, 1, 2480, 3510, 1, 0.35);
    const full = foldField(s, 2481, 3510, 1), small = foldField(s, 827, 1170, 1 / 3);
    for (let y = 3; y < 1170; y += 29) for (let x = 3; x < 827; x += 23) {
      const a = small.shade[y * 827 + x], b = full.shade[(y * 3 + 1) * 2481 + x * 3 + 1];
      assert.ok(Math.abs(a - b) < 0.02, `${kind} at ${x},${y}: ${a} vs ${b}`);
    }
  }
});

test('the same seed and page give the same creases; another page differs', () => {
  assert.deepEqual(foldSpec('tri', 4, 1, W, H, 1, 0.35), foldSpec('tri', 4, 1, W, H, 1, 0.35));
  assert.notDeepEqual(foldSpec('tri', 4, 1, W, H, 1, 0.35).creases, foldSpec('tri', 4, 2, W, H, 1, 0.35).creases);
});
