import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planRoom, strayInk, type Rect, type RoomRun } from '../src/lib/makeRoom.ts';

const line = (id: string, y: number, x0 = 50, x1 = 300): RoomRun => ({ id, box: { x0, y0: y, x1, y1: y + 12 } });
const five = [0, 1, 2, 3, 4].map((i) => line(`l${i + 1}`, 100 + i * 20));
const img = (y0: number, y1: number, x0 = 60, x1 = 200): Rect => ({ x0, y0, x1, y1 });

test('image over line 2 moves lines 2 to 5 and not line 1', () => {
  const p = planRoom(five, [img(116, 176)], 800);
  assert.deepEqual([...p.shifts], [['l2', 62], ['l3', 62], ['l4', 62], ['l5', 62]]);
  assert.deepEqual(p.images, [{ lines: 4, pt: 62 }]);
});

test('the other column does not move', () => {
  const p = planRoom([...five, ...five.map((r) => line(`r${r.id}`, r.box.y0, 318, 560))], [img(116, 176)], 800);
  assert.equal(p.shifts.size, 4);
  assert.ok([...p.shifts.keys()].every((id) => id.startsWith('l')));
});

test('a short line outside the image, and the rest of a split line, move with their column', () => {
  const p = planRoom([line('a', 100, 50, 150), line('a2', 100, 153, 300), line('short', 120, 50, 90), line('b', 140)], [img(90, 130, 200, 280)], 800);
  assert.deepEqual([...p.shifts.keys()].sort(), ['a', 'a2', 'b', 'short']);
});

test('image below all text shifts nothing', () => {
  assert.equal(planRoom(five, [img(300, 360)], 800).shifts.size, 0);
});

test('too little space refuses', () => {
  const p = planRoom(five, [img(116, 176)], 200);
  assert.equal(p.shifts.size, 0);
  assert.ok(p.offPage.length > 0);
  assert.equal(p.offLines, p.offPage.length);
});

test('two stacked images add up', () => {
  const p = planRoom(five, [img(116, 136), img(160, 180)], 800);
  assert.equal(p.shifts.get('l2'), 22);
  assert.equal(p.shifts.get('l3'), 22 + p.images[1].pt);
  assert.ok(p.images[1].pt > 0);
});

test('strayInk counts a rule, ignores holes and a tinted background', () => {
  const page = (bg: number) => new Uint8ClampedArray(100 * 100 * 4).fill(bg);
  const white = page(255);
  for (let x = 10; x < 90; x++) white.set([0, 0, 0, 255], (50 * 100 + x) * 4);
  const region = { x0: 0, y0: 0, x1: 100, y1: 100 };
  assert.equal(strayInk(white, 100, 1, region, [], [255, 255, 255]), 80);
  assert.equal(strayInk(white, 100, 1, region, [{ x0: 0, y0: 45, x1: 100, y1: 55 }], [255, 255, 255]), 0);
  assert.equal(strayInk(page(200), 100, 1, region, [], [200, 200, 200]), 0);
});
