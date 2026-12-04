import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fontkit from '@cantoo/fontkit';
import { PDFDocument, PDFName, StandardFonts, type PDFFont, type PDFPage } from '@cantoo/pdf-lib';
import { OPS, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

import { latin1 } from '../src/lib/pdfContent.ts';
import { analyzePageText, applyTextEdits, readPageContent, type ItemEdit } from '../src/lib/pdfTextEdit.ts';
import { fileContains } from './fileScan.ts';

const LIBERATION = readFileSync('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf');

interface JsItem { str: string; x: number; y: number; font: string }

/** Text items as pdf.js extracts them, with the real font name of each item. */
async function pdfjsText(bytes: Uint8Array, pageNo = 1) {
  const doc = await getDocument({ data: bytes.slice(), fontExtraProperties: true }).promise;
  const page = await doc.getPage(pageNo);
  const ops = await page.getOperatorList();
  const names = new Map<string, string>();
  ops.fnArray.forEach((fn, i) => {
    if (fn !== OPS.setFont) return;
    const id = String(ops.argsArray[i][0]);
    names.set(id, String((page.commonObjs.get(id) as { name?: string }).name));
  });
  const tc = await page.getTextContent();
  const items: JsItem[] = tc.items
    .filter((it) => 'str' in it && it.str.trim())
    .map((it) => {
      const t = it as { str: string; transform: number[]; fontName: string };
      return { str: t.str, x: t.transform[4], y: t.transform[5], font: names.get(t.fontName) ?? t.fontName };
    });
  const text = items.map((i) => i.str).join(' ').replace(/\s+/g, ' ');
  const fillOps = ops.fnArray.filter((fn) => fn === OPS.fill || fn === OPS.eoFill).length;
  await doc.loadingTask.destroy();
  return { items, text, fillOps };
}

/** Inflated page content plus the hex spelling of a string, to prove old text is truly gone. */
async function rawContent(bytes: Uint8Array, pageIndex = 0) {
  const doc = await PDFDocument.load(bytes);
  return new TextDecoder('latin1').decode(readPageContent(doc.context, doc.getPage(pageIndex)));
}
const hexOf = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
const assertGone = (raw: string, s: string) => {
  assert.ok(!raw.includes(s), `"${s}" still in the content stream`);
  assert.ok(!raw.toLowerCase().replace(/\s/g, '').includes(hexOf(s)), `"${s}" still in the content stream as hex`);
};

async function edit(bytes: Uint8Array, edits: Record<string, ItemEdit>) {
  const doc = await PDFDocument.load(bytes);
  const outcomes = await applyTextEdits(doc, new Map(Object.entries(edits)));
  return { bytes: await doc.save(), outcomes };
}

async function itemsOf(bytes: Uint8Array, pageIndex = 0) {
  return analyzePageText(await PDFDocument.load(bytes), pageIndex).items;
}

/** A page whose content stream is exactly `content`, with fonts registered under the given keys. */
async function rawPage(content: string | string[], fonts: Record<string, StandardFonts>) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 800]);
  for (const [key, f] of Object.entries(fonts)) {
    const font: PDFFont = await doc.embedFont(f);
    page.node.normalizedEntries().Font.set(PDFName.of(key), font.ref);
  }
  const ctx = doc.context;
  const streams = (Array.isArray(content) ? content : [content]).map((c, i) =>
    ctx.register(i % 2 ? ctx.stream(latin1(c)) : ctx.flateStream(latin1(c))),
  );
  page.node.set(PDFName.of('Contents'), streams.length === 1 ? streams[0] : ctx.obj(streams));
  return doc.save();
}

async function samplePdf() {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const p: PDFPage = doc.addPage([595, 842]);
  p.drawText('Annual Report 2026', { x: 56, y: 760, size: 22, font: bold });
  p.drawText('Body text stays put.', { x: 56, y: 700, size: 11, font: reg });
  p.drawText('CODE_REF', { x: 420, y: 630, size: 10, font: mono });
  return doc.save();
}

