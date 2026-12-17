import { test } from 'node:test';
import assert from 'node:assert/strict';
import { smoothBold } from '../src/lib/rebuildFaces.ts';
import { applyEdits, changeMarks, confirmChoice, confirmSummary, pageInk, pageItems, printedDashes, rulesOnEdge, toInk, extendEdges, findDashRows, findFigures, findFills, findRules, inkColor, inkMask, joinBoxes, keepAsPixels, lineSize, lostDecimals, dropRepeats, splitColumns, mergeReadings, onPaper, paperMask, planPage, prepForOcr, secondReading, separate, snapGrid, whitenPaper, type Box, type OcrWordPx } from '../src/lib/rebuild.ts';

const word = (text: string, conf: number, x = 10, y = 10, w = 60, h = 20): OcrWordPx => ({ text, conf, box: { x, y, w, h } });
const mask = (w: number, h: number, ...ink: Box[]) => {
  const m = new Uint8Array(w * h);
  for (const b of ink) for (let y = b.y; y < b.y + b.h; y++) m.fill(1, y * w + b.x, y * w + b.x + b.w);
  return m;
};
const unit = (t: string) => t.length * 0.5;

test('keepAsPixels: low confidence, shaky amounts, missing glyphs and oversized boxes stay pixels', () => {
  assert.equal(keepAsPixels(word('₹1,250.00', 90), true, 20), true);
  assert.equal(keepAsPixels(word('₹1,250.00', 95), true, 20), false);
  assert.equal(keepAsPixels(word('Invoice', 90), true, 20), false);
  assert.equal(keepAsPixels(word('Invoice', 84), true, 20), true);
  assert.equal(keepAsPixels(word('Invoice', 99), false, 20), true);
  assert.equal(keepAsPixels(word('Invoice', 99, 0, 0, 60, 51), true, 20), true);
});

test('planPage keeps unsure words as pixels with no text under them, and never changes text', () => {
  const w = 400, h = 200, m = mask(w, h), rgba = new Uint8ClampedArray(w * h * 4);
  const line = (words: OcrWordPx[]) => ({ words, baseline: { x0: 0, y0: 28, x1: 400, y1: 28 }, rowHeight: 23 });
  const p = planPage([line([word('Teh', 96, 10), word('blurry', 60, 80), word('qty', 95, 150)]), line([word('??', 20, 10, 60), word('smudge', 49, 80, 60), word('ok', 96, 150, 60)])], m, rgba, w, h, () => true, unit, m, true);
  assert.deepEqual(p.words.map((x) => x.text), ['Teh', 'qty']);
  assert.equal(p.words[0].baseY, 28);
  assert.equal(p.patches.length, 2, 'one word, then the whole second line');
  assert.ok(p.patches.every((x) => !('hidden' in x)), 'a cover in Edit PDF must leave nothing extractable');
  assert.ok(p.patches[1].w > 190);
});

test('planPage: a lone mark read in the margin beyond the text (scanner-edge shadow) is an edge mark, not typed', () => {
  const w = 1000, h = 400, m = mask(w, h), rgba = new Uint8ClampedArray(w * h * 4);
  const line = (words: OcrWordPx[]) => ({ words, baseline: { x0: 0, y0: words[0].box.y + 20, x1: w, y1: words[0].box.y + 20 }, rowHeight: 23 });
  const body = [line([word('Thanks', 96, 100, 10), word('for', 96, 180, 10), word('all', 96, 600, 10)]), line([word('Total:', 96, 100, 60), word('1.00', 96, 560, 60, 80), word('|', 97, 978, 60, 4)])];
  const p = planPage([...body, line([word('1', 96, 960, 200, 10)]), line([word('|', 97, 975, 120, 4)]), line([word('2', 96, 480, 300, 10)]), line([word('3', 96, 850, 340, 10)])], m, rgba, w, h, () => true, unit);
  assert.deepEqual(p.words.map((x) => x.text), ['Thanks', 'for', 'all', 'Total:', '1.00', '2', '3'], 'a centred page number, and one in the margin but off the edge strip, stay typed');
  assert.equal(p.edge?.length, 3, 'the lone marks and the one joined onto a text line are edge marks, kept as pictures until removed');
});

test('findRules: finds both directions, bridges small gaps, ignores strokes inside text and thick blocks', () => {
  const w = 1000, h = 600;
  const m = mask(w, h, { x: 100, y: 100, w: 200, h: 2 }, { x: 304, y: 100, w: 200, h: 2 }, { x: 800, y: 50, w: 3, h: 300 }, { x: 100, y: 400, w: 100, h: 40 }, { x: 610, y: 210, w: 60, h: 3 });
  const rules = findRules(m, w, h, [{ x: 600, y: 200, w: 100, h: 30 }]);
  assert.deepEqual(rules.map((r) => [r.x0, Math.round(r.y0), r.x1, Math.round(r.y1)]), [[100, 101, 504, 101], [801, 50, 801, 350]]);
});

test('findRules keeps an underline that runs past the text box above it in one piece', () => {
  const w = 1000, h = 100;
  const rules = findRules(mask(w, h, { x: 50, y: 40, w: 400, h: 2 }), w, h, [{ x: 100, y: 10, w: 100, h: 35 }]);
  assert.equal(rules.length, 1);
  assert.deepEqual([rules[0].x0, rules[0].x1], [50, 450]);
});

test('findFigures: boxes uncovered ink, skips text, specks and rules', () => {
  const w = 400, h = 300;
  const m = mask(w, h, { x: 200, y: 100, w: 60, h: 40 }, { x: 22, y: 22, w: 50, h: 15 }, { x: 350, y: 250, w: 4, h: 4 }, { x: 20, y: 200, w: 300, h: 2 });
  const figs = findFigures(m, w, h, [{ x: 20, y: 20, w: 60, h: 20 }], [{ x0: 20, y0: 201, x1: 320, y1: 201, t: 2 }]);
  assert.equal(figs.length, 1);
  assert.ok(figs[0].x <= 200 && figs[0].y <= 100 && figs[0].x + figs[0].w >= 260 && figs[0].y + figs[0].h >= 140);
});

test('lineSize takes the smaller of row height and measured width', () => {
  assert.equal(lineSize(17.6, [word('abcd', 99, 0, 0, 100)], unit), 20);
  assert.equal(lineSize(17.6, [word('abcd', 99, 0, 0, 20)], unit), 10);
  assert.equal(lineSize(17.6, [], unit), 20);
});

test('inkColor, inkMask and whitenPaper', () => {
  const m = inkMask([0, 159, 160, 255], 4, 1);
  assert.deepEqual([...m], [1, 1, 0, 0]);
  const box = { x: 0, y: 0, w: 4, h: 1 };
  assert.deepEqual(inkColor(new Uint8ClampedArray([60, 55, 50, 255, 60, 55, 50, 255]), m, 4, box), [28, 30, 34]);
  assert.deepEqual(inkColor(new Uint8ClampedArray([20, 30, 180, 255, 20, 30, 180, 255]), m, 4, box), [20, 30, 180]);
  const img = { data: new Uint8ClampedArray([230, 228, 220, 255, 100, 100, 100, 255]) };
  whitenPaper(img);
  assert.deepEqual([...img.data], [255, 255, 255, 255, 100, 100, 100, 255]);
});

const solid = (w: number, h: number, c: number[]) => ({ width: w, height: h, data: new Uint8ClampedArray(Array.from({ length: w * h }, () => [...c, 255]).flat()) });
const paint = (img: ReturnType<typeof solid>, b: Box, c: number[]) => { for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) img.data.set([...c, 255], (y * img.width + x) * 4); };

test('findFills keeps flat rectangles in their colour, ignores round shapes; separate makes white-on-dark text a mark', () => {
  const raw = solid(400, 300, [240, 238, 230]);
  paint(raw, { x: 40, y: 40, w: 240, h: 56 }, [20, 40, 90]);
  paint(raw, { x: 80, y: 60, w: 60, h: 6 }, [240, 238, 230]); // light text on it
  paint(raw, { x: 40, y: 160, w: 200, h: 48 }, [212, 210, 203]); // light grey table header
  for (let y = 220; y < 290; y++) for (let x = 300; x < 370; x++) if ((x - 335) ** 2 + (y - 255) ** 2 < 35 ** 2) raw.data.set([200, 30, 30, 255], (y * 400 + x) * 4);
  const fills = findFills(raw);
  assert.deepEqual(fills.map((f) => [f.x, f.y, f.w, f.h]), [[40, 40, 240, 56], [40, 160, 200, 48]]);
  assert.ok(fills[0].color[2] > fills[0].color[0] + 50);
  assert.ok(fills[1].color[0] < 235);
  const clean = { ...raw, data: raw.data.slice() }, flat = separate(raw, clean, fills);
  const at = (img: { data: Uint8ClampedArray }, x: number, y: number) => img.data[(y * 400 + x) * 4];
  assert.equal(at(flat, 60, 50), 255, 'fill background is not a mark');
  assert.ok(at(flat, 100, 62) < 100, 'white text on dark is a mark');
  assert.ok(at(clean, 100, 62) > 240);
});

