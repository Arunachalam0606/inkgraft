import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampMove, handlePoint, pdfPlacement, resizeBox, rotate, rotateTo, toFractions, type Box, type Handle } from '../src/lib/transform.ts';

const near = (a: number, b: number, msg = '') => assert.ok(Math.abs(a - b) < 1e-6, `${msg} ${a} != ${b}`);
const box: Box = { cx: 100, cy: 100, w: 80, h: 40, rot: 0 };
const opposite: Record<Handle, Handle> = { n: 's', s: 'n', e: 'w', w: 'e', nw: 'se', se: 'nw', ne: 'sw', sw: 'ne' };
const anchored = (a: Box, b: Box, h: Handle) => {
  near(handlePoint(b, opposite[h]).x, handlePoint(a, opposite[h]).x, `${h} anchor x`);
  near(handlePoint(b, opposite[h]).y, handlePoint(a, opposite[h]).y, `${h} anchor y`);
};

test('free resize keeps the opposite side fixed, upright and rotated', () => {
  for (const rot of [0, 30, -135]) {
    for (const h of Object.keys(opposite) as Handle[]) anchored({ ...box, rot }, resizeBox({ ...box, rot }, h, 17, -9), h);
  }
  const r = resizeBox(box, 'se', 20, 30);
  assert.deepEqual([r.w, r.h], [100, 70]);
  const side = resizeBox(box, 'e', 20, 30);
  assert.deepEqual([side.w, side.h], [100, 40]);
});

test('a drag along a rotated box axis changes only that dimension', () => {
  const d = rotate(10, 0, 90);
  const r = resizeBox({ ...box, rot: 90 }, 'e', d.x, d.y);
  near(r.w, 90);
  near(r.h, 40);
});

test('aspect lock holds the ratio on corners and sides, upright and rotated', () => {
  for (const rot of [0, 45, -100]) {
    for (const h of Object.keys(opposite) as Handle[]) {
      const start = { ...box, rot };
      const r = resizeBox(start, h, 33, 12, { lock: true });
      near(r.w / r.h, 2, `${h} at ${rot}`);
      anchored(start, r, h);
    }
  }
  near(resizeBox(box, 'e', 40, 0, { lock: true }).h, 60);
  near(resizeBox(box, 'se', 80, 40, { lock: true }).w, 160);
});

test('minimum size holds, with and without the lock', () => {
  const free = resizeBox(box, 'se', -500, -500, { min: 8 });
  assert.deepEqual([free.w, free.h], [8, 8]);
  const locked = resizeBox(box, 'se', -500, -500, { lock: true, min: 8 });
  assert.deepEqual([locked.w, locked.h], [16, 8]);
});

test('rotation follows the pointer and Shift snaps to 15 degrees', () => {
  const up = { x: 100, y: 50 }, right = { x: 150, y: 100 };
  near(rotateTo(box, up, right), 90);
  near(rotateTo({ ...box, rot: 170 }, up, right), -100);
  near(rotateTo(box, up, { x: 111, y: 51 }, true), 15);
});

test('moving stays on the page', () => {
  assert.equal(clampMove({ ...box, cx: -50 }, { w: 500, h: 500 }).cx, 40);
  assert.equal(clampMove({ ...box, cx: -50, rot: 20 }, { w: 500, h: 500 }).cx, 0);
  assert.deepEqual(toFractions(box, { w: 200, h: 400 }), { fx: 0.3, fy: 0.2, fw: 0.4, fh: 0.1 });
});

test('pdfPlacement gives pdf-lib the corner it turns about, on upright and rotated pages', () => {
  const upright = { rotation: 0, convertToPdfPoint: (x: number, y: number) => [x, 800 - y] };
  assert.deepEqual(pdfPlacement(upright, box), { x: 60, y: 680, w: 80, h: 40, rot: -0 + 0 });
  const turned = pdfPlacement(upright, { ...box, rot: 90 });
  near(turned.x, 80);
  near(turned.y, 740);
  near(turned.rot, -90);
  // a /Rotate 90 page: viewport (x, y) is PDF (y, x), and upright on screen means 90 degrees in the file
  const sideways = { rotation: 90, convertToPdfPoint: (x: number, y: number) => [y, x] };
  assert.deepEqual(pdfPlacement(sideways, box), { x: 120, y: 60, w: 80, h: 40, rot: 90 });
  // /UserUnit 0.5: a viewport pixel is two PDF units, so a cover must be written twice as large
  const small = { rotation: 0, convertToPdfPoint: (x: number, y: number) => [x * 2, 800 - y * 2] };
  assert.deepEqual(pdfPlacement(small, box), { x: 120, y: 560, w: 160, h: 80, rot: 0 });
});
