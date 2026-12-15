import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimateSkew } from '../src/lib/skew.ts';

/** Rows of "words" (ink runs with gaps) on a page whose lines run downhill by `deg`. */
function page(deg: number, w = 800, h = 1000) {
  const m = new Uint8Array(w * h), t = Math.tan((deg * Math.PI) / 180);
  for (let line = 0; line < 30; line++) for (let x = 40; x < w - 40; x++) {
    if (x % 40 > 30) continue;
    const y = Math.round(60 + line * 28 + (x - w / 2) * t);
    for (let d = 0; d < 6; d++) if (y + d >= 0 && y + d < h) m[(y + d) * w + x] = 1;
  }
  return m;
}

test('estimateSkew finds the tilt of text lines within 0.1 degree', () => {
  for (const deg of [2.5, -1.7, 0.8]) assert.ok(Math.abs(estimateSkew(page(deg), 800, 1000) - deg) <= 0.1, `${deg}`);
});

test('estimateSkew leaves a level page and an empty page alone', () => {
  assert.equal(estimateSkew(page(0), 800, 1000), 0);
  assert.equal(estimateSkew(new Uint8Array(800 * 1000), 800, 1000), 0);
});