test('findFills drops boxes beyond the sheet and near-white tints, keeps a real header fill', () => {
  const raw = solid(400, 300, [170, 150, 120]); // desk
  paint(raw, { x: 80, y: 0, w: 320, h: 300 }, [225, 225, 225]); // sheet
  paint(raw, { x: 8, y: 100, w: 48, h: 80 }, [110, 90, 80]); // stain on the desk
  paint(raw, { x: 120, y: 40, w: 160, h: 40 }, [250, 250, 240]); // tint round a word
  paint(raw, { x: 120, y: 160, w: 200, h: 48 }, [20, 40, 90]); // header
  assert.deepEqual(findFills(raw).map((f) => [f.x, f.y, f.w, f.h]), [[120, 160, 200, 48]]);
});

test('paperMask finds the sheet, fills holes, and planPage drops figures and rules outside it', () => {
  const w = 400, h = 300, img = solid(w, h, [120, 100, 80]);
  paint(img, { x: 80, y: 0, w: 320, h: 300 }, [250, 250, 250]);
  paint(img, { x: 200, y: 100, w: 40, h: 40 }, [20, 40, 90]); // dark fill inside the sheet is paper
  const sheet = paperMask(img);
  assert.equal(onPaper(sheet, w, h, { x: 0, y: 0, w: 60, h: 300 }), 0);
  assert.equal(onPaper(sheet, w, h, { x: 200, y: 100, w: 40, h: 40 }), 1);
  const m = mask(w, h, { x: 10, y: 50, w: 50, h: 40 }, { x: 10, y: 200, w: 60, h: 3 }, { x: 120, y: 50, w: 50, h: 40 });
  const p = planPage([], m, img.data, w, h, () => true, unit);
  assert.deepEqual(p.figures.map((b) => b.x > 80), [true]);
  assert.equal(p.rules.length, 0);
});

test('planPage keeps each word with its own colour and its place in the layout', () => {
  const w = 600, h = 100, rgba = new Uint8ClampedArray(w * h * 4), m = mask(w, h);
  const ink = (b: Box, c: number[]) => { for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) { m[y * w + x] = 1; rgba.set(c, (y * w + x) * 4); } };
  const words = [word('abcd', 99, 10, 10, 40), word('ef', 99, 60, 10, 20), word('red', 99, 90, 10, 30), word('white', 99, 130, 10, 50)];
  ink(words[0].box, [10, 10, 10]); ink(words[1].box, [10, 10, 10]); ink(words[2].box, [200, 20, 20]); ink(words[3].box, [250, 250, 250]);
  const p = planPage([{ words, baseline: { x0: 0, y0: 28, x1: 600, y1: 28 }, rowHeight: 17.6 }], m, rgba, w, h, () => true, unit);
  assert.deepEqual(p.words.map((x) => [x.text, x.color]), [['abcd', [28, 30, 34]], ['ef', [28, 30, 34]], ['red', [200, 20, 20]], ['white', [255, 255, 255]]]);
  assert.deepEqual(p.words.map((x) => [x.line, x.at]), [[0, 0], [0, 1], [0, 2], [0, 3]]);
  assert.equal(p.layout.lines[0].segments.length, 1);
});

test('planPage: a patch stays inside its line band and moves with its line when the layout pushes that line down', () => {
  const w = 500, h = 200, m = mask(w, h), rgba = new Uint8ClampedArray(w * h * 4);
  const line = (y: number, tall: Box) => ({ words: [word('abc', 99, 250, y - 18, 60, 20), { ...word('zz', 20), box: tall }], baseline: { x0: 0, y0: y, x1: 500, y1: y }, rowHeight: 20 });
  const p = planPage([line(28, { x: 300, y: 10, w: 60, h: 60 }), line(33, { x: 300, y: 15, w: 60, h: 20 })], m, rgba, w, h, () => true, unit);
  const [spanning, small] = p.patches;
  assert.ok(spanning.y + spanning.h <= 28 + 0.35 * 20 + 1e-9, 'a box spanning two rows is cut at the row band');
  assert.deepEqual([spanning.line, small.line], [0, 1]);
  assert.ok(small.dy! > 0, 'the second line was pushed down, its patch goes with it');
});

test('a picture far to the left of a line of words keeps its own baseline', () => {
  // the dotted leader beside the signature at the foot of page 8 of the real sample: its line of words starts far right
  const w = 500, h = 200, m = mask(w, h), rgba = new Uint8ClampedArray(w * h * 4);
  const leader = { ...word('zz', 20), box: { x: 20, y: 150, w: 60, h: 13 } };
  const row = (y: number) => ({ words: [word('abc', 99, 380, y - 18, 60, 20), ...(y === 150 ? [leader] : [])], baseline: { x0: 0, y0: y, x1: 500, y1: y }, rowHeight: 20 });
  const p = planPage([row(60), row(150)], m, rgba, w, h, () => true, unit);
  const dots = p.patches.find((o) => o.y !== undefined && o.w === 64)!;
  assert.notEqual(dots.line, 0, 'the leader is not on the first line (it is now a line of its own: far from the words, the line is cut)');
  assert.equal(dots.dy, undefined, 'but a line of words at the far right does not drag it down');
});

test('planPage lists a line of unreadable edge junk as an item: kept by default, removed only once chosen', () => {
  const w = 500, h = 200, m = mask(w, h), rgba = new Uint8ClampedArray(w * h * 4);
  const row = (y: number, words: OcrWordPx[]) => ({ words, baseline: { x0: 0, y0: y, x1: 500, y1: y }, rowHeight: 20 });
  const p = planPage([row(28, [word('Hello', 99, 10, 10), word('world', 99, 80, 10)]), row(90, [word('x', 10, 10, 72), word('y', 20, 80, 72), word('Hello', 99, 150, 72)]), row(150, [word('x', 10, 10, 132), word('y', 20, 80, 132), word('q', 70, 150, 132)])], m, rgba, w, h, () => true, unit);
  assert.deepEqual(p.words.map((x) => x.text), ['Hello', 'world', 'Hello']);
  const item = pageItems(p, 0).find((i) => i.kind === 'junk')!;
  assert.ok(item && item.box.y >= 100 && item.box.y < 150, 'the junk line is an item with its own box');
  assert.equal(item.fallback, 'picture');
  assert.equal(item.suggest, 'dust');
  assert.deepEqual(item.options.sort(), ['dust', 'picture', 'text']);
  assert.ok(def(p).patches.some((b) => b.y >= 100), 'kept as a picture by default');
  assert.equal(def(p).dust.length, 0);
  const gone = applyEdits(p, new Map([[item.id, { text: '', confirmed: true, choice: 'dust' as const }]]), 0, () => true);
  assert.equal(gone.dust.length, 1);
  assert.ok(gone.patches.every((b) => b.y < 120), 'removed once the person chooses it');
  const typed = applyEdits(p, new Map([[item.id, { text: 'x y q', confirmed: true, choice: 'text' as const }]]), 0, () => true);
  assert.equal(typed.extra.length, 1);
});

test('more than 4 specks, dots and junk lines are offered as one group', () => {
  const { w, h, rgba } = page(800, 600), m = mask(w, h);
  const specks = Array.from({ length: 45 }, (_, i) => row([word('.', 70, 20 + (i % 9) * 80, 40 + ((i / 9) | 0) * 100, 6, 6)], 46 + ((i / 9) | 0) * 100));
  const p = planPage([row(Array.from({ length: 80 }, (_, i) => word('Invoice', 96, 10 + (i % 10) * 70, 10, 60, 20))), ...specks], m, rgba, w, h, () => true, unit);
  const items = pageItems(p, 0), group = items.find((i) => i.kind === 'group')!;
  assert.ok(group && items.every((i) => i.kind !== 'dust'), 'the specks fold into the group');
  assert.equal(group.fallback, 'picture');
  assert.equal(def(p).dust.length, 0);
  assert.equal(applyEdits(p, new Map([[group.id, { text: '', confirmed: true, choice: 'dust' as const }]]), 0, () => true).dust.length, p.words.filter((x) => x.speck).length);
});

