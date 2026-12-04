import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeOcrWords } from '../src/lib/pii.ts';

const w = (text: string, x = 0.1, y = 0.1, ww = 0.2, h = 0.03) => ({ text, x, y, w: ww, h });

test('mergeOcrWords drops a genuine duplicate (same box, same text modulo case and punctuation)', () => {
  const out = mergeOcrWords([w('Smith,')], [w('smith', 0.11, 0.1, 0.19, 0.03)]);
  assert.equal(out.length, 1);
});

test('mergeOcrWords keeps an OCR word that only has junk text laid over it', () => {
  const out = mergeOcrWords([w('xxxxxxxxxxx')], [w('123-45-6789')]);
  assert.deepEqual(out.map((x) => x.text), ['xxxxxxxxxxx', '123-45-6789']);
});

test('mergeOcrWords keeps an OCR word that merely touches a matching text word', () => {
  const out = mergeOcrWords([w('secret', 0.1, 0.1, 0.5, 0.03)], [w('secret', 0.55, 0.1, 0.4, 0.03)]);
  assert.equal(out.length, 2);
});
