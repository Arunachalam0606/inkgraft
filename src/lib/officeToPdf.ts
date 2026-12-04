// Client-side Office -> PDF conversions (mammoth + xlsx + jszip + compose.ts + @cantoo/pdf-lib). Pure: works in browser and Node.
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from '@cantoo/pdf-lib';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';

import { render, type Block, type Run, type Style } from './compose.ts';
import { unsupportedChars } from './ops.ts';

export interface WordToPdfOptions {
  title?: string;
  landscape?: boolean;
}

export interface ExcelToPdfOptions {
  title?: string;
  orientation?: 'auto' | 'portrait' | 'landscape';
}

export interface PptxToPdfOptions {
  title?: string;
  showSlideNumbers?: boolean;
}

const safeText = (text: string) =>
  [...text.replace(/\r?\n/g, ' ').replace(/\t/g, '  ')]
    .map((ch) => (unsupportedChars(ch).length ? '?' : ch))
    .join('');

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec: string) =>
      String.fromCodePoint(parseInt(dec, 10)),
    );
}

function mammothInput(bytes: Uint8Array): { buffer: Buffer } | { arrayBuffer: ArrayBuffer } {
  const copy = bytes.slice();
  if (typeof window === 'undefined' && typeof Buffer !== 'undefined') {
    return { buffer: Buffer.from(copy) };
  }
  return { arrayBuffer: copy.buffer };
}

