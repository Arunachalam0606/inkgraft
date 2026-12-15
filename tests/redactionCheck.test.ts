import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, PDFOperator, PDFOperatorNames, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { findFilledBoxes, imageCoverage, placedScan } from '../src/lib/redactionCheck.ts';

async function boxesOf(draw: (p: ReturnType<PDFDocument['addPage']>) => void) {
  const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([200, 200]); p.drawText('secret', { x: 20, y: 100, size: 14, font: f }); draw(p);
  const page = await (await getDocument({ data: await d.save() }).promise).getPage(1);
  return findFilledBoxes(await page.getOperatorList(), OPS as unknown as Record<string, number>, page.getViewport({ scale: 1 }));
}
const covers = (b: { rect: { x: number; y: number; w: number; h: number } }) => // the word sits at about x 0.1-0.3, y 0.43-0.5
  b.rect.x < 0.1 && b.rect.x + b.rect.w > 0.3 && b.rect.y < 0.45 && b.rect.y + b.rect.h > 0.5;

test('black rectangle over text is reported as a dark box covering the text', async () => {
  const b = await boxesOf((p) => p.drawRectangle({ x: 10, y: 95, width: 100, height: 25, color: rgb(0, 0, 0) }));
  assert.equal(b.length, 1); assert.equal(b[0].kind, 'dark'); assert.ok(covers(b[0]));
});

test('white rectangle over text is reported as a light box covering the text', async () => {
  const b = await boxesOf((p) => p.drawRectangle({ x: 10, y: 95, width: 100, height: 25, color: rgb(1, 1, 1) }));
  assert.equal(b.length, 1); assert.equal(b[0].kind, 'light'); assert.ok(covers(b[0]));
});

test('a page with only table rules (stroked lines) does not throw and reports nothing', async () => {
  const b = await boxesOf((p) => {
    p.drawLine({ start: { x: 10, y: 50 }, end: { x: 190, y: 50 }, thickness: 1 });
    p.drawLine({ start: { x: 10, y: 150 }, end: { x: 190, y: 150 }, thickness: 1 });
    p.drawLine({ start: { x: 10, y: 20 }, end: { x: 10, y: 180 }, thickness: 1 });
  });
  assert.deepEqual(b, []);
});

test('one fill path with a full-page rect and a black box: the box is still reported', async () => {
  const b = await boxesOf((p) => p.drawSvgPath('M0 0 H200 V200 H0 Z M10 80 H110 V105 H10 Z', { x: 0, y: 200, color: rgb(0, 0, 0) }));
  assert.equal(b.length, 1); assert.equal(b[0].kind, 'dark'); assert.ok(covers(b[0]));
});

test('two black boxes in one fill path are both reported', async () => {
  const b = await boxesOf((p) => {
    p.drawText('second', { x: 20, y: 40, size: 14 });
    p.drawSvgPath('M10 80 H110 V105 H10 Z M10 140 H110 V165 H10 Z', { x: 0, y: 200, color: rgb(0, 0, 0) });
  });
  assert.equal(b.length, 2); assert.ok(b.every((x) => x.kind === 'dark'));
  assert.ok(b.some(covers) && b.some((x) => x.rect.y > 0.65));
});

test('imageCoverage: a page-sized scan is ~1, a small logo is small, no image is 0', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const cov = async (w: number, h: number | null) => {
    const d = await PDFDocument.create(); const p = d.addPage([200, 200]); p.drawText('Header', { x: 10, y: 190, size: 8 });
    if (h !== null) p.drawImage(await d.embedPng(png), { x: 0, y: 0, width: w, height: h });
    const page = await (await getDocument({ data: await d.save() }).promise).getPage(1);
    return imageCoverage(await page.getOperatorList(), OPS as unknown as Record<string, number>, page.getViewport({ scale: 1 }));
  };
  assert.ok((await cov(200, 150)) > 0.7);
  assert.ok((await cov(20, 20)) < 0.25);
  assert.equal(await cov(0, null), 0);
});

test('imageCoverage: a scan wrapped in a form XObject with a scaling matrix still reports ~full coverage', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const d = await PDFDocument.create(); const p = d.addPage([200, 200]);
  const img = await d.embedPng(png);
  const ctx = d.context;
  const form = ctx.stream('q 1 0 0 1 0 0 cm /Im0 Do Q', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 1, 1], Matrix: [200, 0, 0, 200, 0, 0],
    Resources: ctx.obj({ XObject: { Im0: img.ref } }),
  });
  p.node.setXObject(PDFName.of('Fm0'), ctx.register(form));
  p.pushOperators(PDFOperator.of(PDFOperatorNames.PushGraphicsState), PDFOperator.of(PDFOperatorNames.DrawObject, [PDFName.of('Fm0')]), PDFOperator.of(PDFOperatorNames.PopGraphicsState));
  const page = await (await getDocument({ data: await d.save() }).promise).getPage(1);
  assert.ok(imageCoverage(await page.getOperatorList(), OPS as unknown as Record<string, number>, page.getViewport({ scale: 1 })) > 0.9);
});

test('imageCoverage: repeated image placements are counted once each and the total is clamped to 1', () => {
  const O = { save: 1, restore: 2, transform: 3, paintImageXObject: 4, paintImageXObjectRepeat: 5, paintFormXObjectBegin: 6, paintFormXObjectEnd: 7 };
  const vp = { width: 100, height: 100 };
  const rep = { fnArray: [O.paintImageXObjectRepeat], argsArray: [['img', 10, 10, [0, 0, 20, 0, 40, 0]]] };
  assert.equal(imageCoverage(rep, O, vp), 300 / 10000);
  const big = { fnArray: [O.paintFormXObjectBegin, O.paintImageXObject, O.paintImageXObject, O.paintFormXObjectEnd, O.paintImageXObject], argsArray: [[[100, 0, 0, 100, 0, 0], null], [], [], [], []] };
  assert.equal(imageCoverage(big, O, vp), 1);
});

test('placedScan: the rectangle of a scan that fills most of the page, none for a logo or a full-bleed image', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const at = async (x: number, y: number, w: number, h: number) => {
    const d = await PDFDocument.create(); const p = d.addPage([200, 200]);
    p.drawImage(await d.embedPng(png), { x, y, width: w, height: h });
    const page = await (await getDocument({ data: await d.save() }).promise).getPage(1);
    return placedScan(await page.getOperatorList(), OPS as unknown as Record<string, number>, page.getViewport({ scale: 1 }));
  };
  const r = (await at(20, 10, 160, 170))!; // pdf y is bottom-up: the top margin is 200 - 180 = 20
  assert.deepEqual([r.x, r.y, r.w, r.h].map((v) => Math.round(v * 1000) / 1000), [0.1, 0.1, 0.8, 0.85]);
  assert.equal(await at(10, 10, 40, 40), undefined);
  assert.equal(await at(0, 0, 200, 200), undefined);
});
