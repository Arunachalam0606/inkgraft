import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, popGraphicsState, pushGraphicsState, setCharacterSqueeze } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { applyInPlaceEdits, extractPageTextItems } from '../src/lib/pdfEdit.ts';
import { flagUnsure, UNSURE_NOTE } from '../src/lib/rebuild.ts';

// the drawing code path of writeScan: one squeezed drawText per word or run, a highlight over each unchecked one
test('Edit PDF reads and changes every typed word of a cleaned scan, unsure ones too', async () => {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.TimesRoman), page = doc.addPage([595, 842]);
  const words: [string, number, number, boolean][] = [['Invoice total', 60, 700, false], ['name@example.com', 60, 670, true], ['1,250.00', 400, 640, true], ['Thank you', 60, 610, false]];
  for (const [text, x, y, unsure] of words) {
    page.pushOperators(pushGraphicsState(), setCharacterSqueeze(96));
    page.drawText(text, { x, y, size: 12, font });
    page.pushOperators(popGraphicsState());
    if (unsure) flagUnsure(doc, page, [x, y - 3, x + font.widthOfTextAtSize(text, 12) * 0.96, y + 10]);
  }
  const bytes = await doc.save(), read = await getDocument({ data: bytes.slice() }).promise;
  const items = await extractPageTextItems(await read.getPage(1), 1);
  for (const [text] of words) assert.ok(items.some((i) => i.text.includes(text)), text);
  const email = items.find((i) => i.text === 'name@example.com')!, amount = items.find((i) => i.text === '1,250.00')!;
  const { bytes: out, outcomes } = await applyInPlaceEdits(bytes, read, new Map([[email.id, { text: 'other@example.com' }], [amount.id, { text: '1,750.00' }]]), []);
  assert.equal(outcomes.length, 2);
  const after = await (await getDocument({ data: out.slice() }).promise).getPage(1);
  const text = (await extractPageTextItems(after, 1)).map((i) => i.text).join(' ');
  assert.ok(text.includes('other@example.com') && text.includes('1,750.00'));
  assert.ok(!text.includes('name@example.com') && !text.includes('1,250.00'));
  const notes = (await after.getAnnotations()).map((a) => a.contentsObj.str);
  assert.deepEqual(notes, [UNSURE_NOTE, UNSURE_NOTE]);
});