function stripTags(html: string): string {
  return decodeXmlEntities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

function parseInlineHtml(fragment: string): Run[] {
  const runs: Run[] = [];
  const stack: Style[] = [];
  const tokenRe = /<(\/?)([a-zA-Z0-9]+)(?:\s+[^>]*)?\s*(\/?)>|([^<]+)/g;

  const currentStyle = (): Style => {
    if (stack.includes('mono')) return 'mono';
    if (stack.includes('bold')) return 'bold';
    if (stack.includes('italic')) return 'italic';
    return 'reg';
  };

  for (const match of fragment.matchAll(tokenRe)) {
    const [, closing, rawTag, selfClosing, text] = match;
    if (text !== undefined) {
      const decoded = decodeXmlEntities(text).replace(/\s+/g, ' ');
      if (decoded) runs.push({ text: decoded, style: currentStyle() });
      continue;
    }

    const tag = rawTag.toLowerCase();
    if (tag === 'br' || selfClosing === '/') {
      if (tag === 'br') runs.push({ text: ' ', style: 'reg' });
      continue;
    }

    const mapped: Style | undefined =
      tag === 'strong' || tag === 'b'
        ? 'bold'
        : tag === 'em' || tag === 'i'
          ? 'italic'
          : tag === 'code' || tag === 'kbd'
            ? 'mono'
            : undefined;

    if (!mapped) continue;

    if (closing === '/') {
      const idx = stack.lastIndexOf(mapped);
      if (idx >= 0) stack.splice(idx, 1);
    } else {
      stack.push(mapped);
    }
  }

  return runs;
}

function extractTagContent(html: string, startAfterOpen: number, tag: string): { inner: string; endIndex: number } {
  const openRe = new RegExp(`<${tag}(?:\\s[^>]*)?>`, 'gi');
  const closeRe = new RegExp(`</${tag}\\s*>`, 'gi');
  let depth = 1;
  let cursor = startAfterOpen;

  while (depth > 0 && cursor < html.length) {
    openRe.lastIndex = cursor;
    closeRe.lastIndex = cursor;
    const nextOpen = openRe.exec(html);
    const nextClose = closeRe.exec(html);

    if (!nextClose) {
      return { inner: html.slice(startAfterOpen), endIndex: html.length };
    }

    if (nextOpen && nextOpen.index < nextClose.index) {
      depth++;
      cursor = nextOpen.index + nextOpen[0].length;
    } else {
      depth--;
      if (depth === 0) {
        return {
          inner: html.slice(startAfterOpen, nextClose.index),
          endIndex: nextClose.index + nextClose[0].length,
        };
      }
      cursor = nextClose.index + nextClose[0].length;
    }
  }

  return { inner: html.slice(startAfterOpen), endIndex: html.length };
}

function parseTableHtml(tableHtml: string): Block | undefined {
  const rows: string[][] = [];
  let hasHeader = false;
  const trRe = /<tr(?:\s[^>]*)?>([\s\S]*?)<\/tr>/gi;
  const cellRe = /<(th|td)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;

  for (const trMatch of tableHtml.matchAll(trRe)) {
    const row: string[] = [];
    for (const cellMatch of trMatch[1].matchAll(cellRe)) {
      if (cellMatch[1].toLowerCase() === 'th') hasHeader = true;
      row.push(stripTags(cellMatch[2]));
    }
    if (row.some((c) => c.length > 0)) rows.push(row);
  }

  if (!rows.length) return undefined;
  const maxCols = Math.max(...rows.map((r) => r.length), 0);
  if (maxCols === 0) return undefined;

  return {
    kind: 'table',
    rows: rows.map((r) => Array.from({ length: maxCols }, (_, i) => r[i] ?? '')),
    header: hasHeader,
  };
}

function parseListHtml(listHtml: string, ordered: boolean, depth: number, out: Block[]): void {
  let cursor = 0;
  let counter = 1;
  const liOpenRe = /<li(?:\s[^>]*)?>/gi;

  while (cursor < listHtml.length) {
    liOpenRe.lastIndex = cursor;
    const match = liOpenRe.exec(listHtml);
    if (!match) break;

    const { inner, endIndex } = extractTagContent(listHtml, match.index + match[0].length, 'li');
    cursor = endIndex;

    const nestedMatch = inner.match(/<(ul|ol)(?:\s[^>]*)?>/i);
    const ownHtml = nestedMatch ? inner.slice(0, nestedMatch.index) : inner;
    const runs = parseInlineHtml(ownHtml);
    const marker = ordered ? `${counter++}.` : '•';

    if (runs.some((r) => r.text.trim())) {
      out.push({ kind: 'li', runs, marker, depth });
    }

    if (nestedMatch && nestedMatch.index !== undefined) {
      const subTag = nestedMatch[1].toLowerCase();
      const subStart = nestedMatch.index + nestedMatch[0].length;
      const sub = extractTagContent(inner, subStart, subTag);
      parseListHtml(sub.inner, subTag === 'ol', depth + 1, out);
    }
  }
}

function htmlToBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  let cursor = 0;
  const blockStartRe = /<(h[1-6]|p|blockquote|pre|ul|ol|table|hr)(?:\s[^>]*)?\s*\/?>/gi;

  while (cursor < html.length) {
    blockStartRe.lastIndex = cursor;
    const match = blockStartRe.exec(html);
    if (!match) break;

    const tag = match[1].toLowerCase();
    const afterOpen = match.index + match[0].length;

    if (tag === 'hr') {
      blocks.push({ kind: 'hr' });
      cursor = afterOpen;
      continue;
    }

    const { inner, endIndex } = extractTagContent(html, afterOpen, tag);
    cursor = endIndex;

    if (/^h[1-6]$/.test(tag)) {
      const runs = parseInlineHtml(inner);
      if (runs.some((r) => r.text.trim())) {
        const kind = tag === 'h1' ? 'h1' : tag === 'h2' ? 'h2' : 'h3';
        blocks.push({ kind, runs });
      }
      continue;
    }

    if (tag === 'p') {
      const runs = parseInlineHtml(inner);
      if (runs.some((r) => r.text.trim())) blocks.push({ kind: 'p', runs });
      continue;
    }

    if (tag === 'blockquote') {
      const runs = parseInlineHtml(inner);
      if (runs.some((r) => r.text.trim())) blocks.push({ kind: 'quote', runs });
      continue;
    }

    if (tag === 'pre') {
      const text = decodeXmlEntities(inner.replace(/<[^>]+>/g, '')).trim();
      if (text) blocks.push({ kind: 'code', text });
      continue;
    }

    if (tag === 'ul' || tag === 'ol') {
      parseListHtml(inner, tag === 'ol', 0, blocks);
      continue;
    }

    if (tag === 'table') {
      const table = parseTableHtml(inner);
      if (table) blocks.push(table);
    }
  }

  return blocks;
}

