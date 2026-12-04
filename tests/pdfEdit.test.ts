import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

import {
  applyInPlaceEdits,
  buildDocxFromDocument,
  buildPdfFromDocument,
  extractDocumentPages,
  extractPageTextItems,
} from '../src/lib/pdfEdit.ts';
import { analyzePageText, readPageContent } from '../src/lib/pdfTextEdit.ts';
import { fileContains } from './fileScan.ts';

// Minimal valid 1x1 red PNG
const TINY_PNG = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83,
  222, 0, 0, 0, 12, 73, 68, 65, 84, 8, 215, 99, 248, 207, 192, 0, 0, 3, 1, 1, 0, 24, 221, 141, 176, 0, 0, 0, 0, 73, 69,
  78, 68, 174, 66, 96, 130,
]);

async function createSamplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const timesItalic = await doc.embedFont(StandardFonts.TimesRomanItalic);
  const mono = await doc.embedFont(StandardFonts.Courier);

  const p1 = doc.addPage([595, 842]);
  p1.drawText('Annual Report 2026', { x: 56, y: 760, size: 22, font: bold });
  p1.drawText('First line of a regular paragraph that continues', { x: 56, y: 720, size: 11, font: reg });
  p1.drawText('onto the second line of the same paragraph.', { x: 56, y: 704, size: 11, font: reg });
  p1.drawText('- Bullet item one', { x: 56, y: 670, size: 11, font: reg });
  p1.drawText('Italic serif note', { x: 56, y: 630, size: 12, font: timesItalic });
  p1.drawText('CODE_REF', { x: 420, y: 630, size: 10, font: mono });

  const p2 = doc.addPage([595, 842]);
  p2.drawText('Page Two Summary', { x: 56, y: 760, size: 18, font: bold });
  p2.drawText('Second page body text.', { x: 56, y: 725, size: 11, font: reg });

  return doc.save();
}

test('extractPageTextItems captures positions, sizes, bold/italic, and font family heuristics', async () => {
  const bytes = await createSamplePdf();
  const pdfDoc = await getDocument({ data: bytes.slice() }).promise;
  const page1 = await pdfDoc.getPage(1);
  const items = await extractPageTextItems(page1, 1);

  const heading = items.find((item) => item.text.includes('Annual Report'));
  assert.ok(heading);
  assert.equal(heading.bold, true);
  assert.equal(heading.italic, false);
  assert.ok(Math.abs(heading.fontSize - 22) <= 1);

  const serifNote = items.find((item) => item.text.includes('Italic serif note'));
  assert.ok(serifNote);
  assert.equal(serifNote.italic, true);
  assert.equal(serifNote.fontFamily, 'serif');

  const codeItem = items.find((item) => item.text.includes('CODE_REF'));
  assert.ok(codeItem);
  assert.equal(codeItem.fontFamily, 'monospace');
  assert.ok(codeItem.fx > serifNote.fx + serifNote.fw, 'separate column stays distinct');
});

