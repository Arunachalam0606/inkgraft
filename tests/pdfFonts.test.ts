import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fontkit from '@cantoo/fontkit';
import { PDFDict, PDFDocument, PDFName, PDFRef, StandardFonts } from '@cantoo/pdf-lib';

import { latin1 } from '../src/lib/pdfContent.ts';
import { cleanFontName, glyphNameToUnicode, parseToUnicodeCMap, readPdfFont } from '../src/lib/pdfFonts.ts';

const LIBERATION = readFileSync('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf');

/** Font dictionaries of page 1 after a save/load round trip (what real files look like). */
async function pageFonts(build: (doc: PDFDocument) => Promise<void>) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  await build(doc);
  const loaded = await PDFDocument.load(await doc.save());
  const res = loaded.getPage(0).node.Resources()!;
  const fonts = res.lookup(PDFName.of('Font'), PDFDict);
  return fonts.entries().map(([key, ref]) => ({
    key: key.decodeText(),
    model: readPdfFont(loaded.context, loaded.context.lookup(ref as PDFRef, PDFDict), String(ref)),
  }));
}

test('standard-14 WinAnsi font decodes with AFM widths and encodes every WinAnsi glyph', async () => {
  const [{ model }] = await pageFonts(async (doc) => {
    const f = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage().drawText('Hi', { font: f });
  });
  assert.equal(model.baseFont, 'Helvetica');
  assert.equal(model.program, null);
  const g = model.decode(Uint8Array.of(0x48, 0xe9, 0x80));
  assert.deepEqual(g.map((x) => x.unicode), ['H', 'é', '€']);
  assert.deepEqual(g.map((x) => x.width), [722, 556, 556]);
  assert.equal(model.encodeChar('Z')?.code, 0x5a);
  assert.equal(model.encodeChar('ā'), null, 'outside WinAnsi');
});

test('Type0 Identity-H subset reverses ToUnicode and only offers glyphs in the subset', async () => {
  const [{ model }] = await pageFonts(async (doc) => {
    const f = await doc.embedFont(LIBERATION, { subset: true });
    doc.addPage().drawText('Hello World', { font: f });
  });
  assert.equal(model.subtype, 'Type0');
  assert.equal(model.twoByte, true);
  assert.equal(model.program, 'FontFile2');
  assert.equal(model.unsupported, undefined);
  const l = model.encodeChar('l');
  assert.ok(l && l.width > 0);
  assert.deepEqual(model.decode(l.bytes).map((x) => x.unicode), ['l']);
  assert.equal(model.encodeChar('Z'), null, 'Z is not in the subset');
  assert.equal(model.codes().map((x) => x.unicode).sort().join(''), ' HWdelor');
});

test('simple font with Differences, ligature names and a partial ToUnicode', async () => {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const cmap = ctx.stream(latin1('1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <03> <00450301> endbfchar endcmap'));
  const dict = ctx.obj({
    Type: 'Font', Subtype: 'Type1', BaseFont: 'ABCDEF+Minion-BoldIt', FirstChar: 1, Widths: [500, 600, 400],
    Encoding: { Type: 'Encoding', Differences: [1, 'A', 'f_i', 'g7'] },
    FontDescriptor: { Type: 'FontDescriptor', Flags: 32, ItalicAngle: -12, FontFile3: ctx.stream(new Uint8Array(4)) },
    ToUnicode: ctx.register(cmap),
  });
  const model = readPdfFont(ctx, dict, 'x');
  assert.equal(model.displayName, 'Minion Bold It');
  assert.equal(model.italic, true);
  assert.equal(model.bold, true);
  assert.equal(model.subset, true);
  // ToUnicode wins over glyph names; codes missing from a subset's ToUnicode are treated as absent
  assert.deepEqual(model.decode(Uint8Array.of(3)).map((g) => g.unicode), ['É']);
  assert.equal(model.encodeChar('A'), null);
});

