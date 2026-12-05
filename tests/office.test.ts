import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PDFArray,
  PDFDocument,
  PDFDict,
  PDFName,
  PDFRawStream,
  PDFString,
  StandardFonts,
  parsePDFAConformanceFromXmp,
} from '@cantoo/pdf-lib';
import {
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
} from 'docx';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';

import { parseMarkdown, render } from '../src/lib/compose.ts';
import { excelToPdf, pptxToPdf, wordToPdf } from '../src/lib/officeToPdf.ts';
import { protect } from '../src/lib/ops.ts';
import {
  pdfToExcel,
  pdfToMarkdown,
  pdfToPptx,
  pdfToWord,
} from '../src/lib/pdfToOffice.ts';
import { convertToPdfA } from '../src/lib/pdfa.ts';

interface TextItemLike {
  str?: string;
}

async function readPdfPages(bytes: Uint8Array): Promise<{ width: number; height: number; text: string }[]> {
  const doc = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const pages: { width: number; height: number; text: string }[] = [];

  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const text = (content.items as TextItemLike[])
        .map((item) => item.str ?? '')
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      pages.push({
        width: Math.round(viewport.width),
        height: Math.round(viewport.height),
        text,
      });
    }
  } finally {
    void doc.loadingTask.destroy();
  }

  return pages;
}

test('pdfToMarkdown reconstructs headings, paragraphs, lists, and page breaks', async () => {
  const page1 = await render(
    parseMarkdown(
      '# Engineering Update\n\nAll services are healthy.\n\n## Action Items\n\n- Rotate keys\n- Audit backups\n\n1. Verify logs',
    ),
  );
  const page2 = await render(parseMarkdown('## Appendix\n\nClosing notes.'));

  const merged = await PDFDocument.create();
  const [d1, d2] = await Promise.all([PDFDocument.load(page1), PDFDocument.load(page2)]);
  for (const p of await merged.copyPages(d1, d1.getPageIndices())) merged.addPage(p);
  for (const p of await merged.copyPages(d2, d2.getPageIndices())) merged.addPage(p);

  const md = await pdfToMarkdown(await merged.save());
  assert.ok(md.includes('# Engineering Update'));
  assert.ok(md.includes('All services are healthy.'));
  assert.ok(md.includes('## Action Items'));
  assert.ok(md.includes('- Rotate keys'));
  assert.ok(md.includes('1. Verify logs'));
  assert.ok(md.includes('---'));
  assert.ok(md.includes('## Appendix'));

  const blank = await PDFDocument.create();
  blank.addPage([300, 300]);
  assert.equal(await pdfToMarkdown(await blank.save()), '');
});

test('pdfToWord and wordToPdf preserve headings, text, lists, and tables', async () => {
  const srcPdf = await render(
    parseMarkdown('# Policy Brief\n\nKeep data local.\n\n- Zero uploads\n- Client-side only'),
  );
  // mammoth does not read the text boxes of the default 'layout' output
  const generatedDocx = await pdfToWord(srcPdf, { layout: 'flow' });
  const extractedFromDocx = await mammoth.extractRawText({ buffer: Buffer.from(generatedDocx) });
  assert.ok(extractedFromDocx.value.includes('Policy Brief'));
  assert.ok(extractedFromDocx.value.includes('Keep data local.'));
  assert.ok(extractedFromDocx.value.includes('Zero uploads'));

  const docxDoc = new Document({
    sections: [
      {
        children: [
          new Paragraph({ text: 'Service SLA', heading: HeadingLevel.HEADING_1 }),
          new Paragraph({
            children: [
              new TextRun('Uptime target is '),
              new TextRun({ text: '99.9%', bold: true }),
              new TextRun('.'),
            ],
          }),
          new Paragraph({ text: 'Automated backups', bullet: { level: 0 } }),
          new Table({
            rows: [
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph('Tier')] }),
                  new TableCell({ children: [new Paragraph('Response')] }),
                ],
              }),
              new TableRow({
                children: [
                  new TableCell({ children: [new Paragraph('Gold')] }),
                  new TableCell({ children: [new Paragraph('15 min')] }),
                ],
              }),
            ],
          }),
        ],
      },
    ],
  });

  const docxBytes = await Packer.pack(docxDoc, 'uint8array');
  const pdfBytes = await wordToPdf(docxBytes, { title: 'SLA Doc' });
  const pages = await readPdfPages(pdfBytes);

  assert.equal(pages.length, 1);
  assert.ok(pages[0].text.includes('Service SLA'));
  assert.ok(pages[0].text.includes('99.9%'));
  assert.ok(pages[0].text.includes('Automated backups'));
  assert.ok(pages[0].text.includes('Gold'));
  assert.ok(pages[0].text.includes('15 min'));
});