test('replace and delete rewrite the stream: old text is gone from extraction and raw content, same font, no boxes', async () => {
  const bytes = await samplePdf();
  const before = await pdfjsText(bytes);
  const items = await itemsOf(bytes);
  const title = items.find((i) => i.text === 'Annual Report 2026')!;
  const code = items.find((i) => i.text === 'CODE_REF')!;
  assert.ok(title?.editable && code?.editable);

  const out = await edit(bytes, { [title.id]: { text: 'Annual Report 2027' }, [code.id]: { text: '' } });
  assert.deepEqual(out.outcomes.map((o) => o.result).sort(), ['deleted', 'native']);
  const after = await pdfjsText(out.bytes);
  assert.ok(after.text.includes('Annual Report 2027'));
  assert.ok(!after.items.some((i) => i.str.includes('2026')), 'old string must not be extractable');
  assert.ok(!after.items.some((i) => i.str.includes('CODE_REF')), 'deleted string must not be extractable');
  const raw = await rawContent(out.bytes);
  assertGone(raw, 'Annual Report 2026');
  assertGone(raw, 'CODE_REF');
  assert.equal(after.fillOps, before.fillOps, 'no rectangles painted');
  assert.ok(!/\bre\b/.test(raw), 'no cover rectangles in the stream');

  const newItem = after.items.find((i) => i.str.includes('2027'))!;
  const oldItem = before.items.find((i) => i.str.includes('2026'))!;
  assert.equal(newItem.font, oldItem.font, 'same font resource as the original');
  assert.equal(newItem.font, 'Helvetica-Bold');
  assert.ok(Math.abs(newItem.x - oldItem.x) < 0.01 && Math.abs(newItem.y - oldItem.y) < 0.01, 'same baseline origin');
  const body = after.items.find((i) => i.str.includes('Body text'))!;
  assert.ok(Math.abs(body.x - 56) < 0.01 && Math.abs(body.y - 700) < 0.01, 'other text untouched');
});

test('TJ arrays: kerning and word gaps of the unchanged part are kept exactly', async () => {
  const bytes = await rawPage('BT /F1 20 Tf 72 700 Td [(W) 80 (orld) -600 (wide) 40 (!)] TJ ET', { F1: StandardFonts.Helvetica });
  const [item] = await itemsOf(bytes);
  assert.equal(item.text, 'World wide!');
  const out = await edit(bytes, { [item.id]: { text: 'World wade!' } });
  const raw = await rawContent(out.bytes);
  assert.match(raw, /<57>\s*80\s*<6f726c64>/, 'pair kerning W→o kept');
  assert.match(raw, /-600\s*<77/, 'word gap kept');
  assert.match(raw, /40\s*<21>/, 'kerning before ! kept in the shifted suffix');
  assertGone(raw, 'wide');
  const after = await pdfjsText(out.bytes);
  assert.ok(after.text.replace(/\s/g, '').includes('Worldwade!'));
  const [edited] = await itemsOf(out.bytes);
  assert.equal(edited.text, 'World wade!');
  assert.ok(Math.abs(edited.origin[0] - item.origin[0]) < 1e-6);
});

test('multi-stream page: BT in one stream, ET in the next', async () => {
  const bytes = await rawPage(['BT /F1 18 Tf 72 600 Td (Hello) Tj', '( there) Tj ET'], { F1: StandardFonts.Helvetica });
  const [item] = await itemsOf(bytes);
  assert.equal(item.text, 'Hello there');
  const out = await edit(bytes, { [item.id]: { text: 'Hello world' } });
  const after = await pdfjsText(out.bytes);
  assert.ok(after.text.includes('Hello world'));
  assert.ok(!after.text.includes('there'));
  assertGone(await rawContent(out.bytes), 'there');
});

test('deleting a run keeps the next run (same text object) exactly where it was', async () => {
  const bytes = await rawPage('BT /F1 12 Tf 72 500 Td (Delete me) Tj /F2 12 Tf ( keep this) Tj ET', {
    F1: StandardFonts.Helvetica, F2: StandardFonts.TimesRoman,
  });
  const before = await pdfjsText(bytes);
  const items = await itemsOf(bytes);
  const del = items.find((i) => i.text === 'Delete me')!;
  const out = await edit(bytes, { [del.id]: { text: '' } });
  const after = await pdfjsText(out.bytes);
  const keep0 = before.items.find((i) => i.str.includes('keep'))!;
  const keep1 = after.items.find((i) => i.str.includes('keep'))!;
  assert.ok(Math.abs(keep0.x - keep1.x) < 1e-3, 'following text did not move');
  assert.ok(!after.items.some((i) => i.str.includes('Delete')));
  assertGone(await rawContent(out.bytes), 'Delete me');
});

test('Type0 subset: edits using glyphs in the subset keep the embedded font; missing glyphs are reported', async () => {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const f = await doc.embedFont(LIBERATION, { subset: true });
  doc.addPage([400, 400]).drawText('Hello World', { x: 50, y: 300, size: 24, font: f });
  const sub = await doc.save();

  const [item] = await itemsOf(sub);
  assert.equal(item.text, 'Hello World');
  const before = await pdfjsText(sub);
  const out = await edit(sub, { [item.id]: { text: 'Held Wold' } });
  assert.equal(out.outcomes[0].result, 'native');
  const after = await pdfjsText(out.bytes);
  const edited = after.items.find((i) => i.str.includes('Held'))!;
  assert.equal(edited.font, before.items[0].font, 'embedded subset font reused');
  assert.ok(!after.text.includes('Hello'));

  const miss = await edit(sub, { [item.id]: { text: 'Hello Zebra' } });
  assert.equal(miss.outcomes[0].result, 'unavailable');
  assert.deepEqual(miss.outcomes[0].missing.sort(), ['Z', 'a', 'b']);
});