test('planPage: a page of many long lines is a drawing; a page of typed words is not', () => {
  const w = 800, h = 600, rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  const lines = Array.from({ length: 16 }, (_, i) => [{ x: 40, y: 30 + i * 32, w: 720, h: 2 }, { x: 40 + i * 45, y: 30, w: 2, h: 540 }]).flat();
  const art = planPage([{ words: [word('A', 90, 300, 100, 14, 20)], baseline: { x0: 0, y0: 118, x1: 800, y1: 118 }, rowHeight: 20 }], mask(w, h, ...lines), rgba, w, h, () => true, unit);
  assert.equal(art.drawing, true);
  const ink = [{ x: 10, y: 10, w: 60, h: 20 }, { x: 80, y: 10, w: 60, h: 20 }];
  const text = planPage([{ words: [word('hello', 99, 10, 10), word('there', 99, 80, 10)], baseline: { x0: 0, y0: 28, x1: 800, y1: 28 }, rowHeight: 20 }], mask(w, h, ...ink), rgba, w, h, () => true, unit);
  assert.equal(text.drawing, false);
});

test('extendEdges fills the white wedges left by deskewing with the paper beside them', () => {
  const img = solid(80, 80, [230, 226, 215]);
  paint(img, { x: 0, y: 0, w: 6, h: 20 }, [255, 255, 255]);
  extendEdges(img, 0.1);
  assert.deepEqual([...img.data.slice(0, 3)], [230, 226, 215]);
});

test('extendEdges fills only the true wedge and never with ink or a dark tone', () => {
  const img = solid(200, 200, [255, 255, 255]);
  paint(img, { x: 3, y: 0, w: 197, h: 200 }, [230, 226, 215]); // 3 px wedge at the left, margin-free paper
  paint(img, { x: 3, y: 0, w: 40, h: 30 }, [40, 40, 40]); // dark text right at the edge
  extendEdges(img, 0.01);
  const px = (x: number, y: number) => img.data[(y * 200 + x) * 4];
  assert.equal(px(0, 100), 230); // wedge filled with paper
  assert.equal(px(0, 10), 255); // beside ink: left untouched, not dark
  assert.ok(Array.from({ length: 200 * 200 }, (_, p) => img.data[p * 4]).every((v, p) => v >= 170 || (p % 200 >= 3 && p % 200 < 43 && p < 200 * 30)));
  const wide = solid(400, 50, [255, 255, 255]);
  paint(wide, { x: 60, y: 0, w: 340, h: 50 }, [230, 226, 215]); // 60 px white margin: only a wedge-sized run is filled
  extendEdges(wide, 0.01);
  assert.deepEqual([0, 2, 3, 30].map((x) => wide.data[(25 * 400 + x) * 4]), [230, 230, 255, 255]);
});

test('findRules does not draw a line down the middle of a solid round shape', () => {
  const m = mask(400, 400);
  for (let y = 0; y < 400; y++) for (let x = 0; x < 400; x++) if ((x - 200) ** 2 + (y - 200) ** 2 < 45 ** 2) m[y * 400 + x] = 1;
  assert.deepEqual(findRules(m, 400, 400, []), []);
});

test('prepForOcr turns a faint glyph into black on clean white, enlarged', () => {
  const w = 120, h = 60, g = new Float32Array(w * h).fill(235);
  for (let y = 20; y < 40; y++) g.fill(190, y * w + 50, y * w + 54);
  const p = prepForOcr(g, w, h, 20);
  assert.deepEqual([p.scale, p.width, p.height], [2, 240, 120]);
  assert.equal(p.data[60 * 240 + 104], 0);
  assert.equal(p.data[60 * 240 + 20], 255);
  assert.equal(p.data[60 * 240 + 90], 255);
  assert.ok(p.data.every((v) => v === 0 || v === 255));
  assert.equal(prepForOcr(g, w, h, 12).scale, 3);
});

test('mergeReadings: a lone retry never becomes sure, agreement does', () => {
  const first = word('S-2O,', 50);
  const lone = mergeReadings(first, [{ text: 'S-20,\n', conf: 96 }, { text: '5-20', conf: 40 }]);
  assert.deepEqual([lone.text, lone.conf, lone.agreed, lone.alts], ['S-20,', 84, false, ['S-2O,', '5-20']]);
  const two = mergeReadings(first, [{ text: 'S-20,', conf: 96 }, { text: 'S-20,', conf: 90 }]);
  assert.deepEqual([two.conf, two.agreed], [96, true]);
});

test('planPage types unsure words one by one, unflagged; unreadable marks stay pictures', () => {
  const w = 600, h = 100, rgba = new Uint8ClampedArray(w * h * 4), m = mask(w, h, { x: 5, y: 5, w: 300, h: 30 });
  const words = [word('Ref', 96, 10, 10, 30), word('A1', 80, 50, 10, 20), word('B2', 80, 80, 10, 20), word('xq', 20, 200, 10, 20), word('~', 40, 240, 10, 10), word('ok', 20, 260, 10, 20)];
  words[5].agreed = true;
  words[1].alts = ['AI'];
  const line = { words, baseline: { x0: 0, y0: 28, x1: 600, y1: 28 }, rowHeight: 17.6 };
  const p = planPage([line], m, rgba, w, h, () => true, unit);
  assert.deepEqual(p.words.map((x) => [x.id, x.text, !!x.unsure]), [[0, 'Ref', false], [1, 'A1', true], [2, 'B2', true], [3, 'ok', true]]);
  assert.deepEqual(p.words[1].alts, ['AI']);
  assert.equal(p.patches.length, 2);
  // typed words, unsure ones included, are not also boxed as pictures
  assert.ok(p.figures.every((f) => f.y + f.h <= 100));
  const old = planPage([line], m, rgba, w, h, () => true, unit, m, true);
  assert.deepEqual(old.words.map((x) => x.text), []);
  assert.equal(old.patches.length, 1, 'more than half unsure: the whole line stays a picture');
});

test('planPage does not type specks, bars or a signature read as a letter', () => {
  const w = 600, h = 400, rgba = new Uint8ClampedArray(w * h * 4), m = mask(w, h);
  const line = (words: OcrWordPx[]) => ({ words, baseline: { x0: 0, y0: 28, x1: 600, y1: 28 }, rowHeight: 17.6 });
  const p = planPage([line([word('one', 96, 10), word('two', 96, 80), word('see', 96, 150)]), line([word('|', 85, 10, 60, 2, 3), word('re', 70, 40, 60, 16, 9)]), line([word('A', 72, 10, 100, 110, 90)])], m, rgba, w, h, () => true, unit);
  assert.deepEqual(p.words.map((x) => x.text).join(' '), 'one two see');
  assert.equal(p.patches.length, 3);
});

test('findRules: a dashed line stays one dashed rule, a double rule two, a thin edge line is kept', () => {
  const w = 1000, h = 600;
  const dashes = Array.from({ length: 30 }, (_, i) => ({ x: 100 + i * 20, y: 100, w: 12, h: 2 }));
  const m = mask(w, h, ...dashes, { x: 100, y: 200, w: 500, h: 2 }, { x: 100, y: 205, w: 500, h: 2 }, { x: 100, y: 2, w: 600, h: 2 }, { x: 100, y: 595, w: 600, h: 5 });
  const rules = findRules(m, w, h, []);
  assert.deepEqual(rules.map((r) => [r.x0, Math.floor(r.y0), r.x1, !!r.dash]), [[100, 2, 700, false], [100, 200, 600, false], [100, 205, 600, false], [100, 100, 692, true]]);
  const [on, off] = rules[3].dash!;
  assert.ok(Math.abs(on - 12) < 1 && Math.abs(off - 8) < 1);
});

test('a closed box of four lines becomes one rectangle', () => {
  const m = mask(500, 400, { x: 100, y: 100, w: 202, h: 2 }, { x: 100, y: 250, w: 202, h: 2 }, { x: 100, y: 100, w: 2, h: 152 }, { x: 300, y: 100, w: 2, h: 152 });
  const { rules, boxes } = joinBoxes(findRules(m, 500, 400, []));
  assert.deepEqual([rules.length, boxes.length], [0, 1]);
  assert.deepEqual([boxes[0].x, boxes[0].y, boxes[0].w, boxes[0].h].map(Math.round), [101, 101, 200, 150]);
});

const rate = (text: string, over: number) => ({ word: word(text, 90), over, step: 1.5, shape: 0 });
const line = (...ws: OcrWordPx[]) => ({ words: ws, baseline: { x0: 0, y0: 0, x1: 0, y1: 0 }, rowHeight: 20 });

test('smoothBold: a short word needs more ink than a long one, and a lone heavy word is dropped', () => {
  const a = [rate('and', 1.3), rate('which', 1.3), rate('plain', 1), rate('words', 1), rate('here', 1)];
  smoothBold(a, [line(...a.map((r) => r.word))]);
  assert.deepEqual(a.map((r) => !!r.word.bold), [false, false, false, false, false]); // 'which' has no bold neighbour
});