/** Parse a .docx file via mammoth and typeset it into a selectable PDF. */
export async function wordToPdf(
  bytes: Uint8Array,
  options: WordToPdfOptions = {},
): Promise<Uint8Array> {
  const input = mammothInput(bytes);
  const htmlResult = await mammoth.convertToHtml(input);
  let blocks = htmlToBlocks(htmlResult.value);

  if (!blocks.length) {
    const raw = await mammoth.extractRawText(input);
    const paragraphs = raw.value
      .split(/\r?\n\s*\r?\n/)
      .map((p) => p.trim())
      .filter(Boolean);

    blocks = paragraphs.length
      ? paragraphs.map((text) => ({ kind: 'p', runs: [{ text, style: 'reg' }] }))
      : [{ kind: 'p', runs: [{ text: ' ', style: 'reg' }] }];
  }

  return render(blocks, { title: options.title, landscape: options.landscape });
}

function wrapCellText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const cleaned = safeText(text).trim();
  if (!cleaned) return [];
  const limit = Math.max(12, maxWidth);
  const lines: string[] = [];
  let current = '';

  for (const word of cleaned.split(/\s+/)) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= limit) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = '';
    }

    if (font.widthOfTextAtSize(word, size) <= limit) {
      current = word;
      continue;
    }

    let chunk = '';
    for (const ch of word) {
      if (font.widthOfTextAtSize(chunk + ch, size) > limit && chunk) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk += ch;
      }
    }
    current = chunk;
  }

  if (current) lines.push(current);
  return lines;
}

function normalizeSheetRows(rawRows: unknown[][]): string[][] {
  const stringRows = rawRows.map((row) =>
    Array.isArray(row) ? row.map((cell) => (cell == null ? '' : String(cell).trim())) : [],
  );

  let lastNonEmptyRow = stringRows.length - 1;
  while (lastNonEmptyRow >= 0 && stringRows[lastNonEmptyRow].every((c) => !c)) {
    lastNonEmptyRow--;
  }
  if (lastNonEmptyRow < 0) return [];

  const sliced = stringRows.slice(0, lastNonEmptyRow + 1);
  let maxCol = 0;
  for (const row of sliced) {
    for (let c = row.length - 1; c >= 0; c--) {
      if (row[c]) {
        maxCol = Math.max(maxCol, c + 1);
        break;
      }
    }
  }

  if (maxCol === 0) return [];
  return sliced.map((row) => Array.from({ length: maxCol }, (_, i) => row[i] ?? ''));
}