test('inspector styles are written natively: size, colour, opacity, spacing, align, faux bold/italic, underline, move', async () => {
  const bytes = await rawPage('BT /F1 12 Tf 72 500 Td (Styled line) Tj ET 0 0 1 rg', { F1: StandardFonts.Helvetica });
  const [item] = await itemsOf(bytes);
  const out = await edit(bytes, {
    [item.id]: { size: 18, color: '#cc0000', opacity: 0.5, letterSpacing: 1, bold: true, italic: true, underline: true, dx: 10, dy: -20 },
  });
  const raw = await rawContent(out.bytes);
  assert.match(raw, /0\.8 0 0 rg/, 'new fill colour');
  assert.match(raw, /\/F1 18 Tf/, 'new size on the same font');
  assert.match(raw, /\/F1 12 Tf/, 'size restored for what follows');
  assert.match(raw, /\/IGA1 gs/, 'opacity via ExtGState');
  assert.match(raw, /1 Tc/);
  assert.match(raw, /2 Tr/, 'faux bold');
  assert.match(raw, /re f Q/, 'underline drawn as a rule');
  const after = await pdfjsText(out.bytes);
  const moved = after.items.find((i) => i.str.includes('Styled'))!;
  assert.ok(Math.abs(moved.y - 480) < 0.01, `moved down by 20 (got ${moved.y})`);
  assert.ok(Math.abs(moved.x - 82) < 1.5, `moved right by 10 (got ${moved.x})`); // pdf.js folds Tc into item origins
  const [again] = await itemsOf(out.bytes);
  assert.ok(Math.abs(again.origin[0] - 82) < 1e-6 && Math.abs(again.origin[1] - 480) < 1e-6, 'exact origin');
  assert.equal(again.text, 'Styled line');
  assert.ok(Math.abs(again.size - 18) < 1e-6);
  assert.equal(again.color, '#cc0000');
});

test('deleted/replaced text leaves the whole file: no orphaned streams, no /ActualText copies', async () => {
  const bytes = await samplePdf();
  const items = await itemsOf(bytes);
  const out = await edit(bytes, {
    [items.find((i) => i.text === 'Annual Report 2026')!.id]: { text: 'Annual Report 2027' },
    [items.find((i) => i.text === 'CODE_REF')!.id]: { text: '' },
  });
  assert.ok(await fileContains(bytes, 'CODE_REF'), 'precondition: the original file has it');
  assert.equal(await fileContains(out.bytes, 'CODE_REF'), null);
  assert.equal(await fileContains(out.bytes, 'Annual Report 2026'), null);

  // tagged content: the marked-content /ActualText would keep a copy of the deleted words
  const tagged = await rawPage(
    ['/Span <</ActualText (SECRET-42) /MCID 0>> BDC BT /F1 12 Tf 72 500 Td (SECRET-42) Tj ET EMC', 'BT /F1 12 Tf 72 400 Td (Public line) Tj ET'],
    { F1: StandardFonts.Helvetica },
  );
  assert.ok(await fileContains(tagged, 'SECRET-42'));
  const secret = (await itemsOf(tagged)).find((i) => i.text === 'SECRET-42')!;
  const cleaned = await edit(tagged, { [secret.id]: { text: '' } });
  assert.equal(await fileContains(cleaned.bytes, 'SECRET-42'), null);
  assert.ok((await pdfjsText(cleaned.bytes)).text.includes('Public line'));
  assert.match(await rawContent(cleaned.bytes), /\/Span <<\/MCID 0>> BDC/, 'structure kept, text copy dropped');
});

test('a content stream shared with another page is kept for that page', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const ctx = doc.context;
  const shared = ctx.register(ctx.flateStream(latin1('BT /F1 14 Tf 72 700 Td (Shared header) Tj ET')));
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage([400, 800]);
    page.node.normalizedEntries().Font.set(PDFName.of('F1'), font.ref);
    page.node.set(PDFName.of('Contents'), shared);
  }
  const bytes = await doc.save();
  const [item] = await itemsOf(bytes, 0);
  const out = await edit(bytes, { [item.id]: { text: 'Edited header' } });
  assert.ok((await pdfjsText(out.bytes, 1)).text.includes('Edited header'));
  assert.ok((await pdfjsText(out.bytes, 2)).text.includes('Shared header'), 'page 2 still uses the shared stream');
});
