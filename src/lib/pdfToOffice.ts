// Client-side PDF -> Office & Markdown conversions (pdfjs-dist + docx + xlsx + pptxgenjs). Pure: works in browser and Node.
import { Document, HeadingLevel, Packer, PageBreak, Paragraph, TextRun } from 'docx';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';
import { PDFDocument } from '@cantoo/pdf-lib';

import { pdfToWordLayout, type RenderArt } from './pdfToWordLayout.ts';

import type { PDFDocumentProxy } from 'pdfjs-dist';

interface RawTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  hasEOL: boolean;
}

interface ExtractedLine {
  y: number;
  x: number;
  fontSize: number;
  text: string;
  hasEOL: boolean;
  items: RawTextItem[];
}

interface ExtractedPage {
  pageNumber: number;
  width: number;
  height: number;
  lines: ExtractedLine[];
}

type SemanticBlock =
  | { kind: 'h1' | 'h2' | 'h3' | 'p'; text: string }
  | { kind: 'li'; marker: string; ordered: boolean; text: string };

interface CellSpan {
  x: number;
  endX: number;
  text: string;
}

interface ColumnBucket {
  anchorX: number;
  minX: number;
  maxEndX: number;
  rowSet: Set<number>;
}

export interface PdfToWordOptions {
  /** 'layout' (default) keeps the page design; 'flow' extracts headings, paragraphs and lists. */
  layout?: 'layout' | 'flow';
  pageBreaks?: boolean;
  renderArt?: RenderArt;
}

export interface PdfToPptxOptions {
  layout?: '16x9' | '4x3';
}

export interface PdfToExcelOptions {
  singleSheet?: boolean;
}

type PdfjsModule = typeof import('pdfjs-dist');

async function openPdfBytes(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const isNode =
    typeof process !== 'undefined' &&
    Boolean(process.versions?.node) &&
    typeof window === 'undefined';
  const legacySpecifier = 'pdfjs-dist/legacy/build/pdf.mjs';
  const pdfjs: PdfjsModule = isNode
    ? ((await import(/* @vite-ignore */ legacySpecifier)) as unknown as PdfjsModule)
    : await import('pdfjs-dist');
  return pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
}

function joinLineItems(items: RawTextItem[]): string {
  let out = '';
  let previous: RawTextItem | undefined;

  for (const item of items) {
    if (previous) {
      const gap = item.x - (previous.x + previous.width);
      const needsSpace =
        gap > Math.max(1.5, item.fontSize * 0.16) &&
        !out.endsWith(' ') &&
        !item.str.startsWith(' ');
      if (needsSpace) out += ' ';
    }

    out += item.str;
    previous = item;
  }

  return out.replace(/\s+/g, ' ').trim();
}

function groupItemsIntoLines(items: RawTextItem[]): ExtractedLine[] {
  if (!items.length) return [];

  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: { y: number; items: RawTextItem[] }[] = [];

  for (const item of sorted) {
    const tolerance = Math.max(3, item.fontSize * 0.45);
    const match = rows.find((row) => Math.abs(row.y - item.y) <= tolerance);
    if (match) {
      match.items.push(item);
      continue;
    }

    rows.push({ y: item.y, items: [item] });
  }

  return rows
    .map((row) => {
      row.items.sort((a, b) => a.x - b.x);
      const text = joinLineItems(row.items);
      const totalChars = row.items.reduce((sum, item) => sum + item.str.trim().length, 0) || 1;
      const weightedFontSize =
        row.items.reduce((sum, item) => sum + item.fontSize * item.str.trim().length, 0) /
        totalChars;

      return {
        y: row.y,
        x: row.items[0].x,
        fontSize: weightedFontSize || row.items[0].fontSize,
        text,
        hasEOL: row.items[row.items.length - 1].hasEOL,
        items: row.items,
      };
    })
    .filter((line) => line.text.length > 0);
}

