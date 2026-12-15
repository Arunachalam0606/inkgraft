import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, StandardFonts, clip, degrees, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb } from '@cantoo/pdf-lib';
import JSZip from 'jszip';

import { analyzePageText } from '../src/lib/pdfTextEdit.ts';
import { pdfToWord } from '../src/lib/pdfToOffice.ts';
import { KEEP_AS_PICTURE } from '../src/lib/pdfToWordLayout.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

test('same layout: lines keep position and style, and only emitted text leaves the page picture', async () => {
  const src = await PDFDocument.create();
  const bold = await src.embedFont(StandardFonts.TimesRomanBold);
  const font = await src.embedFont(StandardFonts.TimesRoman);
  const one = src.addPage([612, 792]);
  one.drawText('Jane Doe', { x: 72, y: 720, size: 20, font: bold, color: rgb(0.1, 0.3, 0.6) });
  one.drawLine({ start: { x: 72, y: 705 }, end: { x: 540, y: 705 } });
  one.drawText('2019 - 2021', { x: 72, y: 680, size: 11, font });
  one.drawText('Senior engineer', { x: 200, y: 680, size: 11, font });
  one.drawText('SIDE', { x: 30, y: 300, size: 11, font, rotate: degrees(90) });
  const two = src.addPage([612, 792]);
  two.setRotation(degrees(90));
  two.drawText('Turned page', { x: 100, y: 100, size: 12, font, rotate: degrees(90) });
  src.addPage([842, 595]);

  let stripped!: Uint8Array;
  const out = await pdfToWord(await src.save(), {
    renderArt: async (s) => { stripped = s; return [{ type: 'png', data: PNG }]; },
  });
  const zip = await JSZip.loadAsync(out);
  const xml = await zip.file('word/document.xml')!.async('string');
  const boxes = xml.match(/<wp:anchor.*?<\/wp:anchor>/gs)!;
  const find = (text: string) => boxes.find((p) => p.includes(`>${text}<`))!;
  const offset = (box: string, axis: 'H' | 'V') => Number(new RegExp(`<wp:position${axis}[^>]*><wp:posOffset>(-?\\d+)<`).exec(box)![1]);

  const name = find('Jane Doe');
  assert.equal(offset(name, 'H'), 72 * 12700);
  assert.ok(Math.abs(offset(name, 'V') - 54 * 12700) <= 2 * 12700);
  assert.match(name, /w:ascii="Times New Roman"/);
  assert.match(name, /<w:b\/>/);
  assert.match(name, /<w:sz w:val="40"\/>/);
  assert.match(name, /w:color w:val="1a4d99"/i);
  assert.equal(offset(find('Senior engineer'), 'H'), 200 * 12700, 'a column gap starts a new box');
  assert.ok(find('2019 - 2021'));
  assert.ok(find('Turned page'));
  assert.ok(!xml.includes('SIDE'));
  assert.equal(xml.match(/<w:pgSz/g)!.length, 3);
  assert.equal(xml.match(/w:orient="landscape"/g)!.length, 2);
  assert.equal(xml.match(/behindDoc="1"/g)!.length, 1);
  assert.equal(Object.keys(zip.files).filter((f) => /^word\/media\/.+\.png$/.test(f)).length, 1);

  const left = analyzePageText(await PDFDocument.load(stripped), 0).items.map((i) => i.text);
  assert.deepEqual(left, ['SIDE']);
});

test('same layout: text the page does not show never becomes a text box', async () => {
  const src = await PDFDocument.create();
  const font = await src.embedFont(StandardFonts.Helvetica);
  const image = await src.embedPng(PNG);
  const page = src.addPage([600, 800]);
  const write = (text: string, y: number, x = 50) => page.drawText(text, { x, y, size: 12, font });
  page.drawRectangle({ x: 0, y: 0, width: 600, height: 800, color: rgb(0.95, 0.95, 0.95) });
  write('SHOWN on a background', 700);
  write('SHOWN boxed in', 660);
  page.drawRectangle({ x: 40, y: 650, width: 300, height: 30, borderWidth: 1, borderColor: rgb(0, 0, 0), opacity: 0 , borderOpacity: 1 });
  page.drawLine({ start: { x: 40, y: 657 }, end: { x: 340, y: 657 } });
  write('SECRET under a rectangle', 600);
  page.drawRectangle({ x: 45, y: 595, width: 250, height: 20, color: rgb(0, 0, 0) });
  write('SECRET under an image', 550);
  page.drawImage(image, { x: 45, y: 545, width: 250, height: 20 });
  write('SECRET under an annotation', 500);
  page.node.set(PDFName.of('Annots'), src.context.obj([src.context.register(
    src.context.obj({ Type: 'Annot', Subtype: 'Square', Rect: [45, 495, 300, 515] }))]));
  page.pushOperators(pushGraphicsState(), rectangle(0, 0, 40, 40), clip(), endPath());
  write('SECRET clipped away', 450);
  page.pushOperators(popGraphicsState(), pushGraphicsState(), rectangle(0, 0, 600, 800), clip(), endPath());
  write('SHOWN inside a page clip', 400);
  page.pushOperators(popGraphicsState());
  write('SECRET outside the crop box', 400, 700);

  const out = await pdfToWord(await src.save());
  const xml = await (await JSZip.loadAsync(out)).file('word/document.xml')!.async('string');
  assert.ok(!xml.includes('SECRET'), xml.match(/SECRET[^<]*/g)?.join(', '));
  for (const text of ['SHOWN on a background', 'SHOWN boxed in', 'SHOWN inside a page clip']) assert.ok(xml.includes(`>${text}<`), text);
});

test('same layout: characters that XML or the layout cannot carry stay in the picture', () => {
  for (const ch of ['\uFFFE', '\uFFFF', '\uD800', '\uDFFF', '\u{10800}', '\u{10FFF}']) assert.ok(KEEP_AS_PICTURE.test(`a${ch}`), ch.codePointAt(0)!.toString(16));
  for (const text of ['plain text', 'தமிழ்', '𝐀 😀']) assert.ok(!KEEP_AS_PICTURE.test(text), text);
});

test('same layout: text typed over other text keeps both in the picture', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 400]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const dingbats = await doc.embedFont(StandardFonts.ZapfDingbats);
  page.drawText('SECRETWORD', { x: 50, y: 300, size: 20, font });
  page.drawText('■■■■■■■■■■', { x: 50, y: 300, size: 20, font: dingbats });
  page.drawText('Plain line', { x: 50, y: 276, size: 20, font });
  const docx = await pdfToWord(await doc.save(), { renderArt: async () => [{ type: 'png', data: PNG }] });
  const xml = await (await JSZip.loadAsync(docx)).file('word/document.xml')!.async('string');
  assert.doesNotMatch(xml, /SECRETWORD/);
  assert.match(xml, /Plain line/);
});
