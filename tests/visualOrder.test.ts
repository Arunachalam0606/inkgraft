import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toLogical } from '../src/lib/script.ts';

test('Tamil text in glyph (visual) order comes back in typing order', () => {
  assert.equal(toLogical('துைண கட்டுமான'), 'துணை கட்டுமான');
  assert.equal(toLogical('ெசயல்படுத்தப்பட்ட ேததி'), 'செயல்படுத்தப்பட்ட தேதி');
  assert.equal(toLogical('இைணப் பிற்ேசர்க்ைக'), 'இணைப் பிற்சேர்க்கை');
  assert.equal(toLogical('ெபாருள்'), 'பொருள்');
});

test('text already in logical order, and other scripts, are left alone', () => {
  for (const s of ['துணை பெரு செயல் கொடு', 'Plain English 123', 'हिन्दी किताब', '']) assert.equal(toLogical(s), s);
});

test('Devanagari short i drawn before its cluster moves after it', () => {
  assert.equal(toLogical('िकताब'), 'किताब');
  assert.equal(toLogical('िस्थत'), 'स्थित');
});