test('ToUnicode CMap parsing: bfchar, offset bfrange (incrementing last byte), array bfrange, surrogates', () => {
  const src = `2 begincodespacerange <0000> <FFFF> endcodespacerange
    2 beginbfchar <0001> <0041> <0002> <D835DC00> endbfchar
    2 beginbfrange <0010> <0012> <0061> <0020> <0021> [<0066 0069> <00DF>] endbfrange`;
  const { map, codeBytes } = parseToUnicodeCMap(latin1(src));
  assert.equal(codeBytes, 2);
  assert.equal(map.get(1), 'A');
  assert.equal(map.get(2), '\u{1D400}');
  assert.deepEqual([map.get(0x10), map.get(0x11), map.get(0x12)], ['a', 'b', 'c']);
  assert.deepEqual([map.get(0x20), map.get(0x21)], ['fi', 'ß']);
});

test('glyph names map to Unicode, font names are cleaned', () => {
  assert.equal(glyphNameToUnicode('Aacute'), 'Á');
  assert.equal(glyphNameToUnicode('Scaron'), 'Š');
  assert.equal(glyphNameToUnicode('uni20AC'), '€');
  assert.equal(glyphNameToUnicode('u1F600'), '😀');
  assert.equal(glyphNameToUnicode('f_f_i'), 'ffi');
  assert.equal(glyphNameToUnicode('a.sc'), 'a');
  assert.equal(glyphNameToUnicode('quoteright'), '’');
  assert.equal(glyphNameToUnicode('g37'), '');
  assert.equal(cleanFontName('ABCDEF+Calibri-Bold'), 'Calibri Bold');
  assert.equal(cleanFontName('TimesNewRomanPS-BoldMT'), 'Times New Roman Bold');
});

test('regression: neighbouring Differences codes for "o" and "zero" never swap ("4\'0\\"ft." stays a zero)', async () => {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const font = (differences: unknown[], cmap: string) =>
    readPdfFont(ctx, ctx.obj({
      Type: 'Font', Subtype: 'Type1', BaseFont: 'QWERTY+Georgia', FirstChar: 48, Widths: [560, 610],
      Encoding: { Type: 'Encoding', Differences: differences },
      FontDescriptor: { Type: 'FontDescriptor', Flags: 34, FontFile3: ctx.stream(new Uint8Array(4)) },
      // a sloppy producer's ToUnicode that labels the "o" glyph as zero
      ToUnicode: ctx.register(ctx.stream(latin1(`1 begincodespacerange <00> <FF> endcodespacerange ${cmap} endcmap`))),
    }) as PDFDict, 'x');

  const both = font([48, 'o', 'zero'], '2 beginbfchar <30> <0030> <31> <0030> endbfchar');
  assert.equal(both.encodeChar('0')?.code, 49, 'typing 0 must use the zero glyph');
  assert.equal(both.encodeChar('o')?.code, 48);
  assert.deepEqual(both.decode(Uint8Array.of(48, 49)).map((g) => g.unicode), ['o', '0'], 'decode what is drawn');

  const onlyO = font([48, 'o'], '1 beginbfchar <30> <0030> endbfchar');
  assert.equal(onlyO.encodeChar('0'), null, 'no zero glyph: must go to the missing-glyph flow, never "o"');

  // the embedded program is the final word on which glyphs exist
  const probed = readPdfFont(ctx, ctx.obj({
    Type: 'Font', Subtype: 'Type1', BaseFont: 'QWERTY+Georgia', FirstChar: 48, Widths: [560, 610],
    Encoding: { Type: 'Encoding', Differences: [48, 'o', 'zero'] },
    FontDescriptor: { Type: 'FontDescriptor', Flags: 34, FontFile3: ctx.stream(new Uint8Array(4)) },
  }) as PDFDict, 'y', { has: (code) => code !== 49 });
  assert.equal(probed.encodeChar('0'), null);
});
