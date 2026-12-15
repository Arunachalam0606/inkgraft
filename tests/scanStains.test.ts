import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, type ScanLook } from '../src/lib/scanLook.ts';
import { pageStains, stainMap, type StainKind } from '../src/lib/scanStains.ts';

const ALL: StainKind[] = ['coffee', 'water', 'foxing', 'ink', 'toner', 'edges'];
const look = (extra: Partial<ScanLook> = {}): ScanLook => ({ ...PRESETS.office.look, seed: 7, doc: 1, stains: ALL, stainPages: 1, stainStrength: 0.7, ...extra });

test('no stained pages, no strength or no kinds leaves the page clean', () => {
  for (const o of [look({ stainPages: 0 }), look({ stainStrength: 0 }), look({ stains: [] })]) assert.equal(stainMap(o, 200, 280, 0.1, 0), null);
});

test('pages chosen by number are all stained, whatever the share', () => {
  const o = look({ stainPages: 0, stainOn: [2, 5] });
  assert.deepEqual(Array.from({ length: 6 }, (_, i) => pageStains(o, i).length > 0), [false, true, false, false, true, false]);
});

test('the same seed picks the same pages and draws the same map; a share leaves some pages clean', () => {
  const o = look({ stainPages: 0.5 }), pick = () => Array.from({ length: 40 }, (_, i) => pageStains(o, i).length > 0);
  assert.deepEqual(pick(), pick());
  assert.ok(pick().includes(true) && pick().includes(false));
  assert.deepEqual(stainMap(look(), 248, 351, 0.1, 2), stainMap(look(), 248, 351, 0.1, 2));
});

test('marks only darken, in colour and grey, for every kind', () => {
  for (const kind of ALL) for (const mode of ['color', 'gray'] as const) {
    assert.deepEqual(pageStains(look({ stains: [kind] }), 0), [kind]);
    const map = stainMap(look({ stains: [kind], mode }), 248, 351, 0.1, 0)!;
    assert.equal(map.length, mode === 'color' ? 3 : 1);
    assert.ok(map.every((p) => p.every((v) => v >= 0 && v <= 1)), kind);
    assert.ok(map[0].some((v) => v < 0.97), `${kind} ${mode} leaves a mark`);
  }
});

test('preview and export show the same marks in the same places', () => {
  const o = look({ stains: ALL, book: 0.8 });
  const full = stainMap(o, 2481, 3510, 1, 1)![0], small = stainMap(o, 827, 1170, 1 / 3, 1)![0];
  let sum = 0, n = 0;
  for (let y = 1; y < 1170; y += 3) for (let x = 1; x < 827; x += 3) { sum += Math.abs(small[y * 827 + x] - full[(y * 3 + 1) * 2481 + x * 3 + 1]); n++; }
  assert.ok(sum / n < 0.003, `mean difference ${sum / n}`);
});

test('a preview a pixel off in size does not move the scratches', () => {
  // 826.67 px rounds to 827, so the 300-DPI width differs by one between preview and export
  const o = look({ stains: ['toner'] });
  for (let page = 0; page < 6; page++) {
    const full = stainMap(o, 2480, 3509, 1, page)![0], small = stainMap(o, 827, 1170, 1 / 3, page)![0];
    let sum = 0;
    for (let y = 1; y < 1169; y += 2) for (let x = 1; x < 826; x += 2) sum += Math.abs(small[y * 827 + x] - full[(y * 3 + 1) * 2480 + x * 3 + 1]);
    assert.ok(sum / (584 * 413) < 0.0015, `page ${page}: ${sum / (584 * 413)}`);
  }
});

test('a book is bound on the left of odd pages and on the right of even ones', () => {
  const o = look({ stains: [], book: 1 });
  for (const [page, side] of [[0, 0], [1, 247]]) {
    const m = stainMap(o, 248, 351, 0.1, page)![0], y = 175 * 248;
    assert.ok(m[y + side] < 0.4 && m[y + (247 - side)] > 0.75, `page ${page}: ${m[y]} / ${m[y + 247]}`);
  }
});
