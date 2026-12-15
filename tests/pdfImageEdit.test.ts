import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, type PDFDict, type PDFRef } from '@cantoo/pdf-lib';
import { OPS, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { latin1 } from '../src/lib/pdfContent.ts';
import { analyzePageImages, applyImageEdits, imageBox, matrixForBox, type ImageEdit } from '../src/lib/pdfImageEdit.ts';
import { dropOrphans, readPageContent, replacePageContent, type Mat } from '../src/lib/pdfTextEdit.ts';
import { fileContains } from './fileScan.ts';

const MARK = 'IMGMARKER';
/** Drop a name from the (shared) XObject dictionary without touching the object. */
const xoDelete = (doc: PDFDocument, name: string) => (doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject')) as PDFDict).delete(PDFName.of(name));
const near = (a: ArrayLike<number>, b: ArrayLike<number>) => Array.from(a).forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-4, `${Array.from(a)} != ${Array.from(b)}`));

/** A grey image whose raw bytes spell a marker, so a leftover copy is easy to find. */
function image(doc: PDFDocument) {
  return doc.context.register(doc.context.stream(latin1(MARK), { Type: 'XObject', Subtype: 'Image', Width: MARK.length, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }));
}

/** One page per content string, all painting the same /Im1 from one shared Resources object. */
async function fixture(...contents: (string | Uint8Array)[]) {
  const doc = await PDFDocument.create();
  const ctx = doc.context;
  const res = ctx.register(ctx.obj({ XObject: { Im1: image(doc) } }));
  for (const c of contents) {
    const page = doc.addPage([400, 800]);
    page.node.set(PDFName.of('Resources'), res);
    page.node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(typeof c === 'string' ? latin1(c) : c)));
  }
  return PDFDocument.load(await doc.save());
}

async function paints(doc: PDFDocument, page = 1) {
  const js = await getDocument({ data: await doc.save() }).promise;
  const list = await (await js.getPage(page)).getOperatorList();
  const n = list.fnArray.filter((f) => f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject || f === OPS.paintImageMaskXObject).length;
  await js.loadingTask.destroy();
  return n;
}

const move = (id: string, m: Mat) => new Map<string, ImageEdit>([[id, { m }]]);
const remove = (id: string) => new Map<string, ImageEdit>([[id, { deleted: true }]]);
const found = (doc: PDFDocument, page = 0) => analyzePageImages(doc, page).images;
const ONE = 'q 100 0 0 50 10 20 cm /Im1 Do Q';

test('finds an image and round-trips its screen box (flipped, rotated, rotated page)', async () => {
  const doc = await fixture(ONE);
  near(found(doc)[0].m, [100, 0, 0, 50, 10, 20]);
  const views: Mat[] = [[1, 0, 0, -1, 0, 800], [0, 1, 1, 0, 0, 0], [2, 0, 0, -2, 0, 1600]];
  const r = Math.PI / 6;
  const ms: Mat[] = [[100, 0, 0, 50, 10, 20], [100, 0, 0, -50, 10, 70], [100 * Math.cos(r), 100 * Math.sin(r), -50 * Math.sin(r), 50 * Math.cos(r), 10, 20]];
  for (const view of views) for (const m of ms) near(matrixForBox(m, view, imageBox(m, view)), m);
});

test('moving rewrites the paint: one picture, at the new place only', async () => {
  const doc = await fixture(ONE);
  applyImageEdits(doc, move('p1-img0', [60, 0, 0, 30, 200, 300]));
  assert.equal(found(doc).length, 1);
  near(found(doc)[0].m, [60, 0, 0, 30, 200, 300]);
  assert.equal(await paints(doc), 1);
});

test('deleting removes the paint, the resource and the image data', async () => {
  const doc = await fixture(ONE);
  applyImageEdits(doc, remove('p1-img0'));
  assert.equal(await paints(doc), 0);
  assert.equal(await fileContains(await doc.save(), MARK), null);
});

test('deleting also drops the page thumbnail, which still holds the picture', async () => {
  const doc = await fixture(ONE);
  doc.getPage(0).node.set(PDFName.of('Thumb'), image(doc));
  applyImageEdits(doc, remove('p1-img0'));
  assert.equal(doc.getPage(0).node.get(PDFName.of('Thumb')), undefined);
});

test('rewriting a page drops its thumbnail, so text edits leave no old picture behind', async () => {
  const doc = await fixture('BT ET');
  doc.getPage(0).node.set(PDFName.of('Thumb'), doc.context.register(doc.context.stream(latin1('THUMBMARK'), { Type: 'XObject', Subtype: 'Image', Width: 9, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8 })));
  const orphans: PDFRef[] = [];
  replacePageContent(doc, 0, latin1('BT ET'), orphans);
  dropOrphans(doc, orphans);
  assert.equal(doc.getPage(0).node.get(PDFName.of('Thumb')), undefined);
  assert.equal(await fileContains(await doc.save(), 'THUMBMARK'), null);
});

