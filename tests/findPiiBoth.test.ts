import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findPiiBoth, type Word } from '../src/lib/pii.ts';

const row = (toks: string[], y = 0.1, x0 = 0.1, h = 0.03): Word[] => toks.map((text, i) => ({ text, x: x0 + i * 0.2, y, w: 0.18, h }));
const email = 'jane.doe@example.com';
const cover = (boxes: Word[]) => ({ x0: Math.min(...boxes.map((b) => b.x)), x1: Math.max(...boxes.map((b) => b.x + b.w)), y0: Math.min(...boxes.map((b) => b.y)), y1: Math.max(...boxes.map((b) => b.y + b.h)) });

test('junk text laid over a scanned email still yields the OCR hit', () => {
  const hits = findPiiBoth(row(['xxxxxxxxxxxxxxxxxxxx']), row([email]), ['Email']);
  assert.equal(hits.length, 1); assert.equal(hits[0].text, email);
});

test('a genuine duplicate gives one hit whose box covers both', () => {
  const hits = findPiiBoth(row([email]), [{ text: email, x: 0.09, y: 0.095, w: 0.22, h: 0.04 }], ['Email']);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].boxes.length, 1);
});

test('a hit split across sources by a hostile text layer is caught via the OCR list', () => {
  const split = [{ text: 'jane.doe@', x: 0.1, y: 0.1, w: 0.1, h: 0.03 }, { text: 'WORD', x: 0.5, y: 0.5, w: 0.1, h: 0.03 }, { text: 'example.com', x: 0.2, y: 0.1, w: 0.1, h: 0.03 }];
  const hits = findPiiBoth(split, row([email]), ['Email']);
  assert.ok(hits.some((h) => h.text === email));
});

test('the merged box is the union when OCR and text boxes differ', () => {
  const t = [{ text: email, x: 0.1, y: 0.1, w: 0.2, h: 0.03 }];
  const o = [{ text: email, x: 0.15, y: 0.09, w: 0.3, h: 0.05 }];
  const c = cover(findPiiBoth(t, o, ['Email'])[0].boxes);
  assert.ok(c.x0 <= 0.1 && c.x1 >= 0.45 - 1e-9 && c.y0 <= 0.09 && c.y1 >= 0.14 - 1e-9);
});

test('a decoy text-layer hit does not relabel or absorb the OCR hit under it', () => {
  const hits = findPiiBoth(row(['decoy@example.com']), row([email]), ['Email']);
  assert.deepEqual(hits.map((h) => h.text).sort(), ['decoy@example.com', email]);
});
