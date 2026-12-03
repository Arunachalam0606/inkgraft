import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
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
