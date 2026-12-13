import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from '@cantoo/pdf-lib';
import { samplePdf } from '../src/lib/sample.ts';

test('samplePdf makes a two-page PDF file', async () => {
  const f = await samplePdf();
  assert.equal(f.name, 'sample-letter.pdf');
  assert.equal(f.type, 'application/pdf');
  const doc = await PDFDocument.load(await f.arrayBuffer());
  assert.equal(doc.getPageCount(), 2);
});
