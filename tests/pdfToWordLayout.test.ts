import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
import JSZip from 'jszip';

import { analyzePageText } from '../src/lib/pdfTextEdit.ts';
import { pdfToWord } from '../src/lib/pdfToOffice.ts';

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
