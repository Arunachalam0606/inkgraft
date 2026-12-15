import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetBumps } from '../src/lib/scanCrumple.ts';
import { foldField, foldForward, foldInverse, foldSpec, hash, type FoldSpec } from '../src/lib/scanFold.ts';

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
  for (const kind of ['half', 'tri', 'quarter', 'eighths', 'corner'] as const) {
    const s = foldSpec(kind, 11, 2, 2480, 3508, 1, 1);
    s.curl = { side: 'left', amp: 160, r: 260 };
    for (let y = 100; y < 3500; y += 340) for (let x = 100; x < 2480; x += 230) {
      const [u, v] = foldInverse(s, x, y, 2480, 3508, 1), [a, b] = foldForward(s, u, v, 2480, 3508, 1);
      assert.ok(Math.hypot(a - x, b - y) < 0.5, `${kind} at ${x},${y}: ${a},${b}`);
    }
  }
});

test('preview and export resolutions give the same shading', () => {
  for (const kind of ['half', 'tri', 'quarter', 'eighths', 'corner'] as const) {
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

const A4 = [2480, 3508] as const;
const render = (kind: Parameters<typeof foldSpec>[0], seed: number, page: number, crumple: number) => {
  const spec = foldSpec(kind, seed, page, ...A4, 0.8, 0.35);
  return foldField(spec, 48, 68, 48 / 2480, sheetBumps(spec, seed, page, ...A4, crumple));
};

test("a quarter fold's second crease swaps ridge and valley where it crosses the first", () => {
  const spec = foldSpec('quarter', 3, 0, ...A4, 1, 0.5), [a, b] = spec.creases;
  assert.deepEqual(b.flips, [0]);
  // slope across the second crease, well to either side of the first
  const only = { ...spec, creases: [a, b] }, f = foldField(only, 248, 351, 0.1);
  const portrait = Math.abs(Math.sin(a.angle)) > 0.9; // the first crease runs across the page
  const jump = (t: number) => {
    const at = (d: number) => {
      const x = portrait ? b.x * 248 + d : t * 248, y = portrait ? t * 351 : b.y * 351 + d;
      return f.shade[Math.round(y) * 248 + Math.round(x)];
    };
    return at(12) - at(-12);
  };
  assert.ok(jump(0.25) * jump(0.75) < 0, `${jump(0.25)} / ${jump(0.75)}`);
});

test('eighths: four panels across the long side, two across the short', () => {
  for (let page = 0; page < 8; page++) {
    const c = foldSpec('eighths', 1, page, ...A4, 1, 0.5).creases;
    const across = c.filter((k) => Math.abs(Math.sin(k.angle)) > 0.9);
    assert.equal(across.length, 3);
    assert.equal(c.length - across.length, 1);
  }
});

test('no two pages and no two documents share a fold or crumple pattern', () => {
  const cases = [['half', 0], ['tri', 0], ['quarter', 0], ['eighths', 0], ['corner', 0], ['none', 0.6]] as const;
  for (const [kind, crumple] of cases) {
    const pages = Array.from({ length: 50 }, (_, i) => render(kind, hash(1, 1), i, crumple));
    // a dog-ear changes a small corner only: compare the print it hides and removes too
    const key = (f: (typeof pages)[number]) => f.shade.map((v, p) => v + (f.back?.[p] ?? 0) + (f.cut?.[p] ?? 0));
    const keys = pages.map(key), least = kind === 'corner' ? 1e-5 : 0.004;
    const differ = (a: Float32Array, b: Float32Array) => a.reduce((sum, v, p) => sum + Math.abs(v - b[p]), 0) / a.length;
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) assert.ok(differ(keys[i], keys[j]) > least, `${kind} pages ${i} and ${j}: ${differ(keys[i], keys[j])}`);
    assert.ok(differ(keys[0], key(render(kind, hash(2, 1), 0, crumple))) > least, `${kind}: another document`);
    assert.deepEqual(render(kind, hash(1, 1), 7, crumple), pages[7]);
  }
});

test('crumple 0 adds nothing; crumple shows facets', () => {
  const flat = render('none', 5, 0, 0), crushed = render('none', 5, 0, 0.5);
  assert.ok(flat.shade.every((v) => Math.abs(v - 1) < 1e-6));
  assert.ok(Math.max(...crushed.shade) - Math.min(...crushed.shade) > 0.08);
});
