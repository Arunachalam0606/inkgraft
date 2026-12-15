import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { applyInPlaceEdits, extractPageTextItems } from '../src/lib/pdfEdit.ts';

// the drawing code path of writeScan: one drawText per segment, or per word on a justified line, at natural width, no marks on the page
test('Edit PDF reads and changes every typed word of a cleaned scan, unsure ones too', async () => {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.TimesRoman), page = doc.addPage([595, 842]);
  const words: [string, number, number][] = [['Invoice total', 60, 700], ['name@example.com', 60, 670], ['1,250.00', 400, 640], ['Thank you', 60, 610]];
  for (const [text, x, y] of words) {
    page.drawText(text, { x, y, size: 12, font });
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
  assert.ok(!(await after.getAnnotations()).some((a) => a.subtype === 'Highlight'), 'no highlight annotations');
  assert.ok(!Buffer.from(out).includes('/Highlight'));
});

test('Edit PDF reads every word of a justified line typed word by word with stretched gaps', async () => {
  const doc = await PDFDocument.create(), font = await doc.embedFont(StandardFonts.TimesRoman), page = doc.addPage([595, 842]);
  const line = ['The', 'quick', 'brown', 'fox', 'jumps'], size = 12, left = 60, right = 500;
  const wide = line.map((t) => font.widthOfTextAtSize(t, size)), gap = (right - left - wide.reduce((n, v) => n + v, 0)) / (line.length - 1);
  let x = left;
  line.forEach((t, i) => { page.drawText(t, { x, y: 700, size, font }); x += wide[i] + gap; });
  const bytes = await doc.save(), read = await getDocument({ data: bytes.slice() }).promise;
  const items = await extractPageTextItems(await read.getPage(1), 1), text = items.map((i) => i.text).join(' ');
  for (const t of line) assert.ok(text.includes(t), t);
  const { bytes: out } = await applyInPlaceEdits(bytes, read, new Map([[items.find((i) => i.text === 'fox')!.id, { text: 'cat' }]]), []);
  const after = (await extractPageTextItems(await (await getDocument({ data: out.slice() }).promise).getPage(1), 1)).map((i) => i.text).join(' ');
  assert.ok(after.includes('cat') && !after.includes('fox') && after.includes('jumps'));
});