async function extractPages(bytes: Uint8Array): Promise<ExtractedPage[]> {
  const doc = await openPdfBytes(bytes);
  const pages: ExtractedPage[] = [];

  try {
    for (let pageNumber = 1; pageNumber <= doc.numPages; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const rawItems: RawTextItem[] = [];

      for (const item of content.items) {
        if (!('str' in item) || typeof item.str !== 'string' || !item.str.trim()) continue;
        const [a, b, c, d, tx, ty] = item.transform;
        const [vx, vy] = viewport.convertToViewportPoint(tx, ty);
        const fontSize = Math.hypot(c, d) || Math.hypot(a, b) || item.height || 11;
        const width = item.width > 0 ? item.width : fontSize * item.str.length * 0.5;
        rawItems.push({
          str: item.str,
          x: vx,
          y: vy,
          width,
          height: item.height || fontSize,
          fontSize,
          hasEOL: Boolean(item.hasEOL),
        });
      }

      pages.push({
        pageNumber,
        width: viewport.width,
        height: viewport.height,
        lines: groupItemsIntoLines(rawItems),
      });
      page.cleanup();
    }
  } finally {
    void doc.loadingTask.destroy();
  }

  return pages;
}

function estimateBodyFontSize(pages: ExtractedPage[]): number {
  const weights = new Map<number, number>();

  for (const page of pages) {
    for (const line of page.lines) {
      const bucket = Math.round(line.fontSize * 2) / 2;
      weights.set(bucket, (weights.get(bucket) ?? 0) + line.text.length);
    }
  }

  let bestSize = 11;
  let bestWeight = -1;
  for (const [size, weight] of weights.entries()) {
    if (weight > bestWeight) {
      bestWeight = weight;
      bestSize = size;
    }
  }

  return bestSize;
}

function classifyLines(lines: ExtractedLine[], bodySize: number): SemanticBlock[] {
  const blocks: SemanticBlock[] = [];
  let previousLine: ExtractedLine | undefined;

  for (const line of lines) {
    const bulletMatch = line.text.match(/^(?:[•●○▪▫■□‣◦–—-]|\*)\s+(.+)$/);
    const orderedMatch = line.text.match(/^(\d{1,3}[.)]|[a-zA-Z][.)])\s+(.+)$/);
    const isHeading = line.fontSize >= bodySize * 1.18 && line.text.length <= 180 && !bulletMatch;

    if (isHeading) {
      const kind =
        line.fontSize >= bodySize * 1.6
          ? 'h1'
          : line.fontSize >= bodySize * 1.35
            ? 'h2'
            : 'h3';
      blocks.push({ kind, text: line.text });
      previousLine = line;
      continue;
    }

    if (bulletMatch) {
      blocks.push({ kind: 'li', ordered: false, marker: '-', text: bulletMatch[1].trim() });
      previousLine = line;
      continue;
    }

    if (orderedMatch) {
      blocks.push({
        kind: 'li',
        ordered: true,
        marker: orderedMatch[1].replace(')', '.'),
        text: orderedMatch[2].trim(),
      });
      previousLine = line;
      continue;
    }

    const previousBlock = blocks[blocks.length - 1];
    const verticalGap = previousLine ? line.y - previousLine.y : Infinity;
    const sameFlow =
      previousLine !== undefined &&
      verticalGap >= -2 &&
      verticalGap <= previousLine.fontSize * 1.75;

    if (sameFlow && previousBlock?.kind === 'li' && line.x > previousLine!.x + 4) {
      previousBlock.text = `${previousBlock.text} ${line.text}`;
      previousLine = line;
      continue;
    }

    if (
      sameFlow &&
      previousBlock?.kind === 'p' &&
      Math.abs(line.x - previousLine!.x) <= 45
    ) {
      previousBlock.text = `${previousBlock.text} ${line.text}`;
      previousLine = line;
      continue;
    }

    blocks.push({ kind: 'p', text: line.text });
    previousLine = line;
  }

  return blocks;
}