test('a picture only the deleting page drew leaves a shared Resources dictionary too', async () => {
  const doc = await fixture(ONE, 'BT ET');
  applyImageEdits(doc, remove('p1-img0'));
  assert.equal(await fileContains(await doc.save(), MARK), null);
});

test('a picture another page sharing the Resources still draws stays', async () => {
  const doc = await fixture(ONE, ONE);
  applyImageEdits(doc, remove('p1-img0'));
  assert.notEqual(await fileContains(await doc.save(), MARK), null);
});

test('a picture shared with another page or used twice survives deleting one use', async () => {
  const shared = await fixture(ONE, ONE);
  applyImageEdits(shared, remove('p1-img0'));
  assert.equal(await paints(shared, 1), 0);
  assert.equal(await paints(shared, 2), 1);
  const twice = await fixture(`${ONE} ${ONE}`);
  applyImageEdits(twice, remove('p1-img0'));
  assert.equal(await paints(twice), 1);
});

test('inline images move with their bytes intact and delete completely', async () => {
  const data = Uint8Array.from([0x80, 0x81, 0x8d, 0x90, 0x9d, 0x9f, ...latin1('INLINEMARK')]);
  const content = Uint8Array.from([...latin1(`q 100 0 0 50 10 20 cm BI /W ${data.length} /H 1 /CS /G /BPC 8 ID `), ...data, ...latin1('\nEI Q')]);
  const moved = await fixture(content);
  applyImageEdits(moved, move('p1-img0', [100, 0, 0, 50, 90, 90]));
  near(found(moved)[0].m, [100, 0, 0, 50, 90, 90]);
  const out = Buffer.from(readPageContent(moved.context, moved.getPage(0)));
  assert.ok(out.includes(Buffer.from(data)));
  const gone = await fixture(content);
  applyImageEdits(gone, remove('p1-img0'));
  assert.equal(await fileContains(await gone.save(), 'INLINEMARK'), null);
});

test('a form holding one image moves as a unit; a form with more is left alone', async () => {
  const doc = await fixture('q 1 0 0 1 10 20 cm /Fm Do Q /Mixed Do');
  const ctx = doc.context;
  const xo = doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject')) as PDFDict;
  const form = (body: string) => ctx.register(ctx.stream(latin1(body), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 200], Matrix: [2, 0, 0, 2, 0, 0], Resources: { XObject: { Im1: xo.get(PDFName.of('Im1'))! } } }));
  xo.set(PDFName.of('Fm'), form('q 50 0 0 25 0 0 cm /Im1 Do Q'));
  xo.set(PDFName.of('Mixed'), form('q 50 0 0 25 0 0 cm /Im1 Do Q 0 0 5 5 re f'));
  assert.equal(found(doc).length, 1);
  near(found(doc)[0].m, [100, 0, 0, 50, 10, 20]);
  applyImageEdits(doc, move('p1-img0', [100, 0, 0, 50, 200, 300]));
  near(found(doc)[0].m, [100, 0, 0, 50, 200, 300]);
});

test('a clipped picture takes its clip with it, even with unbalanced q', async () => {
  const doc = await fixture('q q 10 20 100 50 re W n 100 0 0 50 10 20 cm /Im1 Do Q');
  applyImageEdits(doc, move('p1-img0', [100, 0, 0, 50, 210, 320]));
  const [img] = found(doc);
  near(img.m, [100, 0, 0, 50, 210, 320]);
  assert.equal(img.clips.length, 1);
  near(img.clips[0].ctm, [1, 0, 0, 1, 200, 300]); // the same rectangle, shifted with the picture
  assert.equal(await paints(doc), 1);
});

