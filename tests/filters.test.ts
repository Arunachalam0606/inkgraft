import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILTERS, ORIGINAL, applyFilter, gauss, packBits, threshold, type FilterSet, type Img } from '../src/lib/filters.ts';

/** 160x120 page: paper shaded from 250 (left) to 150 (right), a dark text bar and a red mark. */
function page(): Img {
  const w = 160, h = 120, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4, paper = 250 - (x / w) * 100;
    let c = [paper, paper * 0.98, paper * 0.94];
    if (y >= 40 && y < 46 && x >= 20 && x < 140) c = [paper * 0.15, paper * 0.15, paper * 0.15];
    if (y >= 80 && y < 90 && x >= 60 && x < 80) c = [paper * 0.85, paper * 0.25, paper * 0.25];
    data.set([...c, 255], o);
  }
  return { data, width: w, height: h };
}
const px = (img: Img, x: number, y: number) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));
const f = (id: FilterSet['id'], extra: Partial<FilterSet> = {}): FilterSet => ({ ...ORIGINAL, id, ...extra });

test('original with no adjustments is an exact copy, and the input is never modified', () => {
  const src = page(), before = src.data.slice();
  for (const { id } of FILTERS) applyFilter(src, f(id, { sharpness: 0.5, shadows: 0.5, brightness: 0.2 }));
  assert.deepEqual(src.data, before);
  assert.deepEqual(applyFilter(src, ORIGINAL).data, before);
});

test('B&W and Eco give only pure black and white, ink black and shaded paper white', () => {
  for (const id of ['bw', 'eco'] as const) {
    const out = applyFilter(page(), f(id));
    for (let i = 0; i < out.data.length; i += 4) assert.ok(out.data[i] === 0 || out.data[i] === 255, `${id}: ${out.data[i]}`);
    assert.equal(px(out, 80, 42)[0], 0, `${id}: text is black`);
    assert.equal(px(out, 5, 10)[0], 255, `${id}: bright paper is white`);
    assert.equal(px(out, 150, 10)[0], 255, `${id}: shaded paper is white`);
  }
});

test('B&W keeps a solid mid-grey box solid (no hollow outline)', () => {
  const w = 300, h = 300, data = new Uint8ClampedArray(w * h * 4).fill(245);
  for (let y = 100; y < 160; y++) for (let x = 60; x < 240; x++) data.set([210, 45, 55], (y * w + x) * 4); // red, luma ~ 100
  const out = applyFilter({ data, width: w, height: h }, f('bw'));
  assert.equal(px(out, 150, 130)[0], 0, 'box middle black');
  assert.equal(px(out, 150, 40)[0], 255, 'paper white');
});

test('grayscale has equal channels; sepia is warm', () => {
  const g = applyFilter(page(), f('gray'));
  for (let i = 0; i < g.data.length; i += 4) assert.ok(Math.abs(g.data[i] - g.data[i + 2]) <= 1);
  const [r, gr, b] = px(applyFilter(page(), f('sepia')), 80, 42);
  assert.ok(r > gr && gr > b);
});

test('shadow removal, magic colour and whiteboard whiten shaded paper but keep ink and colour', () => {
  for (const fs of [f('original', { shadows: 1 }), f('magic'), f('whiteboard'), f('auto')]) {
    const out = applyFilter(page(), fs);
    assert.ok(px(out, 150, 10)[0] > 225, `${fs.id}: shaded paper whitened, got ${px(out, 150, 10)}`);
    assert.ok(px(out, 80, 42)[0] < 90, `${fs.id}: text stays dark`);
    const [r, g] = px(out, 70, 85);
    assert.ok(r - g > 80, `${fs.id}: red stays red, got ${px(out, 70, 85)}`);
  }
});

test('brightness, contrast and saturation move in the right direction', () => {
  const mean = (img: Img) => { let s = 0; for (let i = 0; i < img.data.length; i += 4) s += img.data[i]; return s / (img.data.length / 4); };
  assert.ok(mean(applyFilter(page(), f('original', { brightness: 0.3 }))) > mean(page()) + 15);
  assert.ok(mean(applyFilter(page(), f('original', { brightness: -0.3 }))) < mean(page()) - 15);
  const [r, g] = px(applyFilter(page(), f('original', { saturation: -1 })), 70, 85);
  assert.ok(Math.abs(r - g) <= 1, 'saturation -1 removes colour');
  const c = applyFilter(page(), f('original', { contrast: 0.5 }));
  assert.ok(px(c, 80, 42)[0] < px(page(), 80, 42)[0], 'contrast deepens ink');
});

test('sharpness increases edge steepness', () => {
  const step = (img: Img) => px(img, 80, 39)[0] - px(img, 80, 40)[0];
  const soft = applyFilter(page(), f('original', { sharpness: 0 })), sharp = applyFilter(page(), f('original', { sharpness: 1 }));
  assert.ok(step(sharp) > step(soft));
});

test('gauss keeps a flat plane flat; threshold keeps solid fills solid', () => {
  const p = new Float32Array(50 * 40).fill(123);
  for (const v of gauss(p, 50, 40, 2)) assert.ok(Math.abs(v - 123) < 1e-3);
  const g = new Float32Array(100 * 100).fill(240);
  for (let y = 20; y < 80; y++) for (let x = 20; x < 80; x++) g[y * 100 + x] = 20;
  const t = threshold(g, 100, 100);
  assert.equal(t[50 * 100 + 50], 0, 'middle of a big black square stays black');
  assert.equal(t[5 * 100 + 5], 255);
});

test('packBits sets 1 for white, MSB first, rows padded', () => {
  const data = new Uint8ClampedArray(10 * 2 * 4);
  for (let x = 0; x < 10; x++) if (x % 2 === 0) data.fill(255, x * 4, x * 4 + 4);
  const bits = packBits({ data, width: 10, height: 2 });
  assert.deepEqual([...bits], [0b10101010, 0b10000000, 0, 0]);
});
