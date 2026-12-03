import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from '@cantoo/pdf-lib';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { formatNumber, imageWatermark, pageNumbers, watermark } from '../src/lib/ops.ts';

async function blank(n: number) { const d = await PDFDocument.create(); for (let i = 0; i < n; i++) d.addPage([300, 400]); return d.save(); }
async function texts(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice() }).promise;
  const out: { str: string; x: number; y: number }[][] = [];
  for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items.map((t: any) => ({ str: t.str, x: t.transform[4], y: t.transform[5] })));
  return out;
}

test('formatNumber', () => assert.equal(formatNumber('Page {n} of {total}', 2, 9), 'Page 2 of 9'));

test('page numbers: format, start, skip first, position', async () => {
  const out = await pageNumbers(await blank(3), { position: 'bottom-right', format: '{n} / {total}', start: 1, size: 10, margin: 20, skipFirst: true });
  const t = await texts(out);
  assert.equal(t[0].length, 0);
  assert.deepEqual(t.slice(1).map((p) => p[0].str), ['1 / 2', '2 / 2']);
  assert.ok(t[1][0].x > 230 && t[1][0].y === 20);
});

test('watermark lands on every page, centred', async () => {
  const t = await texts(await watermark(await blank(2), { text: 'DRAFT', size: 40, opacity: 0.2, angle: 0, color: [0.5, 0.5, 0.5] }));
  assert.deepEqual(t.map((p) => p[0].str), ['DRAFT', 'DRAFT']);
  assert.ok(Math.abs(t[0][0].x - 150) < 80 && t[0][0].y > 150 && t[0][0].y < 230);
});

import { unsupportedChars } from '../src/lib/ops.ts';
test('unsupportedChars flags scripts the standard fonts cannot draw', () => {
  assert.deepEqual(unsupportedChars('Café – “ok” €5'), []);
  assert.deepEqual(unsupportedChars('மா A'), ['ம', 'ா']);
});

import { stampImage } from '../src/lib/ops.ts';
test('stampImage draws the image only on the chosen pages', async () => {
  // 1x1 red PNG
  const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'));
  const out = await stampImage(await blank(3), png, [{ page: 1, x: 10, y: 10, w: 50, h: 20 }]);
  const doc = await getDocument({ data: out.slice() }).promise;
  const ops = async (n: number) => (await (await doc.getPage(n)).getOperatorList()).fnArray.length;
  assert.equal(await ops(1), 0);
  assert.ok((await ops(2)) > 0);
  assert.equal(await ops(3), 0);
});

// 8x4 solid-red PNG and its JPEG conversion
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAEUlEQVR4nGM4ISeHFTFQTwIAbv4ggUBHKgEAAAAASUVORK5CYII=', 'base64'));
const JPG = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAACKADAAQAAAABAAAABAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgABAAIAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A+Q6KKK/Cz/VQ/9k=', 'base64'));
/** Final matrix [a, b, c, d, x, y] of each image drawn on page 1 (pdf-lib emits translate, rotate and scale as separate cm ops). */
async function images(bytes: Uint8Array) {
  const ops = await (await (await getDocument({ data: bytes.slice() }).promise).getPage(1)).getOperatorList();
  const out: number[][] = [], stack: number[][] = []; let m = [1, 0, 0, 1, 0, 0];
  ops.fnArray.forEach((fn: number, i: number) => {
    const [a, b, c, d, e, f] = ops.argsArray[i] ?? [];
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() ?? m;
    else if (fn === OPS.transform) m = [a * m[0] + b * m[2], a * m[1] + b * m[3], c * m[0] + d * m[2], c * m[1] + d * m[3], e * m[0] + f * m[2] + m[4], e * m[1] + f * m[3] + m[5]];
    else if (fn === OPS.paintImageXObject) out.push(m);
  });
  return out;
}

test('image watermark: PNG and JPG are placed at the centre and corners', async () => {
  const src = await blank(2);
  const place = async (position: any, image = PNG) => images(await imageWatermark(src, image, { opacity: 0.3, scale: 0.5, angle: 0, position }));
  assert.deepEqual((await place('center'))[0].map(Math.round), [150, 0, 0, 75, 75, 163]);
  assert.deepEqual((await place('top-right', JPG))[0].map(Math.round), [150, 0, 0, 75, 138, 313]);
  assert.deepEqual((await place('bottom-left'))[0].slice(4).map(Math.round), [12, 12]);
  assert.equal((await PDFDocument.load(await imageWatermark(src, PNG, { opacity: 0.3, scale: 0.5, angle: 30, position: 'center' }))).getPageCount(), 2);
});

test('image watermark: tiling repeats it across the page; rotation turns the matrix; bad files are rejected', async () => {
  const src = await blank(1);
  assert.ok((await images(await imageWatermark(src, PNG, { opacity: 0.2, scale: 0.3, angle: 0, position: 'tiled' }))).length > 6);
  const [a, b] = (await images(await imageWatermark(src, PNG, { opacity: 0.2, scale: 0.5, angle: 90, position: 'center' })))[0];
  assert.equal(Math.round(a), 0); assert.equal(Math.round(b), 150);
  await assert.rejects(() => imageWatermark(src, new Uint8Array([1, 2, 3, 4]), { opacity: 1, scale: 0.5, angle: 0, position: 'center' }), /PNG or JPG/);
});