test('deleting a form or a masked image leaves none of its streams behind, shared ones survive', async () => {
  const raw = (doc: PDFDocument, mark: string, extra: Record<string, unknown> = {}) =>
    doc.context.register(doc.context.stream(latin1(mark), { Type: 'XObject', Subtype: 'Image', Width: mark.length, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8, ...extra } as never));
  const build = async (content: string) => {
    const doc = await fixture(content);
    const ctx = doc.context;
    const xo = doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject')) as PDFDict;
    const inner = raw(doc, 'FORMINNER', { SMask: raw(doc, 'FORMSMASK') });
    xo.set(PDFName.of('Fm'), ctx.register(ctx.stream(latin1('q 50 0 0 25 0 0 cm /A Do Q'), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 200, 200], Resources: ctx.register(ctx.obj({ XObject: ctx.register(ctx.obj({ A: inner })) })) })));
    xo.set(PDFName.of('Masked'), raw(doc, 'BASEPIXELS', { SMask: raw(doc, 'SOFTPIXELS'), Mask: raw(doc, 'HARDPIXELS') }));
    xo.set(PDFName.of('Keep'), inner);
    return PDFDocument.load(await doc.save());
  };
  const gone = await build('/Fm Do /Masked Do');
  xoDelete(gone, 'Keep');
  applyImageEdits(gone, new Map([['p1-img0', { deleted: true }], ['p1-img1', { deleted: true }]]));
  const out = await gone.save({ useObjectStreams: false });
  for (const mark of ['FORMINNER', 'FORMSMASK', 'BASEPIXELS', 'SOFTPIXELS', 'HARDPIXELS']) assert.equal(await fileContains(out, mark), null, mark);

  const shared = await build('/Fm Do /Keep Do');
  applyImageEdits(shared, remove('p1-img0'));
  const kept = await shared.save();
  assert.notEqual(await fileContains(kept, 'FORMINNER'), null);
  assert.notEqual(await fileContains(kept, 'FORMSMASK'), null);
  assert.equal(await paints(shared), 1);
});

test('a picture also drawn by a form without its own resources keeps its name', async () => {
  const doc = await fixture(`${ONE} /Borrow Do`);
  const ctx = doc.context;
  const xo = doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject')) as PDFDict;
  xo.set(PDFName.of('Borrow'), ctx.register(ctx.stream(latin1('q 20 0 0 20 5 5 cm /Im1 Do Q 0 0 1 1 re f'), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 50, 50] })));
  applyImageEdits(doc, remove('p1-img0'));
  assert.equal(await paints(doc), 1);
});

test('a picture another page draws through a form without resources stays when page 1 deletes it', async () => {
  const doc = await fixture(ONE, '/Borrow Do');
  const ctx = doc.context;
  const xo = doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject')) as PDFDict;
  xo.set(PDFName.of('Borrow'), ctx.register(ctx.stream(latin1('q 20 0 0 20 5 5 cm /Im1 Do Q'), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 50, 50] })));
  applyImageEdits(doc, remove('p1-img0'));
  assert.notEqual(await fileContains(await doc.save(), MARK), null);
  assert.equal(await paints(doc, 2), 1);
});

test('a picture another page draws through a form that draws a resource-less form stays when page 1 deletes it', async () => {
  const doc = await fixture(ONE, '/Outer Do');
  const ctx = doc.context;
  const xo = doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject')) as PDFDict;
  const form = (body: string) => ctx.register(ctx.stream(latin1(body), { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 50, 50] }));
  xo.set(PDFName.of('Inner'), form('q 20 0 0 20 5 5 cm /Im1 Do Q'));
  xo.set(PDFName.of('Outer'), form('/Inner Do'));
  applyImageEdits(doc, remove('p1-img0'));
  assert.equal(await paints(doc, 2), 1);
});

test('pictures under a text clip or a flattened clip are not movable', async () => {
  const doc = await fixture(
    `q BT 7 Tr (A) Tj ET ${ONE} Q ${ONE}`,
    'q 0 0 0 1 0 0 cm 0 0 5 5 re W n Q q 1 0 0 0 0 0 cm 0 0 5 5 re W n 1 0 0 1 0 0 cm 100 0 0 50 10 20 cm /Im1 Do Q',
    'q 1 0 0 0 0 0 cm 0 0 5 5 re W n Q q 0 0 0 0 0 0 cm 0 0 5 5 re W n Q ' + ONE,
  );
  assert.deepEqual(found(doc).map((i) => i.movable), [false, true]);
  assert.deepEqual(found(doc, 1).map((i) => i.movable), [false]);
  assert.deepEqual(found(doc, 2).map((i) => i.movable), [true]);
  const before = readPageContent(doc.context, doc.getPage(1));
  assert.equal(applyImageEdits(doc, move('p2-img0', [100, 0, 0, 50, 90, 90])), 0);
  assert.deepEqual(readPageContent(doc.context, doc.getPage(1)), before);
});

test('deleting a very deeply chained picture does not overflow the stack', async () => {
  const doc = await fixture(ONE);
  const ctx = doc.context;
  let next = ctx.register(ctx.obj({}));
  for (let i = 0; i < 20000; i++) next = ctx.register(ctx.obj({ N: next }));
  const img = (doc.getPage(0).node.Resources()!.lookup(PDFName.of('XObject')) as PDFDict).lookup(PDFName.of('Im1')) as unknown as { dict: PDFDict };
  img.dict.set(PDFName.of('Chain'), next);
  assert.equal(applyImageEdits(doc, remove('p1-img0')), 1);
});