/** Reconstruct headings, paragraphs, and lists from a PDF into clean Markdown. */
export async function pdfToMarkdown(bytes: Uint8Array): Promise<string> {
  const pages = await extractPages(bytes);
  const bodySize = estimateBodyFontSize(pages);
  const pageOutputs: string[] = [];

  for (const page of pages) {
    const blocks = classifyLines(page.lines, bodySize);
    if (!blocks.length) continue;

    const lines: string[] = [];
    let previousKind: SemanticBlock['kind'] | undefined;

    for (const block of blocks) {
      const prefix =
        previousKind && !(previousKind === 'li' && block.kind === 'li') ? '\n' : '';

      if (block.kind === 'h1') lines.push(`${prefix}# ${block.text}`);
      else if (block.kind === 'h2') lines.push(`${prefix}## ${block.text}`);
      else if (block.kind === 'h3') lines.push(`${prefix}### ${block.text}`);
      else if (block.kind === 'li') lines.push(`${prefix}${block.marker} ${block.text}`);
      else lines.push(`${prefix}${block.text}`);

      previousKind = block.kind;
    }

    pageOutputs.push(lines.join('\n'));
  }

  return pageOutputs.join('\n\n---\n\n');
}

/** Build a .docx that keeps the page layout, or one of flowing headings, paragraphs and lists. */
export async function pdfToWord(
  bytes: Uint8Array,
  options: PdfToWordOptions = {},
): Promise<Uint8Array> {
  // pdf-lib cannot rewrite encrypted or damaged files that pdf.js can still read: those get the flowing text
  const rewritable = () => PDFDocument.load(bytes).then(() => true, () => false);
  if ((options.layout ?? 'layout') === 'layout' && (await rewritable())) {
    return pdfToWordLayout(bytes, options.renderArt);
  }
  const pageBreaks = options.pageBreaks ?? true;
  const pages = await extractPages(bytes);
  const bodySize = estimateBodyFontSize(pages);
  const children: Paragraph[] = [];

  for (let index = 0; index < pages.length; index++) {
    const page = pages[index];
    const blocks = classifyLines(page.lines, bodySize);

    if (pageBreaks && index > 0 && children.length > 0 && blocks.length > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }));
    }

    for (const block of blocks) {
      if (block.kind === 'h1') {
        children.push(
          new Paragraph({
            text: block.text,
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 240, after: 120 },
          }),
        );
        continue;
      }

      if (block.kind === 'h2') {
        children.push(
          new Paragraph({
            text: block.text,
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 100 },
          }),
        );
        continue;
      }

      if (block.kind === 'h3') {
        children.push(
          new Paragraph({
            text: block.text,
            heading: HeadingLevel.HEADING_3,
            spacing: { before: 160, after: 80 },
          }),
        );
        continue;
      }

      if (block.kind === 'li' && !block.ordered) {
        children.push(
          new Paragraph({
            text: block.text,
            bullet: { level: 0 },
            spacing: { after: 60 },
          }),
        );
        continue;
      }

      if (block.kind === 'li') {
        children.push(
          new Paragraph({
            children: [new TextRun(`${block.marker} ${block.text}`)],
            indent: { left: 360 },
            spacing: { after: 60 },
          }),
        );
        continue;
      }

      children.push(
        new Paragraph({
          children: [new TextRun(block.text)],
          spacing: { after: 120 },
        }),
      );
    }
  }

  if (!children.length) {
    children.push(new Paragraph({ children: [new TextRun('')] }));
  }

  const doc = new Document({
    sections: [{ children }],
  });

  return Packer.pack(doc, 'uint8array');
}

