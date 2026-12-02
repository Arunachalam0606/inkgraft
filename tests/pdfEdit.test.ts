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
  type InPlaceTextChange,
} from '../src/lib/pdfEdit.ts';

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

test('applyInPlaceEdits covers original text boxes and writes updated text at matching coordinates', async () => {
  const bytes = await createSamplePdf();
  const pdfDoc = await getDocument({ data: bytes.slice() }).promise;
  const items = await extractPageTextItems(await pdfDoc.getPage(1), 1);

  const target = items.find((item) => item.text.includes('Annual Report 2026'));
  const toDelete = items.find((item) => item.text.includes('CODE_REF'));
  assert.ok(target);
  assert.ok(toDelete);

  const changes: InPlaceTextChange[] = [
    {
      ...target,
      text: 'Updated Report 2027',
      origFontSize: target.fontSize,
      origBold: target.bold,
      origItalic: target.italic,
      origFontFamily: target.fontFamily,
    },
    {
      ...toDelete,
      deleted: true,
      origFontSize: toDelete.fontSize,
      origBold: toDelete.bold,
      origItalic: toDelete.italic,
      origFontFamily: toDelete.fontFamily,
    },
  ];

  const editedBytes = await applyInPlaceEdits(bytes, pdfDoc, changes, [
    {
      page: 2,
      kind: 'text',
      fx: 0.1,
      fy: 0.3,
      fw: 0.4,
      fh: 0.05,
      text: 'Added overlay',
      size: 14,
      bold: true,
    },
    {
      page: 2,
      kind: 'image',
      fx: 0.1,
      fy: 0.4,
      fw: 0.1,
      fh: 0.1,
      png: TINY_PNG,
    },
  ]);

  const editedDoc = await getDocument({ data: editedBytes.slice() }).promise;
  const page1Items = await extractPageTextItems(await editedDoc.getPage(1), 1);
  const page2Items = await extractPageTextItems(await editedDoc.getPage(2), 2);

  const updated = page1Items.find((item) => item.text.includes('Updated Report 2027'));
  assert.ok(updated);
  assert.ok(Math.abs(updated.fx - target.fx) < 0.01);
  assert.ok(Math.abs(updated.fy - target.fy) < 0.01);
  assert.ok(page2Items.some((item) => item.text.includes('Added overlay')));

  const ops = await (await editedDoc.getPage(1)).getOperatorList();
  assert.ok(ops.fnArray.length > 0);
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