test('applyInPlaceEdits removes replaced/deleted text from the file (no cover boxes) and draws overlays', async () => {
  const bytes = await createSamplePdf();
  const pdfDoc = await getDocument({ data: bytes.slice() }).promise;
  const runs = analyzePageText(await PDFDocument.load(bytes), 0).items;
  const target = runs.find((item) => item.text === 'Annual Report 2026');
  const toDelete = runs.find((item) => item.text === 'CODE_REF');
  assert.ok(target);
  assert.ok(toDelete);

  const { bytes: editedBytes, outcomes } = await applyInPlaceEdits(
    bytes,
    pdfDoc,
    new Map([
      [target.id, { text: 'Updated Report 2027' }],
      [toDelete.id, { text: '' }],
    ]),
    [
      { page: 2, kind: 'text', fx: 0.1, fy: 0.3, fw: 0.4, fh: 0.05, text: 'Added overlay', size: 14, bold: true },
      { page: 2, kind: 'image', fx: 0.1, fy: 0.4, fw: 0.1, fh: 0.1, png: TINY_PNG },
    ],
  );
  assert.deepEqual(outcomes.map((o) => o.result).sort(), ['deleted', 'native']);

  const editedDoc = await getDocument({ data: editedBytes.slice() }).promise;
  const page1Items = await extractPageTextItems(await editedDoc.getPage(1), 1);
  const page2Items = await extractPageTextItems(await editedDoc.getPage(2), 2);

  const updated = page1Items.find((item) => item.text.includes('Updated Report 2027'));
  assert.ok(updated);
  const before = await extractPageTextItems(await pdfDoc.getPage(1), 1);
  const orig = before.find((item) => item.text.includes('Annual Report 2026'))!;
  assert.ok(Math.abs(updated.fx - orig.fx) < 0.01);
  assert.ok(Math.abs(updated.fy - orig.fy) < 0.01);
  assert.ok(page2Items.some((item) => item.text.includes('Added overlay')));

  // the old strings must be gone, not hidden: neither extractable nor present in the inflated streams
  assert.ok(!page1Items.some((item) => item.text.includes('Annual Report 2026')));
  assert.ok(!page1Items.some((item) => item.text.includes('CODE_REF')));
  const raw = new TextDecoder('latin1').decode(readPageContent((await PDFDocument.load(editedBytes)).context, (await PDFDocument.load(editedBytes)).getPage(0)));
  const hex = (t: string) => [...t].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  for (const gone of ['Annual Report 2026', 'CODE_REF']) {
    assert.ok(!raw.includes(gone), `${gone} left in the content stream`);
    assert.ok(!raw.toLowerCase().replace(/\s/g, '').includes(hex(gone)), `${gone} left in the content stream (hex)`);    assert.equal(await fileContains(editedBytes, gone), null, `${gone} left somewhere in the file`);
  }
  assert.ok(!/\bre\b/.test(raw), 'no rectangles painted over text');
});

test('extractDocumentPages builds headings, paragraphs, lists, and exports PDF + DOCX', async () => {
  const bytes = await createSamplePdf();
  const pdfDoc = await getDocument({ data: bytes.slice() }).promise;
  const pages = await extractDocumentPages(pdfDoc);

  assert.equal(pages.length, 2);
  assert.equal(pages[0].blocks[0]?.kind, 'heading');
  assert.ok(
    pages[0].blocks.some(
      (block) =>
        block.kind === 'paragraph' &&
        block.text.includes('First line') &&
        block.text.includes('onto the second line'),
    ),
    'consecutive prose lines merge into a flowing paragraph',
  );
  assert.ok(pages[0].blocks.some((block) => block.kind === 'list' && block.text.includes('Bullet item one')));

  pages[0].blocks.push({
    id: 'img-test',
    kind: 'image',
    png: TINY_PNG,
    width: 120,
    height: 120,
    caption: 'Sample graphic',
  });

  const rebuiltPdf = await buildPdfFromDocument(pages, { title: 'Edited Doc', keepPageBreaks: true });
  const rebuiltDoc = await getDocument({ data: rebuiltPdf.slice() }).promise;
  assert.equal(rebuiltDoc.numPages, 2);
  const p1Text = (await (await rebuiltDoc.getPage(1)).getTextContent()).items
    .map((item) => ('str' in item ? item.str : ''))
    .join(' ');
  assert.ok(p1Text.includes('Annual Report 2026'));
  assert.ok(p1Text.includes('Sample graphic'));

  const docxBytes = await buildDocxFromDocument(pages, { title: 'Edited Doc', keepPageBreaks: true });
  const zip = await JSZip.loadAsync(docxBytes);
  const documentXml = await zip.file('word/document.xml')?.async('string');
  assert.ok(documentXml);
  assert.ok(documentXml.includes('Annual Report 2026'));
  assert.ok(documentXml.includes('Page Two Summary'));
  assert.ok(documentXml.includes('Sample graphic'));
});
