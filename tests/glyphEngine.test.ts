import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { create, type Font } from '@cantoo/fontkit';

import { bbox, buildCff, charstring, measureMetrics, morphGlyph, outlineFromPath, scan, toCubic, widthRatio, type Outline } from '../src/lib/glyphEngine.ts';

const load = (path: string) => create(readFileSync(path)) as Font;
const lookup = (font: Font) => (ch: string): Outline | null => {
  const g = font.glyphForCodePoint(ch.codePointAt(0)!);
  if (!g || !g.id) return null;
  const k = 1000 / font.unitsPerEm;
  return outlineFromPath(g.path.commands, k, g.advanceWidth * k);
};

const liberation = lookup(load('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'));
const openSans = lookup(load('node_modules/@fontsource/open-sans/files/open-sans-latin-400-normal.woff2'));
const montserratBold = lookup(load('node_modules/@fontsource/montserrat/files/montserrat-latin-700-normal.woff2'));

const within = (a: number, b: number, pct: number) => Math.abs(a - b) <= (Math.abs(b) * pct) / 100;

test('quadratic segments become identical cubics', () => {
  const q: Outline = { cmds: [['M', 0, 0], ['Q', 50, 100, 100, 0], ['Z']], adv: 100 };
  const c = toCubic(q).cmds[1];
  assert.equal(c[0], 'C');
  // a quadratic at t=0.5 is (50, 50); the cubic with control points 2/3 of the way must hit the same point
  const [, x1, y1, x2, y2, x3, y3] = c as ['C', number, number, number, number, number, number];
  const mid = [0.125 * 0 + 0.375 * x1 + 0.375 * x2 + 0.125 * x3, 0.375 * y1 + 0.375 * y2 + 0.125 * y3];
  assert.ok(Math.abs(mid[0] - 50) < 1e-9 && Math.abs(mid[1] - 50) < 1e-9);
});

test('metrics are measured from the glyphs a font actually has', () => {
  const m = measureMetrics(liberation);
  assert.ok(within(m.cap!, (1409 / 2048) * 1000, 1), `cap ${m.cap}`);
  assert.ok(within(m.xh!, (1082 / 2048) * 1000, 2), `x-height ${m.xh}`);
  assert.ok(m.stem! > 70 && m.stem! < 110, `stem ${m.stem}`);
  assert.ok(Math.abs(m.slant) < 0.01);
  // only a few letters, as in a subset: still measurable
  const subset = measureMetrics((ch) => ('HWelo'.includes(ch) ? liberation(ch) : null));
  assert.ok(within(subset.cap!, m.cap!, 1));
  assert.ok(within(subset.stem!, m.stem!, 6));
});

for (const [label, donor] of [['Open Sans', openSans], ['Montserrat Bold', montserratBold]] as const) {
  test(`a ${label} glyph morphed to Liberation Sans lands within 5% on cap height and stem`, () => {
    const target = measureMetrics((ch) => ('HWelo'.includes(ch) ? liberation(ch) : null)); // what a subset offers
    const from = measureMetrics(donor);
    const ratio = widthRatio(liberation, donor);
    for (const ch of 'LTIE') {
      const morphed = morphGlyph(donor(ch)!, from, target, ratio, true);
      const box = bbox(morphed)!;
      assert.ok(within(box.y1, target.cap!, 5), `${ch} cap ${box.y1} vs ${target.cap}`);
      const spans = scan(morphed, 'y', target.cap! * 0.3);
      const stem = Math.min(...spans.map(([a, b]) => b - a));
      assert.ok(within(stem, target.stem!, 5), `${ch} stem ${stem} vs ${target.stem}`);
    }
    const t = morphGlyph(donor('t')!, from, target, ratio, false);
    assert.ok(bbox(t)!.y1 < target.cap! * 1.02, 'lowercase stays in its zone');
  });
}

test('CFF writer: header, indexes and charstring operators', () => {
  const H = liberation('H')!;
  const cff = buildCff('ABCDEF+Test', [{ name: 'H', outline: H }, { name: 'space', outline: { cmds: [], adv: 278 } }]);
  assert.deepEqual([...cff.subarray(0, 4)], [1, 0, 4, 4]);
  const cs = charstring(H);
  assert.equal(cs[cs.length - 1], 14, 'endchar');
  assert.ok(cs.includes(21), 'rmoveto');
  const empty = charstring({ cmds: [], adv: 278 });
  assert.deepEqual([...empty], [247, 170, 14], 'width then endchar');
});
