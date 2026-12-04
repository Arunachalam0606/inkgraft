import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFArray, PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts } from '@cantoo/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { groupsByText, pageTexts, readOutline, safeName, sectionsFromOutline } from '../src/lib/ops4.ts';

async function doc(texts: string[], outline?: [string, number, number][]) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  texts.forEach((t) => d.addPage([200, 200]).drawText(t, { x: 10, y: 100, size: 12, font: f }));
  if (outline) { // [title, page, depth]: depth 2 nests under the previous depth-1 item
    const ctx = d.context;
    const root = ctx.nextRef();
    const items = outline.map(([title, page]) => ({ ref: ctx.nextRef(), title, page }));
    const top: number[] = [];
    outline.forEach(([, , depth], i) => { if (depth === 1) top.push(i); });
    const dictFor = (i: number, parent: unknown, kids: number[]) => {
      const it = items[i];
      const m: Record<string, unknown> = { Title: PDFString.of(it.title), Parent: parent, Dest: ctx.obj([d.getPage(it.page).ref, PDFName.of('Fit')]) };
      if (kids.length) { m.First = items[kids[0]].ref; m.Last = items[kids[kids.length - 1]].ref; m.Count = PDFNumber.of(kids.length); }
      return m;
    };
    const kidsOf = (i: number) => { const out: number[] = []; for (let j = i + 1; j < outline.length && outline[j][2] > outline[i][2]; j++) if (outline[j][2] === outline[i][2] + 1) out.push(j); return out; };
    const link = (sibs: number[], parent: unknown) => sibs.forEach((i, k) => {
      const m = dictFor(i, parent, kidsOf(i));
      if (k > 0) m.Prev = items[sibs[k - 1]].ref;
      if (k < sibs.length - 1) m.Next = items[sibs[k + 1]].ref;
      ctx.assign(items[i].ref, ctx.obj(m as never));
      link(kidsOf(i), items[i].ref);
    });
    link(top, root);
    ctx.assign(root, ctx.obj({ Type: 'Outlines', First: items[top[0]].ref, Last: items[top[top.length - 1]].ref, Count: PDFNumber.of(top.length) }));
    d.catalog.set(PDFName.of('Outlines'), root);
  }
  return d.save();
}
const open = (b: Uint8Array) => getDocument({ data: b.slice() }).promise;

test('groupsByText starts a part at each matching page, case-insensitively by default', async () => {
  const texts = await pageTexts(await open(await doc(['cover', 'Invoice 1', 'more', 'INVOICE 2', 'tail'])));
  assert.deepEqual(texts, ['cover', 'Invoice 1', 'more', 'INVOICE 2', 'tail']);
  assert.deepEqual(groupsByText(texts, 'invoice'), [[0], [1, 2], [3, 4]]);
  assert.deepEqual(groupsByText(texts, 'invoice', true), [[0, 1, 2, 3, 4]]);
  assert.deepEqual(groupsByText(texts, ' '), []);
  assert.deepEqual(groupsByText(texts, 'zzz'), [[0, 1, 2, 3, 4]]);
});

test('readOutline resolves pages and depth; sectionsFromOutline cuts by depth', async () => {
  const b = await doc(['a', 'b', 'c', 'd', 'e'], [['Intro', 0, 1], ['Setup', 1, 2], ['Usage', 3, 1], ['Wrap/up: end', 4, 2]]);
  const entries = await readOutline(await open(b));
  assert.deepEqual(entries, [{ title: 'Intro', depth: 1, page: 0 }, { title: 'Setup', depth: 2, page: 1 }, { title: 'Usage', depth: 1, page: 3 }, { title: 'Wrap/up: end', depth: 2, page: 4 }]);
  assert.deepEqual(sectionsFromOutline(entries, 1, 5), [{ title: 'Intro', pages: [0, 1, 2] }, { title: 'Usage', pages: [3, 4] }]);
  assert.deepEqual(sectionsFromOutline(entries, 2, 5).map((s) => s.pages), [[0], [1, 2], [3], [4]]);
});

test('a PDF without bookmarks gives no entries; safeName strips reserved characters', async () => {
  assert.deepEqual(await readOutline(await open(await doc(['a']))), []);
  assert.equal(safeName('Wrap/up: "end"?'), 'Wrap up end');
  assert.equal(safeName('///'), 'section');
});