test('smoothBold: neighbours keep each other bold and a mostly bold line turns bold throughout', () => {
  const a = [rate('Total', 1.4), rate('amount', 1.4), rate('due', 1), rate('on', 1), rate('receipt', 1), rate('today', 1)];
  smoothBold(a, [line(...a.map((r) => r.word))]);
  assert.deepEqual(a.map((r) => !!r.word.bold), [true, true, false, false, false, false]);
  const b = [rate('Total', 1.4), rate('amount', 1.4), rate('payable', 1.4), rate('in', 1)];
  const c = ['due', 'on', 'receipt', 'today', 'here', 'now'].map((t) => rate(t, 1));
  smoothBold([...b, ...c], [line(...b.map((r) => r.word)), line(...c.map((r) => r.word))]);
  assert.ok(b.every((r) => r.word.bold)); // 3 of 4 bold
});

test('smoothBold: a one-word line may be bold on its own', () => {
  const a = [rate('Invoice', 1.4), rate('x', 1), rate('y', 1), rate('z', 1)];
  smoothBold(a, [line(a[0].word), line(...a.slice(1).map((r) => r.word))]);
  assert.equal(a[0].word.bold, true);
});

const rule = (x0: number, y0: number, x1: number, y1: number, dash?: [number, number]) => ({ x0, y0, x1, y1, t: 2, ...(dash && { dash }) });

test('snapGrid turns slanted, split and dashed table lines into a straight grid', () => {
  const rules = [
    rule(100, 200, 300, 200), rule(310, 203, 500, 203), // one row line, split and slanted
    rule(100, 400, 500, 400, [6, 4]), rule(100, 401, 200, 401),
    rule(100, 600, 500, 600),
    rule(100, 200, 100, 600), rule(300, 200, 300, 350), rule(302, 360, 302, 600), rule(500, 200, 500, 600),
    rule(200, 450, 260, 450, [3, 3]), // dashed fragment inside the table
  ];
  const out = snapGrid(rules, 700, 800);
  assert.equal(out.filter((r) => r.dash).length, 0);
  const across = out.filter((r) => r.y0 === r.y1), down = out.filter((r) => r.x0 === r.x1);
  assert.equal(across.length, 3);
  assert.equal(down.length, 3);
  for (const r of across) assert.deepEqual([r.x0, r.x1], [100, 500]);
  for (const r of down) assert.deepEqual([r.y0, r.y1], [200, 600]);
});

test('snapGrid leaves a lone underline and a table with too few lines alone', () => {
  const under = [rule(100, 300, 400, 300)];
  assert.deepEqual(snapGrid(under, 700, 800), under);
  const few = [rule(100, 200, 500, 200), rule(100, 400, 500, 400), rule(100, 200, 100, 400), rule(500, 200, 500, 400), rule(200, 300, 260, 300, [3, 3])];
  assert.deepEqual(snapGrid(few, 700, 800), few);
});

test('snapGrid leaves a drawing with dozens of long strokes each way alone', () => {
  const drawing = [
    ...Array.from({ length: 14 }, (_, i) => rule(100, 100 + i * 30, 600, 100 + i * 30)),
    ...Array.from({ length: 14 }, (_, i) => rule(100 + i * 30, 100, 100 + i * 30, 700)),
  ];
  assert.deepEqual(snapGrid(drawing, 700, 800), drawing);
});

test('smoothBold: a word only a little heavier than its own line is not bold', () => {
  const a = [rate('as', 1.5), rate('per', 1.5), rate('the', 1.45), rate('plan', 1.4), rate('given', 1.4), rate('here', 1.4)];
  smoothBold(a, [line(...a.map((r) => r.word))]);
  assert.ok(a.every((r) => !r.word.bold), 'a whole line at one weight is not marked bold word by word');
});

test('smoothBold: a tall box is never bold, and a short run on a long line needs 1.4x', () => {
  const a = [rate('as', 1), rate('per', 1), rate('the', 1), rate('plan', 1), rate('given', 1.5), rate('here', 1.5)];
  a[4].word.box.h = 40; a[5].word.box.h = 40; // row-spanning boxes twice the line's usual height
  smoothBold(a, [line(...a.map((r) => r.word))]);
  assert.ok(a.every((r) => !r.word.bold));
  const b = [rate('as', 1), rate('per', 1), rate('the', 1), rate('plan', 1), rate('Given', 1.35), rate('Here', 1.35)];
  smoothBold(b, [line(...b.map((r) => r.word))]);
  assert.ok(b.every((r) => !r.word.bold), '1.35x is enough on a short line, not for a pair on a six-word line');
  const c = [rate('as', 1), rate('per', 1), rate('the', 1), rate('plan', 1), rate('Given', 1.5), rate('Here', 1.5)];
  smoothBold(c, [line(...c.map((r) => r.word))]);
  assert.deepEqual(c.map((r) => !!r.word.bold), [false, false, false, false, true, true]);
});

const page = (w: number, h: number) => ({ w, h, rgba: new Uint8ClampedArray(w * h * 4).fill(255) });
const row = (words: OcrWordPx[], y0 = 28) => ({ words, baseline: { x0: 0, y0, x1: 600, y1: y0 }, rowHeight: 23 });

test('a lone low-confidence speck is only suggested as dust: kept as a picture until the person confirms', () => {
  const { w, h, rgba } = page(600, 300), m = mask(w, h);
  const p = planPage([row([word('Invoice', 96, 10, 10, 80, 20), word('total', 96, 100, 10, 50, 20)]), row([word('.', 70, 300, 150, 6, 6)], 156)], m, rgba, w, h, () => true, unit);
  const dot = p.words.find((x) => x.text === '.')!;
  assert.ok(dot.unsure && dot.speck);
  assert.ok(!p.words.find((x) => x.text === 'Invoice')!.speck);
  const items = pageItems(p, 0), item = items.find((i) => i.id === `0-${dot.id}`)!;
  assert.equal(item.kind, 'dust');
  assert.equal(item.suggest, 'dust');
  assert.equal(item.fallback, 'picture');
  const kept = applyEdits(p, new Map(), 0, () => true);
  assert.deepEqual(kept.words.map((x) => x.text), ['Invoice', 'total']);
  assert.equal(kept.dust.length, 0, 'a suggestion removes nothing');
  assert.equal(kept.patches.length, 1, 'its pixels stay as a picture');
  const typed = applyEdits(p, new Map([[`0-${dot.id}`, { text: '.', confirmed: true, choice: 'text' }]]), 0, () => true);
  assert.ok(typed.words.some((x) => x.text === '.') && !typed.dust.length && !typed.patches.length);
  const gone = applyEdits(p, new Map([[`0-${dot.id}`, { text: '.', confirmed: true, choice: 'dust' }]]), 0, () => true);
  assert.ok(!gone.words.some((x) => x.text === '.'));
  assert.equal(gone.dust.length, 1);
  assert.equal(gone.patches.length, 0, 'confirmed dust is removed with no picture');
});

test('a small dot and a kept symbol are listed, kept by default, and can be removed or typed', () => {
  const { w, h, rgba } = page(600, 400), blot = { x: 400, y: 300, w: 5, h: 5 }, m = mask(w, h, blot, { x: 10, y: 10, w: 130, h: 20 });
  const p = planPage([row([word('Invoice', 96, 10, 10, 80, 20), word('total', 96, 100, 10, 50, 20), word('§', 40, 200, 10, 12, 20)])], m, rgba, w, h, () => true, unit, m);
  const dot = pageItems(p, 0).find((i) => i.kind === 'dot' && i.id.startsWith('0-f'))!;
  assert.ok(dot, 'an ink dot outside any word becomes a listed picture');
  assert.equal(dot.fallback, 'picture');
  const sym = pageItems(p, 0).find((i) => i.id.startsWith('0-p'))!;
  assert.ok(sym.options.includes('text') && sym.text === '§');
  const def = applyEdits(p, new Map(), 0, () => true);
  assert.equal(def.figures.length, p.figures.length, 'every figure is kept by default');
  assert.equal(def.patches.length, p.patches.length);
  assert.equal(def.extra.length, 0);
  const typed = applyEdits(p, new Map([[sym.id, { text: '§', confirmed: true, choice: 'text' as const }]]), 0, () => true);
  assert.equal(typed.extra.length, 1);
  assert.equal(typed.patches.length, p.patches.length - 1);
  const gone = applyEdits(p, new Map([[dot.id, { text: '', confirmed: true, choice: 'dust' as const }]]), 0, () => true);
  assert.equal(gone.figures.length, p.figures.length - 1);
  assert.equal(gone.dust.length, 1);
});

