import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanSuggestion, gapChars, hiddenItems, inkColour, planText, suggestMessages } from '../src/lib/hiddenText.ts';
import type { HandRegion } from '../src/lib/shadowClean.ts';

const region = (x: number, y: number, w: number, h: number, lines: { y: number; h: number }[]): HandRegion => ({ box: { x, y, w, h }, text: lines.length > 0, lines });

test('every covered line becomes one numbered item, top to bottom; regions without text are skipped', () => {
  const items = hiddenItems([region(100, 300, 50, 80, [{ y: 310, h: 20 }]), region(0, 0, 40, 40, []), region(10, 50, 60, 120, [{ y: 60, h: 18 }, { y: 100, h: 18 }])]);
  assert.deepEqual(items.map((i) => [i.id, i.box.y, i.box.x, i.box.w, i.box.h]), [[1, 60, 10, 60, 18], [2, 100, 10, 60, 18], [3, 310, 100, 50, 20]]);
});

test('font size follows the line height and the baseline sits near the bottom of the ink rows', () => {
  const { size, baseline } = planText({ x: 0, y: 100, w: 80, h: 28 });
  assert.ok(size > 28 && size < 32, `size ${size}`);
  assert.ok(baseline > 120 && baseline < 124, `baseline ${baseline}`);
  assert.equal(planText({ x: 0, y: 0, w: 5, h: 2 }).size, 8);
});

test('ink colour is the dark text beside the gap, not the paper', () => {
  const w = 200, h = 40, data = new Uint8ClampedArray(w * h * 4).fill(250);
  for (let y = 10; y < 20; y++) for (let x = 0; x < w; x++) if (x % 4 < 2) data.set([20, 30, 90, 255], (y * w + x) * 4);
  assert.deepEqual(inkColour({ data, width: w, height: h }, { x: 80, y: 10, w: 40, h: 10 }), [20, 30, 90]);
});

test('the prompt carries only the text around the gap and its size', () => {
  const [sys, user] = suggestMessages('The  meeting is on', 'at noon.', 12);
  assert.match(sys.content, /only the missing words/);
  assert.ok(user.content.includes('"The meeting is on"') && user.content.includes('"at noon."') && user.content.includes('12 characters'));
  assert.ok(gapChars({ x: 0, y: 0, w: 200, h: 20 }) > 10);
});

test('an answer becomes one plain editable line, capped to what the gap can hold', () => {
  assert.equal(cleanSuggestion('<think>hmm</think>\n"Tuesday morning"\nBecause...', 20), 'Tuesday morning');
  assert.equal(cleanSuggestion('Missing words: **next Friday**', 20), 'next Friday');
  assert.equal(cleanSuggestion('', 20), '');
  assert.ok(cleanSuggestion('one two three four five six seven eight nine ten', 10).length <= 16);
});

test('control and format characters, such as a right-to-left override, never reach a suggestion or the prompt', () => {
  assert.equal(cleanSuggestion('next\u202e Friday\u200b\u0007', 20), 'next Friday');
  const [, user] = suggestMessages('say "hi"\u202e \u201cthere\u201d', 'x\u0000y', 5);
  assert.ok(!/[\u202e\u0000]/.test(user.content));
  assert.equal(user.content.split('"').length, 5, 'only the two pairs of quotes the template adds');
});
