import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fontkit, { create, type Font } from '@cantoo/fontkit';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { OPS, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { applyEditsWithFonts, planFont, type FontSource, type ProgramData } from '../src/lib/fontFallback.ts';
import { bbox, measureMetrics, outlineFromPath, scan, toCubic, type Outline } from '../src/lib/glyphEngine.ts';
import { analyzePageText, matchPdfjsFonts, missingGlyphs } from '../src/lib/pdfTextEdit.ts';

const LIBERATION_PATH = 'node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf';
const loadFile = async (file: string) => readFileSync(`node_modules/@fontsource/${file.replace(/-(latin|latin-ext|tamil|greek|cyrillic|vietnamese)-\d.*$/, '')}/files/${file}`);

/** What pdf.js sees: text, font names, and each font's converted program keyed by our font ids. */
async function inspect(bytes: Uint8Array) {
  const pdf = await getDocument({ data: bytes.slice(), fontExtraProperties: true }).promise;
  const page = await pdf.getPage(1);
  const ops = await page.getOperatorList();
  const fonts = new Map<string, { name: string; data?: Uint8Array; toFontChar?: Map<number, number> }>();
  ops.fnArray.forEach((fn, i) => {
    if (fn !== OPS.setFont) return;
    const id = String(ops.argsArray[i][0]);
    fonts.set(id, page.commonObjs.get(id) as never);
  });
  const tc = await page.getTextContent();
  const items = tc.items.filter((it) => 'str' in it) as { str: string; fontName: string; transform: number[] }[];
  const analysis = analyzePageText(await PDFDocument.load(bytes), 0);
  const ids = matchPdfjsFonts(analysis, items);
  const programs = new Map<string, ProgramData>();
  for (const [loaded, fontId] of ids) {
    const f = fonts.get(loaded);
    if (f?.data) programs.set(fontId, { data: f.data, toFontChar: f.toFontChar });
  }
  const text = items.map((i) => i.str).join('').replace(/\s+/g, ' ');
  const fontOf = (s: string) => fonts.get(items.find((i) => i.str.includes(s))?.fontName ?? '')?.name;
  await pdf.loadingTask.destroy();
  return { text, fontOf, programs, analysis };
}

/** Outline of `ch` in an edited line's font, read back through pdf.js's conversion of the embedded program. */
async function glyphBack(bytes: Uint8Array, lineText: string, ch: string): Promise<Outline> {
  const { programs, analysis } = await inspect(bytes);
  const item = analysis.items.find((i) => i.text.includes(lineText))!;
  const model = analysis.fonts.get([...analysis.fonts.entries()].find(([, m]) => m.id === item.fontId)![0])!;
  const code = model.encodeChar(ch)!.code;
  const prog = programs.get(item.fontId)!;
  const f = create(prog.data) as Font;
  const g = f.glyphForCodePoint(prog.toFontChar!.get(code)!)!;
  const k = 1000 / f.unitsPerEm;
  return outlineFromPath(g.path.commands, k, 0);
}

async function subsetPdf() {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const f = await doc.embedFont(readFileSync(LIBERATION_PATH), { subset: true });
  doc.addPage([500, 300]).drawText('Hello World', { x: 40, y: 150, size: 30, font: f });
  return doc.save();
}

test('look-alike tier: original outlines kept bit-for-bit, missing glyphs synthesised to the measured metrics', async () => {
  const bytes = await subsetPdf();
  const before = await inspect(bytes);
  const item = before.analysis.items[0];
  const src: FontSource = { programs: before.programs, loadFile };
  const doc = await PDFDocument.load(bytes);
  const [outcome] = await applyEditsWithFonts(doc, new Map([[item.id, { text: 'Hello Tall World' }]]), { src });
  assert.equal(outcome.result, 'replacement');
  assert.equal(outcome.tier, 'lookalike');
  assert.match(outcome.label, /look-alike from /);
  const out = await doc.save();

  const after = await inspect(out);
  assert.equal(after.text.trim(), 'Hello Tall World');
  const newName = after.fontOf('Tall')!;
  assert.match(newName, /^[A-Z]{6}\+/, 'subset-style name');
  assert.ok(newName.endsWith(before.fontOf('Hello')!.replace(/^[A-Z]{6}\+/, '')), `original name kept (${newName})`);

  // original glyphs unchanged: compare with the TrueType source itself
  const ttf = create(readFileSync(LIBERATION_PATH)) as Font;
  for (const ch of 'HWdelor') {
    const src1 = ttf.glyphForCodePoint(ch.codePointAt(0)!)!;
    const want = toCubic(outlineFromPath(src1.path.commands, 1000 / ttf.unitsPerEm, 0)).cmds.filter((c) => c[0] !== 'Z');
    const got = (await glyphBack(out, 'Tall', ch)).cmds.filter((c) => c[0] !== 'Z');
    assert.equal(got.length, want.length, `${ch}: same number of segments`);
    got.forEach((c, i) => {
      assert.equal(c[0], want[i][0]);
      (c.slice(1) as number[]).forEach((v, k) => assert.ok(Math.abs(v - (want[i].slice(1) as number[])[k]) < 0.01, `${ch} point ${i}`));
    });
  }

  // the synthesised T matches the subset's cap height, and the real (hidden) T's stem, within 5%
  const orig = (c: string) => {
    const g = ttf.glyphForCodePoint(c.codePointAt(0)!)!;
    return 'HWdelor'.includes(c) ? outlineFromPath(g.path.commands, 1000 / ttf.unitsPerEm, g.advanceWidth) : null;
  };
  const target = measureMetrics(orig);
  const T = await glyphBack(out, 'Tall', 'T');
  const box = bbox(T)!;
  assert.ok(Math.abs(box.y1 - target.cap!) <= target.cap! * 0.05, `T cap ${box.y1} vs ${target.cap}`);
  const stemOf = (o: Outline) => Math.min(...scan(o, 'y', target.cap! * 0.3).map(([a, b]) => b - a));
  const realT = ttf.glyphForCodePoint(84)!;
  const trueStem = stemOf(outlineFromPath(realT.path.commands, 1000 / ttf.unitsPerEm, 0));
  assert.ok(Math.abs(stemOf(T) - trueStem) <= trueStem * 0.05, `T stem ${stemOf(T)} vs ${trueStem}`);
  assert.ok(Math.abs(stemOf(T) - target.stem!) <= target.stem! * 0.1, 'and close to the subset\'s measured stem');
});

test('metric tier: a non-embedded Helvetica line needing ā is drawn with Arimo', async () => {
  const doc0 = await PDFDocument.create();
  const helv = await doc0.embedFont(StandardFonts.Helvetica);
  doc0.addPage([400, 200]).drawText('Price 100', { x: 30, y: 100, size: 18, font: helv });
  const bytes = await doc0.save();
  const doc = await PDFDocument.load(bytes);
  const [item] = analyzePageText(doc, 0).items;
  const [outcome] = await applyEditsWithFonts(doc, new Map([[item.id, { text: 'Price ā100' }]]), { src: { loadFile } });
  assert.equal(outcome.tier, 'metric');
  assert.equal(outcome.label, 'Arimo');
  const after = await inspect(await doc.save());
  assert.equal(after.text.trim(), 'Price ā100');
  assert.match(after.fontOf('ā')!, /Arimo/);
});

test('open tier: a font the user picked is used even when the original has the glyphs', async () => {
  const doc0 = await PDFDocument.create();
  const helv = await doc0.embedFont(StandardFonts.Helvetica);
  doc0.addPage([400, 200]).drawText('Hello', { x: 30, y: 100, size: 18, font: helv });
  const doc = await PDFDocument.load(await doc0.save());
  const [item] = analyzePageText(doc, 0).items;
  const choices = new Map([[item.fontId, { kind: 'open' as const, family: 'Lato', whole: true }]]);
  const [outcome] = await applyEditsWithFonts(doc, new Map([[item.id, { text: 'Hello there' }]]), { src: { loadFile }, choices });
  assert.equal(outcome.tier, 'open');
  const after = await inspect(await doc.save());
  assert.equal(after.text.trim(), 'Hello there');
  assert.match(after.fontOf('Hello')!, /Lato/);
});

test('complex scripts: a Tamil vowel sign needs shaping, so the edit goes to Noto Sans Tamil, shaped', async () => {
  // fixture: a Tamil line in a shaped subset font, produced by the same pipeline from a placeholder line
  const seed = await PDFDocument.create();
  const helv = await seed.embedFont(StandardFonts.Helvetica);
  seed.addPage([400, 200]).drawText('X', { x: 30, y: 100, size: 24, font: helv });
  const fixture = await PDFDocument.load(await seed.save());
  const [x] = analyzePageText(fixture, 0).items;
  await applyEditsWithFonts(fixture, new Map([[x.id, { text: 'வணக்கம்', font: { kind: 'open', family: 'Noto Sans Tamil', whole: true } }]]), { src: { loadFile } });
  const bytes = await fixture.save();
  const doc = await PDFDocument.load(bytes);
  const analysis = analyzePageText(doc, 0);
  const [item] = analysis.items;
  assert.equal(item.text, 'வணக்கம்');
  assert.ok(missingGlyphs(analysis, item.id, 'வணக்கம் கொடு').includes('ொ'), 'the subset font cannot shape ொ by itself');
  assert.deepEqual(missingGlyphs(analysis, item.id, 'வணக்க'), [], 'deleting whole clusters stays native');
  assert.deepEqual(missingGlyphs(analysis, item.id, 'வணக்கம'), ['ம'], 'a bare ம is not in the subset (only ம் is)');

  const [outcome] = await applyEditsWithFonts(doc, new Map([[item.id, { text: 'வணக்கம் கொடு' }]]), { src: { loadFile } });
  assert.equal(outcome.result, 'replacement');
  assert.equal(outcome.tier, 'open');
  assert.equal(outcome.label, 'Noto Sans Tamil');
  const after = await inspect(await doc.save());
  assert.ok(after.text.includes('க'), after.text);
  assert.match(after.fontOf('க')!, /NotoSansTamil/);
});

test('mixed scripts on one line: English keeps its own font, the new Tamil word gets Noto Sans Tamil', async () => {
  const doc0 = await PDFDocument.create();
  const helv = await doc0.embedFont(StandardFonts.Helvetica);
  doc0.addPage([500, 200]).drawText('Hello world', { x: 30, y: 100, size: 20, font: helv });
  const doc = await PDFDocument.load(await doc0.save());
  const [item] = analyzePageText(doc, 0).items;
  const [outcome] = await applyEditsWithFonts(doc, new Map([[item.id, { text: 'Hello வணக்கம் world' }]]), { src: { loadFile } });
  assert.equal(outcome.result, 'replacement');
  assert.equal(outcome.label, 'Noto Sans Tamil');
  const after = await inspect(await doc.save());
  assert.equal(after.fontOf('Hello'), 'Helvetica', 'English keeps the original font');
  assert.equal(after.fontOf('world'), 'Helvetica');
  assert.match(after.fontOf('வ')!, /NotoSansTamil/);
  assert.ok(after.text.replace(/\s/g, '').includes('Hello'));
});

async function helveticaModel(text: string) {
  const doc0 = await PDFDocument.create();
  doc0.addPage([400, 200]).drawText(text, { x: 30, y: 100, size: 18, font: await doc0.embedFont(StandardFonts.Helvetica) });
  const doc = await PDFDocument.load(await doc0.save());
  const [item] = analyzePageText(doc, 0).items;
  return { doc, item, model: [...analyzePageText(doc, 0).fonts.values()].find((m) => m.id === item.fontId)! };
}

for (const [ch, name] of [['Ω', 'Greek'], ['Ж', 'Cyrillic']] as const) {
  test(`font plan: ${name} ${ch} in a non-embedded Helvetica run gets a font that covers it`, async () => {
    const { doc, item, model } = await helveticaModel('Price 100');
    const plan = await planFont(model, { loadFile }, undefined, `Price ${ch}`);
    assert.equal(plan.tier, 'open');
    assert.match(plan.font!.family, /^Noto/);
    const [outcome] = await applyEditsWithFonts(doc, new Map([[item.id, { text: `Price ${ch}` }]]), { src: { loadFile } });
    assert.equal(outcome.tier, 'open');
    assert.equal((await inspect(await doc.save())).text.trim(), `Price ${ch}`);
  });
}

test('font plan: a character no bundled font has yields a "none" plan and an explicit open pick is refused', async () => {
  const { model } = await helveticaModel('Price 100');
  assert.deepEqual(await planFont(model, { loadFile }, undefined, 'Price \u{1F600}'), { tier: 'none' });
  assert.equal((await planFont(model, { loadFile }, { kind: 'open', family: 'Arimo' }, 'Ω')).tier, 'none');
});