test('typed dashes become a rule that a person can keep as a picture, and the preview marks are separate from the plan', () => {
  const { w, h, rgba } = page(600, 300), m = mask(w, h);
  const p = planPage([row([word('Name', 96, 10, 10, 60, 20), word('--------', 90, 100, 10, 200, 8)])], m, rgba, w, h, () => true, unit);
  const it = pageItems(p, 0).find((i) => i.kind === 'rule')!;
  assert.ok(it && it.fallback === 'picture' && it.suggest === 'rule' && it.box.w > 100);
  assert.deepEqual([...it.options], ['rule', 'picture']);
  assert.equal(def(p).rules.length, p.rules.length - 1, 'the scan stays until the straight line is chosen');
  assert.equal(def(p).patches.length, 1);
  const straight = applyEdits(p, new Map([[it.id, { text: '', confirmed: true, choice: 'rule' as const }]]), 0, () => true);
  assert.equal(straight.rules.length, p.rules.length);
  assert.equal(straight.patches.length, 0);
  const marks = changeMarks({ ...p, w, h }, straight);
  assert.ok(marks.some((x) => x.kind === 'text') && marks.some((x) => x.kind === 'rule'));
  assert.deepEqual(changeMarks({ ...p, w, h, drawing: true }, def(p)).map((x) => x.kind), ['drawing']);
});
const def = (p: Parameters<typeof applyEdits>[0]) => applyEdits(p, new Map(), 0, () => true);

test('a dashed rule of slanted pieces becomes one straight dashed rule, and its pieces are covered', () => {
  const w = 600, h = 200, pieces: Box[] = [];
  for (let i = 0; i < 20; i++) pieces.push({ x: 40 + i * 20, y: 100 + Math.round(i * 0.9), w: 12, h: 3 }); // ~2.6 degrees
  const r = findDashRows(mask(w, h, ...pieces), w, h, [], []);
  assert.equal(r.rules.length, 1);
  const [d] = r.rules;
  assert.equal(d.y0, d.y1);
  assert.ok(Math.abs(d.y0 - 109) <= 2, 'median line');
  assert.equal(d.x0, 40); assert.equal(d.x1, 40 + 19 * 20 + 12);
  assert.deepEqual(d.dash!.map(Math.round), [12, 8]);
  assert.equal(r.covered.length, 20);
  assert.ok(d.from && d.from.w >= 380 && d.from.x <= 41, 'item box spans the original dashes');
});

test('a dashed rule found by findRules carries the box of its dashes, so it is listed for approval', () => {
  const w = 600, h = 200, dashes: Box[] = Array.from({ length: 15 }, (_, i) => ({ x: 40 + i * 28, y: 100, w: 16, h: 3 }));
  // the page's pixels: white paper with print ink along the dashes, as a scan really has
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  for (const d of dashes) for (let y = d.y; y < d.y + d.h; y++) for (let x = d.x; x < d.x + d.w; x++) rgba.set([40, 40, 40, 255], (y * w + x) * 4);
  const p = planPage([row([word('Name', 96, 10, 10, 60, 20)])], mask(w, h, ...dashes), rgba, w, h, () => true, unit);
  const it = pageItems(p, 0).find((i) => i.kind === 'rule')!;
  assert.ok(it && it.box.w >= 380 && it.box.y <= 100 && it.box.y + it.box.h >= 103);
  assert.equal(def(p).rules.length, 0, 'kept as the scan had it until chosen');
});

test('findDashRows leaves a few scattered pieces and solid rules alone', () => {
  const w = 600, h = 200;
  assert.equal(findDashRows(mask(w, h, { x: 10, y: 10, w: 8, h: 3 }, { x: 60, y: 90, w: 8, h: 3 }, { x: 300, y: 40, w: 8, h: 3 }), w, h, [], []).rules.length, 0);
  const solid = findRules(mask(w, h, { x: 20, y: 80, w: 400, h: 2 }), w, h, []);
  assert.equal(solid.length, 1); assert.equal(solid[0].dash, undefined);
});

test('typed hyphens become a dashed vector rule and underscores a solid one, not text', () => {
  const { w, h, rgba } = page(600, 300), m = mask(w, h);
  const p = planPage([row([word('Amount', 96, 10, 10, 80, 20)]), row([word('-----------------', 90, 10, 60, 170, 3)], 62), row([word('______', 90, 10, 120, 60, 2)], 122)], m, rgba, w, h, () => true, unit);
  assert.deepEqual(p.words.map((x) => x.text), ['Amount']);
  const hy = p.rules.find((r) => r.dash && r.y0 < 100)!, un = p.rules.find((r) => !r.dash && r.y0 > 100)!;
  assert.ok(hy && un);
  assert.equal(hy.x0, 10); assert.equal(hy.x1, 180);
  assert.ok(hy.color!.every((v) => v < 100), 'dark ink');
});

test('overlay marks never reach the output: they are computed from the plan without changing it, and the PDF writer does not use them', async () => {
  const { w, h, rgba } = page(600, 300), p = planPage([row([word('Name', 96, 10, 10, 60, 20)])], mask(w, h), rgba, w, h, () => true, unit);
  const before = structuredClone(p);
  changeMarks({ ...p, w, h }, def(p));
  assert.deepEqual(p, before);
  const writer = (await import('node:fs')).readFileSync(new URL('../src/lib/rebuildPdf.ts', import.meta.url), 'utf8');
  assert.ok(!/changeMarks|Mark\b/.test(writer), 'rebuildPdf.ts draws only the plan, never preview marks');
});

test('an unsure word is typed only once confirmed; unconfirmed it stays a picture', () => {
  const { w, h, rgba } = page(600, 300), m = mask(w, h);
  const p = planPage([row([word('tota1', 70, 100, 10, 50, 20), ...Array.from({ length: 90 }, (_, i) => word('Invoice', 96, 10 + (i % 10) * 20, 10, 15, 20))])], m, rgba, w, h, () => true, unit);
  const it = pageItems(p, 0).find((i) => i.kind === 'word')!;
  assert.equal(it.fallback, 'picture');
  const none = def(p);
  assert.ok(!none.words.some((x) => x.text === 'tota1'));
  assert.equal(none.patches.length, 1);
  const typed = applyEdits(p, new Map([[it.id, { text: 'total', confirmed: true, choice: 'text' as const }]]), 0, () => true);
  assert.ok(typed.words.some((x) => x.text === 'total'));
  assert.equal(applyEdits(p, new Map([[it.id, { text: 'total', confirmed: false, choice: 'text' as const }]]), 0, () => true).words.length, 90, 'a changed reading needs its confirmation');
});

test('words off the sheet are an edge-marks item, kept as a picture by default and removed only when chosen', () => {
  const w = 800, h = 400, rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 0; y < h; y++) for (let x = 640; x < w; x++) rgba.fill(20, (y * w + x) * 4, (y * w + x) * 4 + 3); // desk on the right
  const p = planPage([row([word('Invoice', 96, 10, 10, 80, 20), word('hidden', 96, 700, 10, 60, 20)])], mask(w, h), rgba, w, h, () => true, unit);
  assert.deepEqual(p.words.map((x) => x.text), ['Invoice']);
  const it = pageItems(p, 0).find((i) => i.kind === 'edge')!;
  assert.ok(it && it.text === '1 edge marks' && it.fallback === 'picture' && it.suggest === 'dust');
  assert.equal(def(p).patches.length, 1);
  const gone = applyEdits(p, new Map([[it.id, { text: '', confirmed: true, choice: 'dust' as const }]]), 0, () => true);
  assert.equal(gone.patches.length, 0); assert.equal(gone.dust.length, 1);
});

test('findDashRows gives up on a halftone of thousands of specks', () => {
  const w = 800, h = 800, specks: Box[] = [];
  for (let y = 5; y < h - 5; y += 10) for (let x = 5; x < w - 5; x += 10) specks.push({ x, y, w: 3, h: 3 });
  assert.ok(specks.length > 4000);
  assert.deepEqual(findDashRows(mask(w, h, ...specks), w, h, [], []), { rules: [], covered: [] });
});

test('a page with more than 300 items is kept as a picture', () => {
  const { w, h, rgba } = page(800, 1200), m = mask(w, h);
  const lines = Array.from({ length: 320 }, (_, i) => row([word('abc', 70, 10 + (i % 8) * 90, 10 + ((i / 8) | 0) * 28, 60, 20)], 28 + ((i / 8) | 0) * 28));
  const p = planPage([row(Array.from({ length: 120 }, (_, i) => word('okay', 99, 10 + (i % 10) * 70, 5, 60, 6)))].concat(lines), m, rgba, w, h, () => true, unit);
  assert.equal(p.drawing, true);
});

