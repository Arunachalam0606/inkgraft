import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { comparePageText, diffTextLines, extractPageLines, scanChangedTextPages } from '../src/lib/textDiff.ts';

test('diffTextLines detects added, removed, unchanged lines and inline word changes', () => {
  const original = ['Invoice #1042', 'Amount due: $1,200.00', 'Due date: 2026-12-01', 'Thank you'];
  const changed = ['Invoice #1042', 'Amount due: $1,450.00', 'Status: Paid', 'Due date: 2026-12-01', 'Thank you'];

  const diff = diffTextLines(original, changed, 1);

  assert.equal(diff.unchangedCount, 3);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.addedCount, 2);

  const removed = diff.lines.find((line) => line.kind === 'removed');
  const firstAdded = diff.lines.find((line) => line.kind === 'added');
  assert.ok(removed);
  assert.ok(firstAdded);
  assert.equal(removed.leftLine, 2);
  assert.equal(firstAdded.rightLine, 2);
  assert.ok(removed.tokens?.some((token) => token.changed && token.text.includes('$1,200.00')));
  assert.ok(firstAdded.tokens?.some((token) => token.changed && token.text.includes('$1,450.00')));
});

test('diffTextLines handles large inputs via divide-and-conquer without errors', () => {
  const left = Array.from({ length: 650 }, (_, index) => `Line ${index}`);
  const right = [...left];
  right[300] = 'Line 300 updated';
  right.splice(500, 0, 'Inserted extra line');

  const diff = diffTextLines(left, right);
  assert.equal(diff.removedCount, 1);
  assert.equal(diff.addedCount, 2);
  assert.equal(diff.unchangedCount, 649);
});

test('comparePageText and scanChangedTextPages extract and diff PDFs per page', async () => {
  const makePdf = async (pagesLines: string[][]): Promise<Uint8Array> => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    pagesLines.forEach((lines) => {
      const page = doc.addPage([595, 842]);
      lines.forEach((text, index) => {
        page.drawText(text, { x: 56, y: 760 - index * 22, size: 12, font });
      });
    });
    return doc.save();
  };

  const bytesA = await makePdf([
    ['Contract Agreement', 'Section 1: Scope', 'Payment terms: Net 30'],
    ['Section 2: Confidentiality', 'Unchanged clause'],
  ]);
  const bytesB = await makePdf([
    ['Contract Agreement', 'Section 1: Scope', 'Payment terms: Net 15', 'Late fee: 2%'],
    ['Section 2: Confidentiality', 'Unchanged clause'],
    ['Section 3: Signatures'],
  ]);

  const docA = await getDocument({ data: bytesA.slice() }).promise;
  const docB = await getDocument({ data: bytesB.slice() }).promise;

  const linesA1 = await extractPageLines(docA, 1);
  assert.deepEqual(linesA1, ['Contract Agreement', 'Section 1: Scope', 'Payment terms: Net 30']);

  const diffPage1 = await comparePageText(docA, docB, 1);
  assert.equal(diffPage1.unchangedCount, 2);
  assert.equal(diffPage1.removedCount, 1);
  assert.equal(diffPage1.addedCount, 2);

  const diffPage2 = await comparePageText(docA, docB, 2);
  assert.equal(diffPage2.removedCount, 0);
  assert.equal(diffPage2.addedCount, 0);
  assert.equal(diffPage2.unchangedCount, 2);

  const diffPage3 = await comparePageText(docA, docB, 3);
  assert.equal(diffPage3.leftLineCount, 0);
  assert.equal(diffPage3.addedCount, 1);

  const changedPages = await scanChangedTextPages(docA, docB);
  assert.deepEqual(changedPages, [1, 3]);
});
