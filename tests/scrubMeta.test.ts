import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { scrubMetadata } from '../src/lib/scrubMeta.ts';
import { writeMeta } from '../src/lib/ops2.ts';

async function withXmp() {
  const d = await PDFDocument.create(); d.addPage([100, 100]); d.setAuthor('ZZMARKER');
  const xmp = '<x:xmpmeta><rdf:RDF><rdf:Description><dc:creator>ZZMARKER</dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>';
  d.catalog.set(PDFName.of('Metadata'), d.context.register(d.context.flateStream(xmp, { Type: 'Metadata', Subtype: 'XML' })));
  return d.save({ useObjectStreams: false });
}
// Latin1 view of the raw bytes plus every inflatable stream body.
function haystack(b: Uint8Array) {
  const raw = Buffer.from(b).toString('latin1'); let out = raw;
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index! + m[0].length, end = raw.indexOf('endstream', start);
    try { out += inflateSync(Buffer.from(raw.slice(start, end), 'latin1'), { finishFlush: 2 }).toString('latin1'); } catch { /* not flate */ }
  }
  return out;
}

test('fixture really carries the marker (guards the test itself)', async () => {
  assert.match(haystack(await withXmp()), /ZZMARKER/);
});

test('scrubMetadata: XMP stream object and Info fields are gone from the saved bytes', async () => {
  const d = await PDFDocument.load(await withXmp(), { updateMetadata: false });
  scrubMetadata(d);
  assert.doesNotMatch(haystack(await d.save()), /ZZMARKER/);
});

test('writeMeta scrub: XMP is gone from the saved bytes', async () => {
  const out = await writeMeta(await withXmp(), { title: 't', author: '', subject: '', keywords: '', creator: '', producer: '' }, true);
  assert.doesNotMatch(haystack(out), /ZZMARKER/);
});

const N = PDFName.of;

async function dirty() {
  const d = await PDFDocument.create({ updateMetadata: false });
  const ctx = d.context;
  const page = d.addPage([300, 300]);
  d.setTitle('SecretTitle'); d.setAuthor('SecretAuthor'); d.setCreationDate(new Date(0)); d.setModificationDate(new Date(0)); d.setProducer('SecretProducer');
  const info = ctx.lookup(ctx.trailerInfo.Info!) as PDFDict;
  info.set(N('Company'), PDFString.of('SecretCompany'));
  const xmp = (s: string) => ctx.register(ctx.stream(`<x:xmpmeta>${s}</x:xmpmeta>`, { Type: 'Metadata', Subtype: 'XML' }));
  d.catalog.set(N('Metadata'), xmp('CatalogXmp'));
  page.node.set(N('Metadata'), xmp('PageXmp'));
  page.node.set(N('PieceInfo'), ctx.obj({ App: { Private: PDFString.of('SecretPiece') } }));
  const link = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 50, 50], Border: [0, 0, 0], A: { S: 'URI', URI: PDFString.of('https://example.com/') } }));
  const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [60, 60, 80, 80], T: PDFString.of('SecretReviewer'), Contents: PDFString.of('SecretComment'), M: PDFString.of('D:20200101000000Z') }));
  page.node.set(N('Annots'), ctx.obj([link, note]));
  const efs = ctx.obj({ Names: [PDFString.of('a.txt'), ctx.obj({ Type: 'Filespec', F: PDFString.of('SecretAttachment') })] });
  d.catalog.set(N('Names'), ctx.obj({ EmbeddedFiles: efs, Dests: ctx.obj({ Names: [] }) }));
  d.catalog.set(N('OpenAction'), ctx.obj({ S: 'JavaScript', JS: PDFString.of('SecretScript') }));
  return d;
}

test('scrubMetadata removes every metadata trace but keeps links', async () => {
  const d = await dirty();
  scrubMetadata(d);
  const bytes = await d.save({ useObjectStreams: false });
  const raw = Buffer.from(bytes).toString('latin1');
  for (const s of ['Secret', 'CreationDate', 'ModDate', 'Producer', 'CatalogXmp', 'PageXmp', 'EmbeddedFiles', 'JavaScript'])
    assert.ok(!raw.includes(s), `leaked ${s}`);
  const r = await PDFDocument.load(bytes, { updateMetadata: false });
  assert.equal(r.getTitle(), undefined); assert.equal(r.getCreationDate(), undefined);
  assert.equal(r.catalog.has(N('Metadata')), false);
  assert.equal(r.catalog.has(N('OpenAction')), false);
  assert.ok(r.catalog.lookup(N('Names'), PDFDict).has(N('Dests')));
  const annots = r.getPage(0).node.lookup(N('Annots'), PDFArray);
  assert.equal(annots.size(), 2);
  const link = annots.lookup(0, PDFDict);
  assert.ok(link.lookup(N('A'), PDFDict).has(N('URI')));
});

test('writeMeta scrub keeps no dates or custom Info keys', async () => {
  const d = await dirty();
  const m = { title: 'Mine', author: '', subject: '', keywords: '', creator: '', producer: '' };
  const raw = Buffer.from(await writeMeta(await d.save(), m, true)).toString('latin1');
  assert.ok(!raw.includes('Secret') && !raw.includes('CreationDate') && !raw.includes('ModDate'));
});

test('scrubMetadata refuses encrypted input', () => {
  assert.throws(() => scrubMetadata({ isEncrypted: true } as unknown as PDFDocument), /Unlock/);
});