test('an unsure sliver beside a word on its line is judged with that word, not as its own item', () => {
  const pw = (id: number, text: string, x: number, line = 0, unsure = true) => ({ id, line, at: id, text, box: { x, y: 10, w: text.length * 10, h: 20 }, baseY: 28, size: 12, bold: false, color: [0, 0, 0] as [number, number, number], unsure });
  const plan = { words: [pw(0, ':', 10), pw(1, 'Beam', 30), pw(2, 'B', 200, 1), pw(3, 'eam', 215, 1, false), pw(4, 'far', 500, 2), pw(5, '.', 900, 2)], patches: [], rules: [], figures: [], boxes: [], layout: { lines: [], tabs: [], blocks: [], sizes: [] } };
  const items = pageItems(plan as never, 0);
  // ':' joins unsure 'Beam' (one item, box grown over both); 'B' sits by a confident word and stays pixels; the far '.' joins nothing near and stays its own item with 'far'
  assert.deepEqual(items.map((i) => i.id), ['0-1', '0-4', '0-5']);
  assert.equal(items[0].box.x, 10);
  const all = applyEdits(plan as never, new Map([['0-1', { text: 'Beam', confirmed: true, choice: 'text' as const }]]), 0, () => true);
  assert.deepEqual(all.words.map((x) => x.text), [':', 'Beam', 'eam']);
  const gone = applyEdits(plan as never, new Map([['0-1', { text: 'Beam', confirmed: false, choice: 'dust' as const }]]), 0, () => true);
  assert.equal(gone.dust.length, 2);
});

test('toInk repaints a blue-grey patch on tinted paper in the page ink on white', () => {
  const px = new Uint8ClampedArray([60, 70, 100, 255, 245, 240, 220, 255, 255, 255, 255, 255]);
  toInk(px, [10, 10, 10]);
  assert.ok(px[0] === px[1] && px[1] === px[2] && px[0] < 100, 'ink is neutral and dark');
  assert.deepEqual([px[4], px[5], px[6]].map((v) => v >= 240), [true, true, true]);
  assert.deepEqual([...px.slice(8, 11)], [255, 255, 255]);
  assert.deepEqual(pageInk([{ color: [0, 0, 0] }, { color: [10, 10, 10] }, { color: [200, 0, 0] }]), [10, 0, 0]);
});

test('more than 4 rebuilt dashed lines on a page are one item that keeps or straightens them all', () => {
  const rules = Array.from({ length: 6 }, (_, i) => ({ x0: 10, y0: 20 + i * 30, x1: 200, y1: 20 + i * 30, t: 1, color: [0, 0, 0] as [number, number, number], from: { x: 10, y: 15 + i * 30, w: 190, h: 10 } }));
  const plan = { words: [], patches: [], rules, figures: [], boxes: [], layout: { lines: [], tabs: [], blocks: [], sizes: [] } };
  const items = pageItems(plan as never, 0);
  assert.equal(items.length, 1);
  assert.equal(items[0].text, '6 dashed lines');
  assert.equal(applyEdits(plan as never, new Map(), 0, () => true).rules.length, 0, 'kept as pictures until chosen');
  assert.equal(applyEdits(plan as never, new Map([[items[0].id, { text: '', confirmed: true, choice: 'rule' as const }]]), 0, () => true).rules.length, 6);
});

test('Confirm all applies the suggestion of every kind unless the person chose otherwise', () => {
  const edge = { id: '0-e', fallback: 'picture' as const, kind: 'edge' as const, suggest: 'dust' as const };
  const dot = { id: '0-p0', fallback: 'picture' as const, kind: 'dot' as const, suggest: 'dust' as const };
  assert.equal(confirmChoice(edge, new Map()), 'dust');
  assert.equal(confirmChoice(edge, new Map([['0-e', { text: '', confirmed: false, choice: 'picture' as const, explicit: true }]])), 'picture');
  assert.equal(confirmChoice(dot, new Map()), 'dust');
  // before anyone confirms, nothing is removed
  const plan = { words: [], patches: [], rules: [], figures: [], boxes: [], edge: [{ x: 0, y: 0, w: 5, h: 100 }], layout: { lines: [], tabs: [], blocks: [], sizes: [] } };
  assert.equal(applyEdits(plan as never, new Map(), 0, () => true).dust.length, 0);
  assert.equal(applyEdits(plan as never, new Map([['0-e', { text: '', confirmed: true, choice: confirmChoice(edge, new Map()) }]]), 0, () => true).dust.length, 1);
});

test('Confirm all applies each kind: specks, junk, groups, edge and dashed lines go; unsure words and pictures stay; explicit Keep wins', () => {
  const mk = (id: string, kind: string, suggest?: 'dust' | 'rule') => ({ id, kind: kind as never, suggest, fallback: 'picture' as const });
  const items = [mk('0-e', 'edge', 'dust'), mk('0-w1', 'dust', 'dust'), mk('0-p0', 'dot', 'dust'), mk('0-p1', 'junk', 'dust'), mk('0-g', 'group', 'dust'), mk('0-r0', 'rule', 'rule'), mk('0-w2', 'word'), mk('0-p2', 'symbol'), mk('0-f0', 'image')];
  const got = items.map((i) => confirmChoice(i, new Map()));
  assert.deepEqual(got, ['dust', 'dust', 'dust', 'dust', 'dust', 'rule', 'picture', 'picture', 'picture']);
  const kept = new Map([['0-w1', { text: '', confirmed: false, choice: 'picture' as const, explicit: true }], ['0-r0', { text: '', confirmed: false, choice: 'picture' as const }]]);
  assert.equal(confirmChoice(items[1], kept), 'picture', 'explicit Keep wins');
  assert.equal(confirmChoice(items[5], kept), 'rule', 'a default stamp is not an explicit choice');
  assert.match(confirmSummary(items, new Map()), /^removes 1 edge strip, 2 likely specks, 1 junk line, 1 group of small marks, straightens 1 dashed line; keeps 1 unsure word and 2 symbols or pictures as pictures$/);
  assert.equal(confirmSummary([mk('a', 'word')], new Map()), 'keeps 1 unsure word as pictures');
});

test('applyEdits with the confirmed choices removes specks, junk and a group, straightens a rule, and keeps an unsure word as a picture', () => {
  const box = (x: number) => ({ x, y: 10, w: 8, h: 8 });
  const word = (id: number, x: number, speck: boolean) => ({ id, line: id, text: speck ? '.' : 'quxz', box: box(x), unsure: true, speck, conf: 10 });
  const rule = { x0: 10, y0: 200, x1: 200, y1: 200, t: 1, color: [0, 0, 0] as [number, number, number], from: { x: 10, y: 195, w: 190, h: 10 } };
  const plan = { words: [word(1, 20, true), word(2, 60, false)], patches: [{ ...box(100), kind: 'junk' as const }, { ...box(120), kind: 'dot' as const }], rules: [rule], figures: [{ x: 300, y: 300, w: 100, h: 60 }], edge: [{ x: 0, y: 0, w: 5, h: 100 }], boxes: [], layout: { lines: [], tabs: [], blocks: [], sizes: [] } };
  const items = pageItems(plan as never, 0);
  const edits = new Map(items.map((i) => [i.id, { text: i.text, confirmed: true, choice: confirmChoice(i, new Map()) }]));
  const out = applyEdits(plan as never, edits, 0, () => true);
  assert.equal(out.dust.length, 4, 'speck, junk, dot and the edge strip are removed');
  assert.equal(out.rules.length, 1, 'the dashed rule is straightened');
  assert.equal(out.figures.length, 1, 'the logo stays a picture');
  assert.equal(out.words.length, 0, 'the unsure word is not typed');
  assert.ok(out.patches.length >= 1, 'the unsure word stays as pixels');
  // a group: more than 4 small marks are one item whose suggestion removes them all
  const many = { ...plan, words: [], rules: [], figures: [], edge: [], patches: Array.from({ length: 6 }, (_, i) => ({ ...box(i * 20), kind: 'dot' as const })) };
  const g = pageItems(many as never, 0);
  assert.equal(g.length, 1);
  assert.equal(applyEdits(many as never, new Map([[g[0].id, { text: '', confirmed: true, choice: confirmChoice(g[0], new Map()) }]]), 0, () => true).dust.length, 6);
  assert.equal(applyEdits(many as never, new Map([[g[0].id, { text: '', confirmed: true, choice: confirmChoice(g[0], new Map([[g[0].id, { text: '', confirmed: false, choice: 'picture' as const, explicit: true }]])) }]]), 0, () => true).dust.length, 0);
});