/** Extract page titles and body blocks into PowerPoint slides (.pptx). */
export async function pdfToPptx(
  bytes: Uint8Array,
  options: PdfToPptxOptions = {},
): Promise<Uint8Array> {
  const pages = await extractPages(bytes);
  const bodySize = estimateBodyFontSize(pages);
  const pptx = new PptxGenJS();
  pptx.layout = options.layout === '4x3' ? 'LAYOUT_4x3' : 'LAYOUT_16x9';

  const slideWidth = options.layout === '4x3' ? 8.8 : 12.1;
  const bodyHeight = options.layout === '4x3' ? 5.6 : 5.4;

  for (const page of pages) {
    const slide = pptx.addSlide();
    const blocks = classifyLines(page.lines, bodySize);

    if (!blocks.length) {
      slide.addText(`Page ${page.pageNumber}`, {
        x: 0.6,
        y: 0.4,
        w: slideWidth,
        h: 0.7,
        fontSize: 22,
        bold: true,
        color: '1E293B',
      });
      continue;
    }

    const firstHeadingIndex = blocks.findIndex(
      (b) => b.kind === 'h1' || b.kind === 'h2' || b.kind === 'h3',
    );
    const titleBlock = firstHeadingIndex === 0 ? blocks[0] : undefined;
    const title = titleBlock ? titleBlock.text : `Page ${page.pageNumber}`;
    const bodyBlocks = titleBlock ? blocks.slice(1) : blocks;

    slide.addText(title, {
      x: 0.6,
      y: 0.4,
      w: slideWidth,
      h: 0.75,
      fontSize: 24,
      bold: true,
      color: '0F172A',
    });

    if (bodyBlocks.length > 0) {
      const textProps: PptxGenJS.TextProps[] = bodyBlocks.map((block, idx) => {
        const isSubheading = block.kind === 'h1' || block.kind === 'h2' || block.kind === 'h3';
        const isBullet = block.kind === 'li';
        return {
          text: block.kind === 'li' && block.ordered ? `${block.marker} ${block.text}` : block.text,
          options: {
            bullet: isBullet && !block.ordered ? true : undefined,
            bold: isSubheading,
            fontSize: isSubheading ? 16 : 13.5,
            color: isSubheading ? '1E293B' : '334155',
            breakLine: idx < bodyBlocks.length - 1,
            paraSpaceAfter: 6,
          },
        };
      });

      slide.addText(textProps, {
        x: 0.6,
        y: 1.25,
        w: slideWidth,
        h: bodyHeight,
        valign: 'top',
        wrap: true,
      });
    }
  }

  const out = await pptx.write({ outputType: 'uint8array' });
  return out instanceof Uint8Array ? out : new Uint8Array(out as ArrayBuffer);
}

function splitLineIntoCellSpans(line: ExtractedLine): CellSpan[] {
  const spans: CellSpan[] = [];

  for (const item of line.items) {
    const clean = item.str.trim();
    if (!clean) continue;
    const itemEnd = item.x + item.width;
    const prev = spans[spans.length - 1];
    const mergeGap = Math.max(4, item.fontSize * 0.85);

    if (prev && item.x - prev.endX <= mergeGap) {
      prev.text = `${prev.text} ${clean}`.replace(/\s+/g, ' ').trim();
      prev.endX = Math.max(prev.endX, itemEnd);
      continue;
    }

    spans.push({ x: item.x, endX: itemEnd, text: clean });
  }

  return spans;
}

function parseExcelCellValue(text: string): string | number {
  const trimmed = text.trim();
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed) && trimmed.length <= 15) {
    return Number(trimmed);
  }
  return trimmed;
}

