import { test } from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { csvFromXlsx, isFormulaText, safe, zipFiles, EXPORT_FORMATS } from '../src/lib/exportFormats.ts';

test('csv carries every sheet of the spreadsheet, quoting commas', () => {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['item', 'cost'], ['pen, blue', 3]]), 'A');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), 'B');
  const csv = csvFromXlsx(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
  assert.equal(csv, '"item","cost"\n"pen, blue","3"\n"x"');
});

test('csv defuses formulas in text cells but leaves numbers alone', () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([['=HYPERLINK("x")', '@SUM(1)', '-12.50', 'plain', -3, 'a;=1+1', ' =1+1']]);
  ws.C1 = { t: 's', v: '-12.50' }; // OCR text that only looks like a number
  XLSX.utils.book_append_sheet(wb, ws, 'A');
  const csv = csvFromXlsx(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })));
  assert.equal(csv, `"'=HYPERLINK(""x"")","'@SUM(1)","-12.50","plain","-3","a;=1+1","' =1+1"`);
});

test('zip holds the named files', async () => {
  const zip = await JSZip.loadAsync(await zipFiles([{ name: 'a.txt', data: 'hi' }, { name: 'b.bin', data: new Uint8Array([1, 2]) }]));
  assert.deepEqual(Object.keys(zip.files).sort(), ['a.txt', 'b.bin']);
  assert.equal(await zip.file('a.txt')!.async('string'), 'hi');
});

test('zip entry names cannot escape the archive', async () => {
  const zip = await JSZip.loadAsync(await zipFiles([{ name: '..\\..\\x.pdf', data: 'a' }, { name: '../y.txt', data: 'b' }]));
  assert.deepEqual(Object.keys(zip.files).sort(), ['_.._x.pdf', '_y.txt']);
});

test('each format has a unique extension and a MIME type', () => {
  assert.equal(new Set(EXPORT_FORMATS.map((f) => f.ext)).size, EXPORT_FORMATS.length);
  assert.ok(EXPORT_FORMATS.every((f) => f.type.includes('/')));
});

test('isFormulaText flags tab/CR starts and leading spaces, not numbers or mid-text signs', () => {
  for (const v of [' =1+1', '\t=cmd', '\t', '\rx', '=1', '@SUM(A1)', '+cmd|x']) assert.equal(isFormulaText(v), true, JSON.stringify(v));
  for (const v of ['a;=1', '-1', ' +3.5e2', 'hello']) assert.equal(isFormulaText(v), false, JSON.stringify(v));
});

test('safe names are capped, and Windows device names are prefixed', () => {
  assert.equal(safe('a'.repeat(300)).length, 120);
  assert.equal(safe('con.txt'), '_con.txt');
  assert.equal(safe('NUL'), '_NUL');
  assert.equal(safe('lpt1'), '_lpt1');
  assert.equal(safe('console.txt'), 'console.txt');
  assert.equal(safe('a/b:c'), 'a_b_c');
  assert.equal(safe('report. . '), 'report');
  assert.equal(safe('con.'), '_con');
});

test('csv keeps the words of a picture that sit in an invisible text layer', async () => {
  const { PDFDocument, StandardFonts, pushGraphicsState, popGraphicsState, setTextRenderingMode, TextRenderingMode } = await import('@cantoo/pdf-lib');
  const { pdfToExcel } = await import('../src/lib/pdfToOffice.ts');
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('typed words', { x: 20, y: 150, size: 12, font });
  page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.Invisible));
  page.drawText('Roof Slab', { x: 20, y: 100, size: 12, font });
  page.pushOperators(popGraphicsState());
  const csv = csvFromXlsx(await pdfToExcel(await doc.save(), { singleSheet: true }));
  assert.match(csv, /typed words/);
  assert.match(csv, /Roof Slab/);
});
