import { createHash } from 'node:crypto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, layout, scanLook, type ScanLook } from '../src/lib/scanLook.ts';
import type { Img } from '../src/lib/filters.ts';

/** 240x240 white page with a black 8px vertical stroke down the middle (x 116..123). */
function page(): Img {
  const w = 240, data = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let y = 0; y < w; y++) for (let x = 116; x < 124; x++) data.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 3);
  return { data, width: w, height: w };
}
const look = (id: keyof typeof PRESETS, extra: Partial<ScanLook> = {}): ScanLook => ({ ...PRESETS[id].look, seed: 7, doc: 1, ...extra });
const at = (img: Img, x: number, y: number) => img.data[(y * img.width + x) * 4];

test('deterministic by seed', () => {
  const a = scanLook(page(), look('copier')), b = scanLook(page(), look('copier'));
  assert.deepEqual(a.data, b.data);
  const c = scanLook(page(), look('copier', { seed: 8 }));
  assert.notDeepEqual(a.data, c.data);
});

test('the source image is not modified and the size is kept', () => {
  const src = page(), before = src.data.slice(), out = scanLook(src, look('office'));
  assert.deepEqual(src.data, before);
  assert.equal(out.width, 240); assert.equal(out.height, 240);
});

test('black and white mode gives only 0 and 255', () => {
  for (const id of ['office', 'copier', 'phone', 'book'] as const) {
    const out = scanLook(page(), look(id, { mode: 'bw', book: 0, stains: [] }));
    for (let i = 0; i < out.data.length; i += 4) assert.ok(out.data[i] === 0 || out.data[i] === 255);
    assert.equal(at(out, 120, 120), 0, `${id}: stroke is black`);
    assert.equal(at(out, 60, 120), 255, `${id}: paper is white`);
  }
});

test('text edges stay crisp and contrasty in every preset', () => {
  for (const id of ['office', 'copier', 'phone'] as const) {
    const out = scanLook(page(), look(id, { skew: 0 })), y = 120;
    const row = Array.from({ length: 240 }, (_, x) => at(out, x, y));
    const ink = Math.min(...row.slice(112, 128)), paper = Math.min(at(out, 80, y), at(out, 160, y));
    assert.ok(ink < 60, `${id}: ink dark, got ${ink}`);
    assert.ok(paper - ink > 150, `${id}: contrast ${paper - ink}`);
    let step = 0;
    for (let x = 100; x < 140; x++) step = Math.max(step, Math.abs(row[x + 2] - row[x]));
    assert.ok(step > 100, `${id}: edge steepness over 2 px ${step}`);
  }
});

test('paper is off-white and blacks are not pure #000 in colour mode', () => {
  const out = scanLook(page(), look('office', { grain: 0, dust: 0, skew: 0 }));
  const paper = out.data.subarray((120 * 240 + 60) * 4, (120 * 240 + 60) * 4 + 3);
  assert.ok(paper[0] < 252 && paper[0] > 215 && paper[2] < paper[0], `warm paper, got ${[...paper]}`);
  assert.ok(at(out, 120, 120) > 3, 'ink not pure black');
});

test('tilt stays within the chosen bound and the whole page stays in frame', () => {
  const w = 2480, h = 3508;
  for (let seed = 0; seed < 300; seed++) {
    const { angle, scale, dx, dy } = layout(w, h, { seed, skew: 1.5 });
    assert.ok(Math.abs(angle) <= 1.5);
    const a = (angle * Math.PI) / 180;
    for (const [px, py] of [[0, 0], [w, 0], [w, h], [0, h]]) {
      const X = (px - w / 2) * scale, Y = (py - h / 2) * scale;
      const x = Math.cos(a) * X - Math.sin(a) * Y + w / 2 + dx, y = Math.sin(a) * X + Math.cos(a) * Y + h / 2 + dy;
      assert.ok(x >= 0 && x <= w && y >= 0 && y <= h, `seed ${seed}: corner at ${x},${y}`);
    }
  }
  assert.equal(layout(w, h, { seed: 3, skew: 0 }).angle, 0);
  assert.ok(Math.abs(layout(w, h, { seed: 3, skew: 9 }).angle) <= 1.5, 'skew is clamped to 1.5°');
});

test('with the new effects off, a seed still gives exactly the bytes it always did', () => {
  const was = { office: 'bd1f1b785b5fb6c61979a70d1d410e8d4645e048', copier: 'a1a4b14d61d96a0bc5949ad5d76336e0234b0a86', phone: '359a6b793cdbf5a0b83774af11d2b09524ff0739' };
  for (const id of ['office', 'copier', 'phone'] as const) {
    const out = scanLook(page(), look(id, { fold: 'none', stains: [], book: 0 }), 1, 3);
    assert.equal(createHash('sha1').update(out.data).digest('hex'), was[id], id);
  }
});

test('crumple changes only the chosen pages', () => {
  const flat = scanLook(page(), look('office'), 1, 1);
  assert.notDeepEqual(scanLook(page(), look('office', { crumple: 0.5, crumplePages: [2] }), 1, 1).data, flat.data);
  assert.deepEqual(scanLook(page(), look('office', { crumple: 0.5, crumplePages: [1] }), 1, 1).data, flat.data);
});

test('another document, seed or page places the sheet differently', () => {
  const o = { seed: 7, skew: 1.5, doc: 1 }, a = layout(2480, 3508, o).angle;
  for (const b of [layout(2480, 3508, { ...o, doc: 2 }), layout(2480, 3508, { ...o, seed: 8 }), layout(2480, 3508, o, 1)]) assert.notEqual(b.angle, a);
});

test('a fold changes only the chosen pages', () => {
  const flat = scanLook(page(), look('office'), 1, 1);
  assert.notDeepEqual(scanLook(page(), look('office', { fold: 'half' }), 1, 1).data, flat.data);
  assert.notDeepEqual(scanLook(page(), look('office', { fold: 'half', foldPages: [2] }), 1, 1).data, flat.data);
  assert.deepEqual(scanLook(page(), look('office', { fold: 'half', foldPages: [1, 3] }), 1, 1).data, flat.data);
});