/** Parse .xlsx / .xls workbooks via xlsx and render formatted tables per sheet into PDF. */
export async function excelToPdf(
  bytes: Uint8Array,
  options: ExcelToPdfOptions = {},
): Promise<Uint8Array> {
  const wb = XLSX.read(bytes.slice(), { type: 'array' });
  if (!wb.SheetNames.length) {
    throw new Error('No worksheets found in this spreadsheet.');
  }

  const doc = await PDFDocument.create();
  if (options.title) doc.setTitle(safeText(options.title));
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const ink = rgb(0.11, 0.13, 0.16);
  const muted = rgb(0.45, 0.48, 0.54);
  const headerFill = rgb(0.9, 0.92, 0.97);
  const zebraFill = rgb(0.975, 0.978, 0.985);
  const borderCol = rgb(0.84, 0.86, 0.91);

  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
    });
    const rows = normalizeSheetRows(rawRows);
    const colCount = rows.length ? rows[0].length : 1;

    const landscape =
      options.orientation === 'landscape'
        ? true
        : options.orientation === 'portrait'
          ? false
          : colCount > 5;
    const [W, H] = landscape ? [841.89, 595.28] : [595.28, 841.89];
    const margin = 40;
    const usableW = W - margin * 2;

    let page: PDFPage = doc.addPage([W, H]);
    let y = H - margin;

    const drawSheetHeader = (continued: boolean) => {
      const label = safeText(sheetName) + (continued ? ' (cont.)' : '');
      page.drawText(label, { x: margin, y: y - 14, size: 13, font: bold, color: ink });
      page.drawLine({
        start: { x: margin, y: y - 20 },
        end: { x: W - margin, y: y - 20 },
        thickness: 0.75,
        color: borderCol,
      });
      y -= 30;
    };

    drawSheetHeader(false);

    if (!rows.length) {
      page.drawText('(Empty sheet)', { x: margin, y: y - 12, size: 10, font: reg, color: muted });
      continue;
    }

    const fontSize = colCount > 10 ? 7.5 : colCount > 7 ? 8.5 : 9;
    const lead = fontSize * 1.45;

    const natural = Array.from({ length: colCount }, (_, colIndex) => {
      const maxTextWidth = Math.max(
        28,
        ...rows.slice(0, 200).map((row, rIdx) => {
          const f = rIdx === 0 ? bold : reg;
          return Math.min(180, f.widthOfTextAtSize(safeText(row[colIndex] ?? ''), fontSize));
        }),
      );
      return maxTextWidth + 12;
    });
    const totalNatural = natural.reduce((sum, w) => sum + w, 0) || usableW;
    const colWidths = natural.map((w) => (w / totalNatural) * usableW);

    const drawRow = (row: string[], isHeader: boolean, isZebra: boolean): void => {
      const font = isHeader ? bold : reg;
      const cellLines = row.map((cell, cIdx) =>
        wrapCellText(cell, font, fontSize, colWidths[cIdx] - 8),
      );
      const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
      const rowHeight = maxLines * lead + 6;

      if (y - rowHeight < margin) {
        page = doc.addPage([W, H]);
        y = H - margin;
        drawSheetHeader(true);
        if (!isHeader) drawRow(rows[0], true, false);
      }

      if (isHeader || isZebra) {
        page.drawRectangle({
          x: margin,
          y: y - rowHeight,
          width: usableW,
          height: rowHeight,
          color: isHeader ? headerFill : zebraFill,
        });
      }

      page.drawRectangle({
        x: margin,
        y: y - rowHeight,
        width: usableW,
        height: rowHeight,
        borderColor: borderCol,
        borderWidth: 0.4,
      });

      let x = margin;
      for (let cIdx = 0; cIdx < colCount; cIdx++) {
        if (cIdx > 0) {
          page.drawLine({
            start: { x, y },
            end: { x, y: y - rowHeight },
            thickness: 0.4,
            color: borderCol,
          });
        }

        const lines = cellLines[cIdx];
        lines.forEach((line, lIdx) => {
          page.drawText(line, {
            x: x + 4,
            y: y - 4 - lead * (lIdx + 0.8),
            size: fontSize,
            font,
            color: ink,
          });
        });

        x += colWidths[cIdx];
      }

      y -= rowHeight;
    };

    rows.forEach((row, rIdx) => {
      drawRow(row, rIdx === 0, rIdx > 0 && rIdx % 2 === 0);
    });
  }

  return doc.save();
}

interface SlideParagraph {
  text: string;
  bold: boolean;
  fontSize: number;
  bullet: boolean;
  level: number;
}

interface ParsedSlide {
  title: string;
  paragraphs: SlideParagraph[];
}

function parseAttr(attrs: string, name: string): string | undefined {
  const match = attrs.match(new RegExp(`\\b${name}=["']([^"']*)["']`));
  return match ? decodeXmlEntities(match[1]) : undefined;
}

function parseSlideParagraphs(txBodyXml: string): SlideParagraph[] {
  const paragraphs: SlideParagraph[] = [];
  const pRe = /<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g;

  for (const pMatch of txBodyXml.matchAll(pRe)) {
    const inner = pMatch[1];
    const pPrMatch = inner.match(/<a:pPr\b([^>]*)>([\s\S]*?)<\/a:pPr>|<a:pPr\b([^>]*)\/>/);
    const pPrAttrs = pPrMatch ? (pPrMatch[1] ?? pPrMatch[3] ?? '') : '';
    const pPrBody = pPrMatch?.[2] ?? '';

    const level = Number(parseAttr(pPrAttrs, 'lvl') ?? '0') || 0;
    const hasBullet =
      !/<a:buNone\s*\/>/.test(pPrBody) &&
      (/<a:buChar\b/.test(pPrBody) || /<a:buAutoNum\b/.test(pPrBody));

    let maxFontSize = 14;
    let hasBold = false;
    let text = '';

    const runRe = /<a:r(?:\s[^>]*)?>([\s\S]*?)<\/a:r>|<a:br\s*\/>|<a:fld\b[^>]*>([\s\S]*?)<\/a:fld>/g;
    for (const rMatch of inner.matchAll(runRe)) {
      if (rMatch[0].startsWith('<a:br')) {
        text += ' ';
        continue;
      }

      const runXml = rMatch[1] ?? rMatch[2] ?? '';
      const rPrAttrs = runXml.match(/<a:rPr\b([^>]*)/)?.[1] ?? '';
      const szRaw = parseAttr(rPrAttrs, 'sz');
      if (szRaw) {
        const pt = Number(szRaw) / 100;
        if (pt > 0) maxFontSize = Math.max(maxFontSize, pt);
      }
      if (parseAttr(rPrAttrs, 'b') === '1') hasBold = true;

      for (const tMatch of runXml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)) {
        text += decodeXmlEntities(tMatch[1]);
      }
    }

    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) continue;

    paragraphs.push({
      text: clean,
      bold: hasBold,
      fontSize: maxFontSize,
      bullet: hasBullet,
      level,
    });
  }

  return paragraphs;
}