test('pdfToExcel clusters X/Y positioned items into rows and columns', async () => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);

  const p1 = pdf.addPage([500, 400]);
  const rows1 = [
    ['Item', 'Qty', 'Total'],
    ['Paper', '10', '250'],
    ['Toner', '2', '1800'],
  ];
  rows1.forEach((row, rIdx) => {
    const y = 340 - rIdx * 24;
    p1.drawText(row[0], { x: 40, y, size: 11, font });
    p1.drawText(row[1], { x: 180, y, size: 11, font });
    p1.drawText(row[2], { x: 280, y, size: 11, font });
  });

  const p2 = pdf.addPage([500, 400]);
  p2.drawText('Summary', { x: 40, y: 340, size: 11, font });
  p2.drawText('2050', { x: 280, y: 340, size: 11, font });

  const pdfBytes = await pdf.save();
  const xlsxBytes = await pdfToExcel(pdfBytes);
  const wb = XLSX.read(xlsxBytes, { type: 'array' });

  assert.deepEqual(wb.SheetNames, ['Page 1', 'Page 2']);
  const sheet1Rows = XLSX.utils.sheet_to_json(wb.Sheets['Page 1'], { header: 1 });
  assert.deepEqual(sheet1Rows, [
    ['Item', 'Qty', 'Total'],
    ['Paper', 10, 250],
    ['Toner', 2, 1800],
  ]);

  const combinedBytes = await pdfToExcel(pdfBytes, { singleSheet: true });
  const combinedWb = XLSX.read(combinedBytes, { type: 'array' });
  assert.deepEqual(combinedWb.SheetNames, ['PDF Data']);
  const combinedRows = XLSX.utils.sheet_to_json(combinedWb.Sheets['PDF Data'], { header: 1 });
  assert.equal(combinedRows.length, 4);
});

test('excelToPdf renders formatted multi-sheet workbooks and paginates long tables', async () => {
  const wb = XLSX.utils.book_new();
  const wideRows = [
    ['ID', 'Date', 'Region', 'Rep', 'Units', 'Revenue'],
    ...Array.from({ length: 45 }, (_, i) => [
      `R-${i + 1}`,
      '2026-12-01',
      'APAC',
      'Sam',
      i + 1,
      (i + 1) * 100,
    ]),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(wideRows), 'Sales');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['']]), 'Blank');

  const xlsxBytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
  const pdfBytes = await excelToPdf(xlsxBytes, { title: 'Sales Workbook' });
  const pages = await readPdfPages(pdfBytes);

  assert.ok(pages.length >= 3);
  assert.ok(pages[0].width > pages[0].height, 'wide 6-column sheet defaults to landscape');
  assert.ok(pages[0].text.includes('Sales'));
  assert.ok(pages[0].text.includes('Revenue'));
  assert.ok(pages[1].text.includes('Sales (cont.)'));
  assert.ok(pages[1].text.includes('Revenue'), 'header repeats on continuation page');
  assert.ok(pages[pages.length - 1].text.includes('(Empty sheet)'));
});

test('pdfToPptx and pptxToPdf convert slides cleanly', async () => {
  const srcPdf = await render(parseMarkdown('# Slide One\n\nFirst bullet point.'));
  const pptxFromPdf = await pdfToPptx(srcPdf);
  const zip = await JSZip.loadAsync(pptxFromPdf);
  const slideXml = await zip.file('ppt/slides/slide1.xml')?.async('string');
  assert.ok(slideXml && slideXml.includes('Slide One'));
  assert.ok(slideXml.includes('First bullet point.'));

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  const s1 = pptx.addSlide();
  s1.addText('Product Launch', { x: 0.5, y: 0.4, w: 9, h: 0.8, fontSize: 28, bold: true });
  s1.addText(
    [
      { text: 'Local processing', options: { bullet: true } },
      { text: 'Zero server cost', options: { bullet: true } },
    ],
    { x: 0.5, y: 1.4, w: 9, h: 3, fontSize: 16 },
  );
  const s2 = pptx.addSlide();
  s2.addText('Pricing Table', { x: 0.5, y: 0.4, w: 9, h: 0.8, fontSize: 24, bold: true });
  s2.addTable([[{ text: 'Plan' }, { text: 'Price' }], [{ text: 'Free' }, { text: '$0' }]], {
    x: 0.5,
    y: 1.4,
    w: 8,
  });

  const pptxBytes = (await pptx.write({ outputType: 'uint8array' })) as Uint8Array;
  const pdfBytes = await pptxToPdf(pptxBytes);
  const pages = await readPdfPages(pdfBytes);

  assert.equal(pages.length, 2);
  assert.ok(pages[0].width > pages[0].height, 'slides render in landscape');
  assert.ok(pages[0].text.includes('Product Launch'));
  assert.ok(pages[0].text.includes('Local processing'));
  assert.ok(pages[0].text.includes('Slide 1 / 2'));
  assert.ok(pages[1].text.includes('Pricing Table'));
  assert.ok(pages[1].text.includes('Free'));
  assert.ok(pages[1].text.includes('Slide 2 / 2'));

  const cleanPdf = await pptxToPdf(pptxBytes, { showSlideNumbers: false });
  const cleanPages = await readPdfPages(cleanPdf);
  assert.ok(!cleanPages[0].text.includes('Slide 1 / 2'));
});

