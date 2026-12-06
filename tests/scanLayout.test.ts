import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutPage } from '../src/lib/scanLayout.ts';
import { ROW_TO_SIZE, type OcrLinePx } from '../src/lib/rebuild.ts';

const W = 1000;
/** n words of equal width filling x0..x1 on a baseline; `tilt` shifts each word's bottom a little. */
function line(n: number, x0: number, x1: number, base: number, size = 22, tilt = 0, bold = false): OcrLinePx {
  const ww = (x1 - x0) / n * 0.85, gap = n > 1 ? (x1 - x0 - ww * n) / (n - 1) : 0;
  const words = Array.from({ length: n }, (_, i) => ({ text: `w${i}`, conf: 99, bold, box: { x: x0 + i * (ww + gap), y: base - size * 0.7 + i * tilt, w: ww, h: size * 0.7 } }));
  return { words, baseline: { x0, y0: base, x1, y1: base }, rowHeight: size };
}
const first = (text: string, l: OcrLinePx): OcrLinePx => ({ ...l, words: [{ ...l.words[0], text }, ...l.words.slice(1)] });

test('two columns give two segments with the same second-column x on every row', () => {
  const rows = [0, 1, 2, 3].map((i) => {
    const a = line(4, 100, 300, 200 + i * 30), b = line(4, 560 + (i % 2) * 4, 760, 200 + i * 30);
    return { words: [...a.words, ...b.words], baseline: a.baseline, rowHeight: 22 } as OcrLinePx;
  });
  const { lines } = layoutPage(rows, { pageW: W });
  assert.ok(lines.every((l) => l.segments.length === 2));
  assert.equal(new Set(lines.map((l) => l.segments[1].x0)).size, 1);
});

test('a justified paragraph flags all but the last line and finds the first-line indent', () => {
  const rows = [line(9, 150, 800, 200), line(9, 100, 800, 230), line(9, 100, 802, 260), line(9, 100, 799, 290), line(4, 100, 350, 320)];
  const { blocks, lines } = layoutPage(rows, { pageW: W });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].align, 'justified');
  assert.deepEqual(lines.map((l) => l.justified), [true, true, true, true, false]);
  assert.equal(blocks[0].indent, 50);
});

test('a centred heading is found and tilted word boxes get one baseline', () => {
  const rows = [line(3, 350, 650, 120, 30, 1.5, true), line(9, 100, 800, 200), line(9, 100, 800, 230), line(9, 100, 800, 260)];
  const { lines, blocks } = layoutPage(rows, { pageW: W });
  assert.ok(lines[0].heading && !lines[1].heading);
  assert.equal(blocks[0].align, 'center');
  const tilted = layoutPage([line(6, 100, 700, 200, 22, 1)], { pageW: W }).lines[0];
  assert.equal(typeof tilted.baseline, 'number');
  assert.ok(Math.abs(tilted.baseline - 200) <= 2.5); // median of the word baselines, not the first or last
});

test('sizes 22.0 / 22.6 / 21.8 / 30 snap to two classes', () => {
  const rows = [22, 22.6, 21.8, 30].map((s, i) => line(5, 100, 600, 100 + i * 50, s));
  const { sizes, lines } = layoutPage(rows, { pageW: W });
  assert.equal(sizes.length, 2);
  assert.equal(new Set(lines.filter((l) => l.size < 25).map((l) => l.size)).size, 1);
});

test('baselines in a block are an equal pitch apart', () => {
  const rows = [200, 231, 262.5, 293, 324.5].map((y) => line(8, 100, 700, y));
  const { lines, blocks } = layoutPage(rows, { pageW: W });
  const d = lines.slice(1).map((l, i) => l.baseline - lines[i].baseline);
  assert.ok(d.every((x) => Math.abs(x - d[0]) < 1e-9));
  assert.ok(Math.abs(blocks[0].pitch - d[0]) < 1e-9);
});

test('a hanging-indent list keeps its markers out and its text in', () => {
  const rows = [first('1.', line(8, 100, 700, 200)), line(7, 140, 700, 230), first('2.', line(8, 100, 700, 260)), line(5, 140, 500, 290)];
  const { blocks } = layoutPage(rows, { pageW: W });
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].hanging, 40);
  assert.equal(blocks[0].indent, 0);
});

test('two lines that overlap in y and x are pushed apart, not printed over each other', () => {
  const { lines } = layoutPage([line(5, 100, 600, 200), line(5, 120, 580, 206)], { pageW: W });
  assert.ok(lines[1].baseline - lines[0].baseline >= (1.15 * lines[1].size) / ROW_TO_SIZE - 1e-9);
  const side = layoutPage([line(3, 100, 300, 200), line(3, 600, 800, 206)], { pageW: W }).lines;
  assert.equal(side[1].baseline - side[0].baseline, 6); // side by side: untouched
});

test('neighbouring lines of 20 / 22 / 24 px are one size, a 32 px heading stays apart', () => {
  const rows = [20, 22, 24, 32].map((s, i) => line(5, 100, 600, 100 + i * 50, s));
  const { sizes, lines } = layoutPage(rows, { pageW: W });
  assert.equal(sizes.length, 2);
  assert.equal(new Set(lines.slice(0, 3).map((l) => l.size)).size, 1);
});