function buildSheetRowsFromPage(page: ExtractedPage, bodySize: number): (string | number)[][] {
  const rowSpans = page.lines
    .map((line) => splitLineIntoCellSpans(line))
    .filter((spans) => spans.length > 0);

  if (!rowSpans.length) return [];

  const tolerance = Math.max(14, bodySize * 1.25);
  const columns: ColumnBucket[] = [];

  // Cluster multi-cell rows first so wide single-cell titles don't collapse distinct columns.
  const entries = rowSpans
    .flatMap((spans, rowIndex) =>
      spans.map((span) => ({ rowIndex, span, isMultiCell: spans.length > 1 })),
    )
    .sort((a, b) => Number(b.isMultiCell) - Number(a.isMultiCell) || a.span.x - b.span.x);

  for (const entry of entries) {
    if (!entry.isMultiCell && columns.length > 0) continue;

    let bestCol: ColumnBucket | undefined;
    let bestDistance = Infinity;

    for (const col of columns) {
      if (col.rowSet.has(entry.rowIndex)) continue;
      const dist = Math.abs(entry.span.x - col.anchorX);
      const overlaps =
        Math.min(entry.span.endX, col.maxEndX) > Math.max(entry.span.x, col.minX) &&
        entry.span.endX - entry.span.x <= (col.maxEndX - col.minX) * 2.2;

      if ((dist <= tolerance || overlaps) && dist < bestDistance) {
        bestDistance = dist;
        bestCol = col;
      }
    }

    if (bestCol) {
      bestCol.rowSet.add(entry.rowIndex);
      bestCol.minX = Math.min(bestCol.minX, entry.span.x);
      bestCol.maxEndX = Math.max(bestCol.maxEndX, entry.span.endX);
      bestCol.anchorX = Math.min(bestCol.anchorX, entry.span.x);
      continue;
    }

    columns.push({
      anchorX: entry.span.x,
      minX: entry.span.x,
      maxEndX: entry.span.endX,
      rowSet: new Set([entry.rowIndex]),
    });
  }

  columns.sort((a, b) => a.anchorX - b.anchorX);
  const colCount = Math.max(1, columns.length);

  return rowSpans.map((spans) => {
    const row: (string | number)[] = Array.from({ length: colCount }, () => '');
    let minColIndex = 0;

    for (const span of spans) {
      let chosen = minColIndex;
      let bestDist = Infinity;

      for (let c = minColIndex; c < colCount; c++) {
        const dist = Math.abs(span.x - columns[c].anchorX);
        if (dist < bestDist) {
          bestDist = dist;
          chosen = c;
        }
      }

      row[chosen] = row[chosen]
        ? `${row[chosen]} ${span.text}`
        : parseExcelCellValue(span.text);
      minColIndex = Math.min(colCount - 1, chosen + 1);
    }

    return row;
  });
}

function sanitizeSheetName(name: string): string {
  return name.replace(/[:\\/?*[\]]/g, '_').slice(0, 31) || 'Sheet';
}

function appendWorksheet(
  wb: XLSX.WorkBook,
  rows: (string | number)[][],
  name: string,
): void {
  const safeRows = rows.length ? rows : [['']];
  const ws = XLSX.utils.aoa_to_sheet(safeRows);
  const colCount = Math.max(...safeRows.map((r) => r.length), 1);

  ws['!cols'] = Array.from({ length: colCount }, (_, colIndex) => {
    const maxLen = Math.max(
      8,
      ...safeRows.map((r) => String(r[colIndex] ?? '').length),
    );
    return { wch: Math.min(48, maxLen + 2) };
  });

  XLSX.utils.book_append_sheet(wb, ws, sanitizeSheetName(name));
}

/** Cluster positioned PDF text items into rows/columns by Y/X coordinates and export .xlsx. */
export async function pdfToExcel(
  bytes: Uint8Array,
  options: PdfToExcelOptions = {},
): Promise<Uint8Array> {
  const pages = await extractPages(bytes);
  const bodySize = estimateBodyFontSize(pages);
  const wb = XLSX.utils.book_new();

  if (options.singleSheet) {
    const combined: (string | number)[][] = [];
    for (const page of pages) {
      const rows = buildSheetRowsFromPage(page, bodySize);
      if (rows.length) combined.push(...rows);
    }
    appendWorksheet(wb, combined, 'PDF Data');
  } else {
    let added = 0;
    for (const page of pages) {
      const rows = buildSheetRowsFromPage(page, bodySize);
      if (!rows.length && pages.length > 1) continue;
      appendWorksheet(wb, rows, `Page ${page.pageNumber}`);
      added++;
    }
    if (!added) appendWorksheet(wb, [['']], 'Page 1');
  }

  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  return new Uint8Array(out);
}