function parseSlideXml(slideXml: string, slideIndex: number): ParsedSlide {
  const shapes: {
    y: number;
    x: number;
    isTitle: boolean;
    paragraphs: SlideParagraph[];
  }[] = [];

  for (const spMatch of slideXml.matchAll(/<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g)) {
    const spXml = spMatch[1];
    const phType = spXml.match(/<p:ph\b[^>]*\btype=["']([^"']+)["']/)?.[1];
    const offAttrs = spXml.match(/<a:off\b([^>]*)\/?>/)?.[1] ?? '';
    const x = Number(parseAttr(offAttrs, 'x') ?? '0') || 0;
    const y = Number(parseAttr(offAttrs, 'y') ?? '0') || 0;

    const txBody = spXml.match(/<p:txBody>([\s\S]*?)<\/p:txBody>/)?.[1];
    if (!txBody) continue;

    const paragraphs = parseSlideParagraphs(txBody);
    if (!paragraphs.length) continue;

    shapes.push({
      x,
      y,
      isTitle: phType === 'title' || phType === 'ctrTitle',
      paragraphs,
    });
  }

  for (const tblMatch of slideXml.matchAll(/<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/g)) {
    const rowParagraphs: SlideParagraph[] = [];
    for (const trMatch of tblMatch[1].matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g)) {
      const cells: string[] = [];
      for (const tcMatch of trMatch[1].matchAll(/<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g)) {
        const cellText = parseSlideParagraphs(tcMatch[1])
          .map((p) => p.text)
          .join(' ');
        if (cellText) cells.push(cellText);
      }
      if (cells.length) {
        rowParagraphs.push({
          text: cells.join('  |  '),
          bold: rowParagraphs.length === 0,
          fontSize: 12,
          bullet: false,
          level: 0,
        });
      }
    }
    if (rowParagraphs.length) {
      shapes.push({ x: 0, y: Number.MAX_SAFE_INTEGER, isTitle: false, paragraphs: rowParagraphs });
    }
  }

  shapes.sort((a, b) => a.y - b.y || a.x - b.x);

  const explicitTitleIdx = shapes.findIndex((s) => s.isTitle);
  const inferredTitleIdx =
    explicitTitleIdx >= 0
      ? explicitTitleIdx
      : shapes.findIndex(
          (s, idx) =>
            idx === 0 &&
            s.paragraphs.length === 1 &&
            (s.paragraphs[0].fontSize >= 20 || s.paragraphs[0].bold),
        );

  const titleShape = inferredTitleIdx >= 0 ? shapes[inferredTitleIdx] : undefined;
  const title = titleShape
    ? titleShape.paragraphs.map((p) => p.text).join(' ')
    : `Slide ${slideIndex + 1}`;
  const bodyParagraphs = shapes
    .filter((_, idx) => idx !== inferredTitleIdx)
    .flatMap((s) => s.paragraphs);

  return { title, paragraphs: bodyParagraphs };
}

