import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shadowClean, shadowCleanDetailed } from '../src/lib/shadowClean.ts';
import type { Img } from '../src/lib/filters.ts';

const W = 300, H = 400;
const px = (img: Img, x: number, y: number) => Array.from(img.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 3));
const lum = (c: number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
/** Cream paper with dark text rows; `light(x, y)` scales the whole page (a shadow) and `blob` paints a rectangle. */
function page(light: (x: number, y: number) => number = () => 1, blob?: { x0: number; y0: number; x1: number; y1: number; c: number[] }): Img {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const text = x > 40 && x < W - 40 && y % 24 < 4 && y > 40 && y < H - 40;
    const b = blob && x >= blob.x0 && x < blob.x1 && y >= blob.y0 && y < blob.y1 ? blob.c : undefined;
    const c = b ?? (text ? [30, 30, 35] : [250, 248, 243]);
    data.set([c[0] * light(x, y), c[1] * light(x, y), c[2] * light(x, y), 255], (y * W + x) * 4);
  }
  return { data, width: W, height: H };
}
const SKIN = [214, 160, 128];

test('a gradient shadow over text becomes flat white paper and the text stays dark', () => {
  const out = shadowClean(page((x) => 0.4 + 0.6 * (x / W)));
  for (const x of [5, 100, 200, 295]) assert.ok(lum(px(out, x, 30)) >= 245, `paper at x=${x} is ${lum(px(out, x, 30))}`);
  for (const x of [60, 150, 250]) assert.ok(lum(px(out, x, 49)) < 110, 'text stays dark');
});

test('a skin-coloured blob at the page edge is painted out', () => {
  const out = shadowClean(page(() => 1, { x0: 0, y0: 150, x1: 70, y1: 260, c: SKIN }));
  assert.ok(lum(px(out, 25, 200)) >= 240, `finger is now ${px(out, 25, 200)}`);
});

test('a skin-coloured printed photo in the middle is kept', () => {
  const out = shadowClean(page(() => 1, { x0: 100, y0: 150, x1: 200, y1: 260, c: SKIN }));
  const c = px(out, 150, 200);
  assert.ok(c[0] - c[2] > 40 && lum(c) < 200, `photo is now ${c}`);
});

test('a clean page keeps its ink and is never darkened (cream paper only turns white)', () => {
  const src = page(), out = shadowClean(src);
  let worst = 0;
  for (let i = 0; i < src.data.length; i++) if (i % 4 < 3) worst = Math.max(worst, src.data[i] - out.data[i], src.data[i] < 100 ? Math.abs(src.data[i] - out.data[i]) - 5 : 0);
  assert.ok(worst <= 0, `a pixel changed by ${worst}`);
});

test('amount 0 or both parts off returns the page untouched', () => {
  const src = page((x) => 0.5 + x / (2 * W));
  assert.deepEqual(shadowClean(src, { amount: 0 }).data, src.data);
  assert.deepEqual(shadowClean(src, { shadows: false, hands: false }).data, src.data);
});

test('refuses an image over 40 megapixels before copying it', () => {
  assert.throws(() => shadowClean({ data: new Uint8ClampedArray(0), width: 8000, height: 5001 }), /too large/);
});

test('a finger from the top edge across rows of text is reported with the rows it covered', () => {
  const { regions } = shadowCleanDetailed(page(() => 1, { x0: 130, y0: 0, x1: 170, y1: 200, c: SKIN }));
  assert.equal(regions.length, 1);
  const [r] = regions;
  assert.ok(r.text && r.lines.length >= 5, `lines ${r.lines.length}`);
  assert.ok(r.box.x <= 130 && r.box.x + r.box.w >= 170 && r.box.y === 0, JSON.stringify(r.box));
  for (const l of r.lines) assert.ok(l.h >= 3 && l.h <= 8 && (l.y - 48) % 24 <= 2, `row ${l.y}+${l.h}`);
});

test('a hand over a margin with no text is removed but not flagged', () => {
  const { regions } = shadowCleanDetailed(page(() => 1, { x0: 0, y0: 5, x1: 70, y1: 35, c: SKIN }));
  assert.equal(regions.length, 1);
  assert.equal(regions[0].text, false);
});

test('no hands, no regions; shadowClean gives the same image as the detailed result', () => {
  const src = page((x) => 0.5 + 0.5 * (x / W)), r = shadowCleanDetailed(src);
  assert.equal(r.regions.length, 0);
  assert.deepEqual(r.img.data, shadowClean(src).data);
  assert.ok(r.shadow && r.shadow.w > 20, 'the dim side is reported');
});
