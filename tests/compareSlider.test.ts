import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterClip, clampPct, keyPct, pointerPct } from '../src/lib/compareSlider.ts';

const box = { left: 100, top: 50, width: 200, height: 400 };

test('pointer maps to a clamped percentage on the right axis', () => {
  assert.equal(pointerPct('horizontal', 200, 0, box), 50);
  assert.equal(pointerPct('vertical', 0, 250, box), 50);
  assert.equal(pointerPct('horizontal', 0, 0, box), 0);
  assert.equal(pointerPct('vertical', 0, 9999, box), 100);
  assert.equal(pointerPct('horizontal', 5, 5, { ...box, width: 0 }), 50);
});

test('keys move along the divider axis only and clamp', () => {
  assert.equal(keyPct('horizontal', 'ArrowRight', 50), 52);
  assert.equal(keyPct('horizontal', 'ArrowLeft', 50, true), 40);
  assert.equal(keyPct('horizontal', 'ArrowDown', 50), undefined);
  assert.equal(keyPct('vertical', 'ArrowDown', 99), 100);
  assert.equal(keyPct('vertical', 'ArrowUp', 1), 0);
  assert.equal(keyPct('vertical', 'ArrowLeft', 50), undefined);
  assert.equal(keyPct('horizontal', 'Home', 50), 0);
  assert.equal(keyPct('horizontal', 'End', 50), 100);
  assert.equal(keyPct('horizontal', 'a', 50), undefined);
});

test('clip shows the after image beyond the divider', () => {
  assert.equal(afterClip('horizontal', 30), 'inset(0 0 0 30%)');
  assert.equal(afterClip('vertical', 30), 'inset(30% 0 0 0)');
  assert.equal(clampPct(-5), 0);
});