test('convertToPdfA normalizes to 1B/2B, strips JS & external refs, adds XMP and OutputIntent', async () => {
  const d = await PDFDocument.create();
  d.setTitle('Compliance Archive');
  d.setAuthor('Inkgraft QA');
  d.setKeywords(['archive', 'compliance']);

  const font = await d.embedFont(StandardFonts.Helvetica);
  const page = d.addPage([320, 420]);
  page.drawText('Preserved Content', { x: 30, y: 340, size: 14, font });

  d.addJavaScript('alertScript', 'app.alert("unsafe");');
  const uriAction = d.context.obj({
    Type: 'Action',
    S: 'URI',
    URI: PDFString.of('https://external.example.com/beacon'),
  });
  const linkAnnot = d.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [20, 20, 120, 40],
    A: d.context.register(uriAction),
  });
  page.node.set(PDFName.of('Annots'), d.context.obj([d.context.register(linkAnnot)]));
  page.node.set(PDFName.of('AA'), d.context.obj({ O: d.context.register(uriAction) }));

  const dirtyBytes = await d.save({ useObjectStreams: false });

  for (const part of ['1B', '2B'] as const) {
    const out = await convertToPdfA(dirtyBytes, part);
    const rawLatin = Buffer.from(out).toString('latin1');
    const expectedHeader = part === '1B' ? '%PDF-1.4' : '%PDF-1.7';
    assert.ok(rawLatin.startsWith(expectedHeader), `expected header ${expectedHeader}`);

    assert.ok(!rawLatin.includes('app.alert'), 'JavaScript stripped');
    assert.ok(!rawLatin.includes('external.example.com'), 'external URI stripped');

    const loaded = await PDFDocument.load(out, { updateMetadata: false });
    assert.equal(loaded.catalog.has(PDFName.of('Names')), false);
    assert.equal(loaded.catalog.has(PDFName.of('OpenAction')), false);
    assert.equal(loaded.catalog.has(PDFName.of('AA')), false);
    assert.ok(loaded.context.trailerInfo.ID !== undefined, 'file ID present');

    const outputIntents = loaded.catalog.get(PDFName.of('OutputIntents'));
    assert.ok(outputIntents, 'OutputIntents present on catalog');
    const intentList = loaded.context.lookup(outputIntents);
    assert.ok(intentList instanceof PDFArray);
    const firstIntent = loaded.context.lookup(intentList.get(0));
    assert.ok(firstIntent instanceof PDFDict);
    assert.equal(firstIntent.get(PDFName.of('S'))?.toString(), '/GTS_PDFA1');
    assert.equal(
      firstIntent.get(PDFName.of('OutputConditionIdentifier'))?.toString(),
      '(sRGB IEC61966-2.1)',
    );

    const metaRef = loaded.catalog.get(PDFName.of('Metadata'));
    const metaStream = loaded.context.lookup(metaRef);
    assert.ok(metaStream instanceof PDFRawStream);
    const xmp = Buffer.from(metaStream.contents).toString('utf8');
    assert.deepEqual(parsePDFAConformanceFromXmp(xmp), {
      part: part === '1B' ? 1 : 2,
      level: 'B',
    });

    const pages = await readPdfPages(out);
    assert.equal(pages[0].text, 'Preserved Content');
  }

  const encrypted = await protect(dirtyBytes, 'secret', {
    printing: true,
    copying: false,
    modifying: false,
  });
  await assert.rejects(() => convertToPdfA(encrypted, '2B'), /password|encrypt/i);
});
