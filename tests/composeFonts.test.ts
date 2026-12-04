import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { PDFDocument, PDFName, PDFDict } from '@cantoo/pdf-lib';
import { isRtlText, pickFile, splitFaces, visualOrder, wordDir, type Manifest } from '../src/lib/composeFonts.ts';
import { woffToSfnt } from '../src/lib/woff.ts';
import { parseMarkdown, render } from '../src/lib/compose.ts';

const DIR = 'public/vendor/fonts/noto';
if (!existsSync(`${DIR}/manifest.json`)) execFileSync('node', ['scripts/vendor.mjs']); // public/vendor is generated, not committed
const manifest: Manifest = JSON.parse(readFileSync(`${DIR}/manifest.json`, 'utf8'));
const fonts = { manifest, load: async (f: string) => new Uint8Array(readFileSync(`${DIR}/${f}`)) };

/** Font names used on page 1 of a PDF. */
async function fontNames(bytes: Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes);
  const res = doc.getPage(0).node.Resources()!;
  const dict = res.lookup(PDFName.of('Font'), PDFDict);
  return dict.keys().map((k) => (dict.lookup(k, PDFDict).get(PDFName.of('BaseFont')) as PDFName).decodeText().replace(/^[A-Z]{6}\+/, ''));
}

test('script to font file: each script maps to its own Noto file, Latin and digits to noto-sans', () => {
  const file = (ch: string, ja = false) => splitFaces(manifest, ch, ja)[0].file;
  assert.match(file('த'), /^noto-sans-tamil-tamil/);
  assert.match(file('م'), /^noto-sans-arabic-arabic/);
  assert.match(file('ש'), /^noto-sans-hebrew-hebrew/);
  assert.match(file('क'), /^noto-sans-devanagari/);
  assert.match(file('a'), /^noto-sans-latin-400/);
  assert.match(file('ж'), /^noto-sans-cyrillic/);
  assert.match(file('한'), /^noto-sans-kr-/);
  assert.match(file('中'), /^noto-sans-sc-/);
  assert.match(file('中', true), /^noto-sans-jp-/);
  assert.match(file('か'), /^noto-sans-jp-/);
  assert.equal(pickFile(manifest, ['noto-sans'], 0x10ffff), undefined);
});

test('a mixed Tamil + English line splits into pieces of different fonts', () => {
  const pieces = splitFaces(manifest, 'விலை 9,500 per sqft');
  assert.ok(pieces.some((p) => p.file.includes('tamil')) && pieces.some((p) => p.file.includes('latin')));
  assert.equal(pieces.map((p) => p.text).join(''), 'விலை 9,500 per sqft');
});

test('visualOrder: LTR text with an Arabic phrase reverses only the phrase; an RTL paragraph mirrors the line and keeps Latin and numbers in order', () => {
  const w = (s: string) => ({ s, dir: wordDir(s) });
  const ltr = visualOrder([w('see'), w('مرحبا'), w('بالعالم'), w('now')], false).map((x) => x.s);
  assert.deepEqual(ltr, ['see', 'بالعالم', 'مرحبا', 'now']);
  const rtl = visualOrder([w('مرحبا'), w('بالعالم'), w('2025'), w('Google'), w('Docs')], true).map((x) => x.s);
  assert.deepEqual(rtl, ['Google', 'Docs', '2025', 'بالعالم', 'مرحبا']);
  assert.equal(isRtlText('  123 مرحبا'), true);
  assert.equal(isRtlText('Hello مرحبا'), false);
  assert.equal(wordDir('42'), 'N');
});

test('woffToSfnt rebuilds a TrueType font', async () => {
  const sfnt = await woffToSfnt(new Uint8Array(readFileSync(`${DIR}/noto-sans-tamil-tamil-400-normal.woff`)));
  assert.ok([0x00010000, 0x4f54544f].includes(new DataView(sfnt.buffer).getUint32(0)));
  await assert.rejects(woffToSfnt(new Uint8Array(40)), /not a WOFF/);
});

test('render embeds one font per script on a three-script page and keeps ASCII-only documents on the standard fonts', async () => {
  const md = '# Report / அறிக்கை / تقرير\n\nமொத்த விலை 9,500 per sqft in Chennai.\n\nمرحبا بالعالم 2025 and some English words here.\n\n| a | b |\n| - | - |\n| வணக்கம் | hello |';
  const names = await fontNames(await render(parseMarkdown(md), { fonts }));
  assert.ok(names.some((n) => /Tamil/.test(n)) && names.some((n) => /Arabic/.test(n)) && names.some((n) => /NotoSans-/.test(n)), names.join());
  const plain = await fontNames(await render(parseMarkdown('Hello world'), { fonts }));
  assert.ok(plain.every((n) => /Helvetica/.test(n)), plain.join());
});

test('render falls back to "?" instead of failing when the fonts cannot be loaded', async () => {
  const bytes = await render(parseMarkdown('தமிழ்'), { fonts: { manifest, load: async () => { throw new Error('offline'); } } });
  assert.ok((await fontNames(bytes)).every((n) => /Helvetica/.test(n)));
});