async function resolveOrderedSlidePaths(zip: JSZip): Promise<string[]> {
  const presXml = await zip.file('ppt/presentation.xml')?.async('string');
  const relsXml = await zip.file('ppt/_rels/presentation.xml.rels')?.async('string');

  if (presXml && relsXml) {
    const relTargets = new Map<string, string>();
    for (const rel of relsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
      const attrs = rel[1];
      const id = parseAttr(attrs, 'Id');
      const target = parseAttr(attrs, 'Target');
      if (id && target) {
        const normalized = target.startsWith('/') ? target.slice(1) : `ppt/${target.replace(/^\.\//, '')}`;
        relTargets.set(id, normalized);
      }
    }

    const ordered: string[] = [];
    for (const sld of presXml.matchAll(/<p:sldId\b([^>]*)\/?>/g)) {
      const rId = parseAttr(sld[1], 'r:id');
      const path = rId ? relTargets.get(rId) : undefined;
      if (path && zip.file(path)) ordered.push(path);
    }

    if (ordered.length) return ordered;
  }

  return Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => {
      const na = Number(a.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
      const nb = Number(b.match(/slide(\d+)\.xml$/)?.[1] ?? 0);
      return na - nb;
    });
}

/** Parse a .pptx archive via JSZip and render landscape slides into PDF via @cantoo/pdf-lib. */
export async function pptxToPdf(
  bytes: Uint8Array,
  options: PptxToPdfOptions = {},
): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes.slice());
  const slidePaths = await resolveOrderedSlidePaths(zip);
  if (!slidePaths.length) {
    throw new Error('No slides found in this PowerPoint file.');
  }

  const presXml = await zip.file('ppt/presentation.xml')?.async('string');
  const szAttrs = presXml?.match(/<p:sldSz\b([^>]*)\/?>/)?.[1] ?? '';
  const cx = Number(parseAttr(szAttrs, 'cx') ?? '0');
  const cy = Number(parseAttr(szAttrs, 'cy') ?? '0');

  const W = 841.89;
  const H = cx > 0 && cy > 0 ? Math.max(400, Math.min(650, (cy / cx) * W)) : 473.56;
  const margin = 48;
  const usableW = W - margin * 2;

  const doc = await PDFDocument.create();
  if (options.title) doc.setTitle(safeText(options.title));
  const reg = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const ink = rgb(0.09, 0.11, 0.15);
  const muted = rgb(0.42, 0.46, 0.54);
  const accent = rgb(0.24, 0.36, 0.72);
  const divider = rgb(0.86, 0.88, 0.93);
  const showNumbers = options.showSlideNumbers ?? true;

  for (let i = 0; i < slidePaths.length; i++) {
    const slideXml = await zip.file(slidePaths[i])?.async('string');
    if (!slideXml) continue;

    const parsed = parseSlideXml(slideXml, i);
    let page = doc.addPage([W, H]);
    let y = H - margin;

    const decoratePage = () => {
      page.drawRectangle({ x: 0, y: H - 5, width: W, height: 5, color: accent });
      if (showNumbers) {
        const badge = `Slide ${i + 1} / ${slidePaths.length}`;
        const bw = reg.widthOfTextAtSize(badge, 9.5);
        page.drawText(badge, {
          x: W - margin - bw,
          y: 20,
          size: 9.5,
          font: reg,
          color: muted,
        });
      }
    };

    decoratePage();

    const titleLines = wrapCellText(parsed.title, bold, 24, usableW);
    for (const line of titleLines) {
      page.drawText(line, { x: margin, y: y - 22, size: 24, font: bold, color: ink });
      y -= 30;
    }

    page.drawLine({
      start: { x: margin, y: y - 4 },
      end: { x: W - margin, y: y - 4 },
      thickness: 0.75,
      color: divider,
    });
    y -= 24;

    for (const para of parsed.paragraphs) {
      const font = para.bold ? bold : reg;
      const size = Math.max(11, Math.min(18, para.fontSize));
      const lead = size * 1.48;
      const indent = para.bullet ? 18 + para.level * 16 : para.level * 16;
      const lines = wrapCellText(para.text, font, size, usableW - indent);

      if (!lines.length) continue;

      if (y - lead < margin + 16) {
        page = doc.addPage([W, H]);
        y = H - margin;
        decoratePage();
      }

      if (para.bullet) {
        page.drawText('•', {
          x: margin + indent - 12,
          y: y - lead,
          size,
          font: reg,
          color: accent,
        });
      }

      for (const line of lines) {
        if (y - lead < margin + 16) {
          page = doc.addPage([W, H]);
          y = H - margin;
          decoratePage();
        }
        y -= lead;
        page.drawText(line, {
          x: margin + indent,
          y,
          size,
          font,
          color: ink,
        });
      }

      y -= 6;
    }
  }

  return doc.save();
}