test('printedDashes: a dashed rule of soft shading is not drawn back, printed ink is', () => {
  const w = 300, h = 100, faint = new Uint8Array(w * h);
  const page = (ink: number, sheet: number) => {
    const rgba = new Uint8ClampedArray(w * h * 4).fill(sheet);
    for (let x = 10; x < 290; x += 8) for (let y = 50; y < 54; y++) { const i = y * w + x; faint[i] = 1; rgba.set([ink, ink, ink, 255], i * 4); }
    return rgba;
  };
  const dashed = { x0: 10, y0: 52, x1: 290, y1: 52, t: 3, dash: [4, 4] as [number, number] };
  assert.deepEqual(printedDashes(faint, page(185, 195), w, h, [dashed]), [], 'a fold or a ragged edge sits at the paper tone');
  assert.deepEqual(printedDashes(faint, page(60, 245), w, h, [dashed]), [dashed], 'printed dashes are ink');
  assert.deepEqual(printedDashes(faint, page(150, 235), w, h, [dashed]), [dashed], 'a pale printed line on tinted paper still counts');
  const solid = { x0: 10, y0: 52, x1: 290, y1: 52, t: 3 };
  assert.deepEqual(printedDashes(faint, page(185, 195), w, h, [solid]), [solid], 'a solid line is never judged by shade');
});

test('rulesOnEdge: a line inside the strip of junk along the sheet edge is that edge, not a rule', () => {
  // the crease at the foot of page 7 of the real sample: dashed rules inside the edge marks' own boxes
  const edge = [{ x: 520, y: 1830, w: 300, h: 164 }];
  const across = { ...rule(548, 1874, 809, 1874, [3, 8]), from: { x: 548, y: 1871, w: 261, h: 6 } };
  assert.deepEqual(rulesOnEdge([across], edge), [], 'a fold line inside the edge marks goes');
  const short = { ...rule(603, 1911, 684, 1911, [4, 1.5]), from: { x: 602, y: 1904, w: 83, h: 16 } };
  assert.deepEqual(rulesOnEdge([short], edge), [], 'a short speck inside the edge marks goes too');
  const leader = { ...rule(250, 1500, 500, 1500, [3, 6]), from: { x: 250, y: 1497, w: 250, h: 6 } };
  assert.deepEqual(rulesOnEdge([leader], edge), [leader], 'a dotted leader above the signature stays');
  const row = rule(100, 200, 500, 200);
  assert.deepEqual(rulesOnEdge([row], []), [row], 'with no edge marks nothing is dropped');
  // the crease at the foot of page 8 of the real sample runs from the margin off the bottom of the sheet
  const foot = { ...rule(580, 1837, 590, 1994, [3.3, 11.9]), from: { x: 578, y: 1837, w: 17, h: 157 } };
  assert.deepEqual(rulesOnEdge([foot], [], 1652, 1993), [], 'a dashed line that runs off the sheet is the sheet edge');
  const inset = { ...rule(580, 1800, 590, 1960, [3.3, 11.9]), from: { x: 578, y: 1800, w: 17, h: 160 } };
  assert.deepEqual(rulesOnEdge([inset], [], 1652, 1993), [inset], 'a dashed line that stops inside the sheet stays');
});

test('smoothBold: a face whose bold is only a quarter heavier keeps its bold words', () => {
  const a = [rate('Total', 1.25), rate('amount', 1.25), rate('due', 1), rate('on', 1), rate('receipt', 1), rate('today', 1)]
    .map((r, i) => (i < 2 ? { ...r, step: 1.25 } : r)); // Times' bold is about a quarter heavier, not half
  smoothBold(a, [line(...a.map((r) => r.word))]);
  assert.deepEqual(a.map((r) => !!r.word.bold), [true, true, false, false, false, false]);
});

test('a picture under a word that is now typed is dropped, so the ink is not printed twice', () => {
  // page 5 of the real sample: a word read both as a symbol patch and as text left a blank gap in the line
  const w = { id: 0, line: 0, at: 0, text: 'Quality', box: { x: 10, y: 10, w: 60, h: 20 }, baseY: 30, size: 18, bold: true, color: [28, 30, 34] as [number, number, number] };
  const twin = { x: 12, y: 10, w: 56, h: 20, kind: 'symbol' as const };
  const out = applyEdits({ words: [w], patches: [twin], rules: [], figures: [], edge: [], boxes: [] } as never, new Map(), 0, () => true);
  assert.deepEqual(out.words.map((o) => o.text), ['Quality']);
  assert.equal(out.patches.length, 0, 'the typed word replaces the picture of its own ink');
  const apart = { x: 200, y: 10, w: 40, h: 20, kind: 'symbol' as const };
  assert.equal(applyEdits({ words: [w], patches: [apart], rules: [], figures: [], edge: [], boxes: [] } as never, new Map(), 0, () => true).patches.length, 1, 'a picture elsewhere on the line stays');
});

test('an unsure word kept as a picture moves with its line, like typed text', () => {
  const layout = { lines: [{ src: 0, x0: 10, x1: 30, baseline: 32, size: 18, cls: 0, bold: false, heading: false, marker: false, justified: false, segments: [] }], tabs: [], blocks: [], sizes: [18] };
  const kept = { id: 0, line: 0, at: 0, text: 'Landiord', box: { x: 10, y: 4, w: 20, h: 16 }, baseY: 20, size: 18, bold: false, color: [28, 30, 34] as [number, number, number], unsure: true };
  const sure = { ...kept, id: 1, at: 1, text: 'Tenant', box: { x: 40, y: 4, w: 30, h: 16 }, unsure: undefined };
  const plan = { words: [kept, sure], patches: [], rules: [], figures: [], edge: [], boxes: [], layout };
  const out = applyEdits(plan as never, new Map(), 0, () => true);
  assert.equal(out.patches.length, 1);
  assert.equal(out.patches[0].base, 20);
  assert.equal(out.patches[0].dy, 12, 'the line was pushed down 12 px, so the picture goes with it');
  // a line with no sure word has nothing typed to line up with: its pictures stay where the scan has them
  const alone = applyEdits({ ...plan, words: [kept] } as never, new Map(), 0, () => true);
  assert.equal(alone.patches[0].dy, undefined);
});

test('four small marks and the marks off the sheet are one group, not five items', () => {
  const dot = (i: number) => ({ x: 50 + i * 20, y: 40, w: 6, h: 6, kind: 'dot' as const, base: 46, line: 0 });
  const plan = { words: [], patches: [dot(0), dot(1), dot(2), dot(3)], rules: [], figures: [], boxes: [], edge: [{ x: 0, y: 0, w: 10, h: 500 }] };
  const items = pageItems(plan as never, 0);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, 'group');
  assert.equal(items[0].text, '5 small marks');
  const gone = applyEdits(plan as never, new Map([[items[0].id, { text: '', confirmed: true, choice: 'dust' as const }]]), 0, () => true);
  assert.equal(gone.dust.length, 5, 'the group removes the dots and the edge marks together');
  assert.equal(gone.patches.length, 0);
});

test('planPage: a low-resolution letter with many unsure words is still text, not a drawing', () => {
  const { w, h, rgba } = page(800, 600), boxes: Box[] = [];
  const lines = Array.from({ length: 10 }, (_, i) => {
    const y = 20 + i * 40, words = Array.from({ length: 5 }, (_, j) => word(`word${j}`, 40, 20 + j * 120, y, 100, 18));
    boxes.push(...words.map((o) => o.box));
    return row(words, y + 18);
  });
  assert.equal(planPage(lines, mask(w, h, ...boxes), rgba, w, h, () => true, unit).drawing, false);
});

test('secondReading: only an exact match without digits becomes sure; disagreement is offered, never applied', () => {
  assert.deepEqual(secondReading('Bank', [], ' Bank\n'), { sure: true, alts: [] });
  assert.equal(secondReading('4,200.00', [], '4,200.00').sure, false);
  assert.equal(secondReading('₹', [], '₹').sure, false);
  assert.deepEqual(secondReading('Bamk', ['Bank', 'Barik'], 'Bank'), { sure: false, alts: ['Bank', 'Barik'] });
  assert.deepEqual(secondReading('Bamk', ['x'], ''), { sure: false, alts: ['x'] });
});

test('lostDecimals: a whole number in a column of decimal amounts is suspect; a column of counts is not', () => {
  const at = (text: string, right: number, y: number) => word(text, 96, right - 40, y, 40, 12);
  const amounts = [at('18.65', 500, 10), at('522', 500, 30), at('2.72', 500, 50), at('0.82', 500, 70), at('10.51', 500, 90)];
  const counts = [at('5', 200, 10), at('2', 200, 30), at('10', 200, 50), at('20', 200, 70)];
  const lines = [...amounts, ...counts].map((o) => ({ words: [o], baseline: { x0: 0, y0: 0, x1: 0, y1: 0 }, rowHeight: 20 }));
  const out = lostDecimals(lines);
  assert.deepEqual([...out].map((o) => o.text), ['522']);
});

test('a short reading far narrower than its letters need is unsure: a colon read as "H"', () => {
  const { w, h, rgba } = page(600, 200), m = mask(w, h);
  const p = planPage([row([word('Phone', 96, 10, 10, 55, 20), word('H', 95, 70, 14, 4, 14), word('(555)', 96, 80, 10, 47, 20)])], m, rgba, w, h, () => true, unit);
  assert.ok(p.words.find((x) => x.text === 'H')?.unsure ?? !p.words.some((x) => x.text === 'H'), 'the "H" is not typed as sure');
  assert.ok(!p.words.find((x) => x.text === 'Phone')!.unsure);
});

test('smoothBold: a region printed heavier by uneven light is not bold; a heavy word inside it still is', () => {
  const at = (text: string, over: number, x: number, y: number) => { const r = rate(text, over); r.word.box = { x, y, w: 50, h: 20 }; return r; };
  const top = Array.from({ length: 30 }, (_, i) => at(`top${i}`, 1, (i % 6) * 60, Math.floor(i / 6) * 30));
  const low = Array.from({ length: 30 }, (_, i) => at(`low${i}`, 1.3, (i % 6) * 60, 400 + Math.floor(i / 6) * 30));
  const heavy = at('Total', 1.3 * 1.5, 0, 550);
  const all = [...top, ...low, heavy];
  smoothBold(all, all.map((r) => line(r.word)));
  assert.ok(low.every((r) => !r.word.bold), 'the darker half is not bold');
  assert.equal(heavy.word.bold, true);
});

test('dropRepeats: a word read twice, once alone and once inside a longer word, is kept once', () => {
  const l = (...ws: OcrWordPx[]) => ({ words: ws, baseline: { x0: 0, y0: 0, x1: 0, y1: 0 }, rowHeight: 20 });
  const out = dropRepeats([l(word('Mar 15 2024', 90, 100, 10, 120, 20)), l(word('15', 90, 142, 10, 20, 20), word('2024', 90, 175, 12, 43, 18)), l(word('15', 90, 400, 10, 20, 20))]);
  assert.deepEqual(out.map((x) => x.words.map((o) => o.text)), [['Mar 15 2024'], [], ['15']]);
});

test('a word box that runs over the next word is cut at it, so the next word is not blanked', () => {
  const { w, h, rgba } = page(600, 200), m = mask(w, h);
  const p = planPage([row([word('Net', 96, 100, 10, 114, 20), word('10', 80, 143, 10, 20, 20), word('EOM', 96, 175, 10, 40, 20)])], m, rgba, w, h, () => true, unit);
  const net = p.words.find((x) => x.text === 'Net')!;
  assert.ok(net.box.x + net.box.w <= 143);
});

test('a word on a line with a lower baseline keeps its own: it is never typed below its box', () => {
  const { w, h, rgba } = page(1300, 300), m = mask(w, h);
  const line = { words: [word('NORTHWIND', 96, 97, 120, 300, 60), word('INVOICE', 96, 1037, 113, 176, 31)], baseline: { x0: 97, y0: 176, x1: 1213, y1: 176 }, rowHeight: 60 };
  const p = planPage([line], m, rgba, w, h, () => true, unit);
  const inv = p.words.find((x) => x.text === 'INVOICE')!;
  assert.ok(inv.baseY <= 113 + 31, `baseline ${inv.baseY} sits within the word`);
});

test('splitColumns: a line read across the page is cut at a wide gap; a label and its value stay together', () => {
  const l = { words: [word('Northwind', 96, 90, 220, 90, 30), word('Co.', 96, 190, 220, 33, 30), word('Invoice', 96, 940, 222, 67, 28), word('Date:', 96, 1015, 222, 49, 28), word('Route:', 96, 1100, 222, 60, 28), word('12', 96, 1170, 222, 20, 28)], baseline: { x0: 90, y0: 250, x1: 1190, y1: 252 }, rowHeight: 30 };
  assert.deepEqual(splitColumns([l]).map((x) => x.words.map((o) => o.text)), [['Northwind', 'Co.'], ['Invoice', 'Date:', 'Route:', '12']]);
});

test('a number far narrower than its digits need is unsure: "101" read for "10"', () => {
  const { w, h, rgba } = page(800, 200), m = mask(w, h);
  // unit: 0.5 per character, so a three-digit number at size ~20 needs about 30 px
  const p = planPage([row([word('Terms', 99, 10, 10, 50, 20), word('Net', 99, 100, 10, 30, 20), word('101', 99, 140, 10, 18, 20), word('EOM', 99, 170, 10, 30, 20), word('2024', 99, 300, 10, 40, 20)])], m, rgba, w, h, () => true, unit);
  assert.equal(p.words.find((x) => x.text === '101')?.unsure, true);
  assert.ok(!p.words.find((x) => x.text === '2024')!.unsure, 'a number of the right width is typed');
});

test('a quantity of "1" is typed: a 1 inks far less than its advance', () => {
  const { w, h, rgba } = page(800, 200), m = mask(w, h);
  const p = planPage([row([word('Qty', 99, 10, 10, 40, 20), word('1', 99, 100, 10, 4, 20), word('Widget', 99, 140, 10, 60, 20)])], m, rgba, w, h, () => true, unit);
  const one = p.words.find((x) => x.text === '1');
  assert.ok(one, 'the 1 is in the plan');
  assert.ok(!one.unsure, 'a quantity of 1 is typed, not kept unsure');
});

test('a rule that samples paper (straightened off a photo\'s slanted ink) is drawn in the page\'s rule colour, never white', () => {
  const w = 400, h = 300, rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  // the mask holds a long vertical line, but the pixels under it are paper: the colour sample finds no ink
  const p = planPage([row([word('Name', 96, 10, 10, 60, 20)])], mask(w, h, { x: 200, y: 20, w: 2, h: 260 }), rgba, w, h, () => true, unit);
  const v = p.rules.find((r) => r.x0 === r.x1);
  assert.ok(v, 'the vertical line is a rule');
  assert.ok(Math.max(...v!.color!) < 100, `drawn dark, not ${v!.color}`);
});

test('findFills: a grey header band cut by column rules is one fill across the table', () => {
  const raw = solid(480, 300, [245, 244, 240]);
  paint(raw, { x: 40, y: 120, w: 400, h: 40 }, [212, 210, 203]);
  for (let x = 96; x < 440; x += 64) paint(raw, { x, y: 110, w: 3, h: 120 }, [30, 30, 30]); // column rules through the band
  const fills = findFills(raw).filter((f) => f.y < 160 && f.y + f.h > 120);
  assert.equal(fills.length, 1);
  assert.ok(fills[0].x <= 48 && fills[0].x + fills[0].w >= 432, `spans the band: ${fills[0].x}..${fills[0].x + fills[0].w}`);
});

test('findFills: ink is never walked as a band (a drawing\'s black bar), nor a piece at the image edge', () => {
  const raw = solid(480, 300, [245, 244, 240]);
  paint(raw, { x: 40, y: 120, w: 400, h: 24 }, [12, 10, 10]);
  for (let x = 96; x < 440; x += 64) paint(raw, { x, y: 110, w: 3, h: 44 }, [245, 244, 240]); // the bar broken by paper gaps
  paint(raw, { x: 0, y: 0, w: 40, h: 40 }, [190, 186, 210]); // a tinted corner touching the image edge
  paint(raw, { x: 40, y: 0, w: 300, h: 40 }, [190, 186, 210]);
  for (let x = 40; x < 340; x += 60) paint(raw, { x, y: 0, w: 3, h: 40 }, [30, 30, 30]);
  for (const f of findFills(raw)) assert.ok(f.w <= 72, `no walked fill: ${f.x},${f.y} ${f.w}x${f.h}`);
});

test('findFills: a grey band whose walk reaches the image edge is a scanner border, not a fill', () => {
  const raw = solid(480, 300, [245, 244, 240]);
  paint(raw, { x: 0, y: 120, w: 440, h: 40 }, [212, 210, 203]);
  for (let x = 96; x < 440; x += 64) paint(raw, { x, y: 110, w: 3, h: 120 }, [30, 30, 30]);
  assert.deepEqual(findFills(raw).filter((f) => f.y < 160 && f.y + f.h > 120), []);
});
