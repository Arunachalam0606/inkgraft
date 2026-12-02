import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont } from '@cantoo/pdf-lib';
import { OPS, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist';
import type { TextItem, TextMarkedContent, TextStyle } from 'pdfjs-dist/types/src/display/api';

import { inline, type Style } from './compose.ts';
import { load, unsupportedChars } from './ops.ts';

export type FontFamilyKind = 'sans-serif' | 'serif' | 'monospace';

export interface NormalizedBox {
  fx: number;
  fy: number;
  fw: number;
  fh: number;
}

export interface ExtractedTextItem extends NormalizedBox {
  id: string;
  page: number;
  originalText: string;
  text: string;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  fontFamily: FontFamilyKind;
  color: string;
  baselineRatio: number;
  origFx: number;
  origFy: number;
  origFw: number;
  origFh: number;
  deleted: boolean;
}

export interface InPlaceTextChange {
  page: number;
  originalText: string;
  text: string;
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  origFx: number;
  origFy: number;
  origFw: number;
  origFh: number;
  baselineRatio: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  fontFamily: FontFamilyKind;
  color: string;
  origFontSize: number;
  origBold: boolean;
  origItalic: boolean;
  origFontFamily: FontFamilyKind;
  coverColor?: [number, number, number];
  deleted: boolean;
}

export interface InPlaceOverlay {
  page: number;
  kind: 'text' | 'rect' | 'image';
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  text?: string;
  size?: number;
  color?: [number, number, number];
  opacity?: number;
  bold?: boolean;
  italic?: boolean;
  fontFamily?: FontFamilyKind;
  png?: Uint8Array;
}

export interface DocTextBlock {
  id: string;
  kind: 'heading' | 'paragraph' | 'list';
  level: 1 | 2 | 3;
  text: string;
  bold: boolean;
  italic: boolean;
  fontSize: number;
}

export interface DocImageBlock {
  id: string;
  kind: 'image';
  png: Uint8Array;
  url?: string;
  width: number;
  height: number;
  caption?: string;
}

export type DocBlock = DocTextBlock | DocImageBlock;

export interface DocPage {
  pageNumber: number;
  blocks: DocBlock[];
}

export interface DocumentExportOptions {
  title?: string;
  keepPageBreaks?: boolean;
  pageSize?: 'a4' | 'letter';
}

interface RawSpan {
  str: string;
  vx: number;
  vyBase: number;
  vyTop: number;
  vyBottom: number;
  width: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  fontFamily: FontFamilyKind;
  ascent: number;
  descent: number;
}

interface PdfFontMetadata {
  label: string;
  bold: boolean;
  italic: boolean;
}

interface LineBucket {
  baselineY: number;
  fontSize: number;
  spans: RawSpan[];
}

const DEFAULT_TEXT_COLOR = '#15171c';
const BOX_PAD_RATIO = 0.08;

const isTextItem = (item: TextItem | TextMarkedContent): item is TextItem =>
  'str' in item && 'transform' in item;

/** Replace characters outside WinAnsi so pdf-lib standard fonts never throw during save. */
export const sanitizeWinAnsi = (value: string): string =>
  [...value].map((char) => (unsupportedChars(char).length ? '?' : char)).join('');

export const hexToRgbTuple = (hex: string): [number, number, number] => {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return [0.08, 0.09, 0.11];
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return [0.08, 0.09, 0.11];
  return [r, g, b];
};

const readCommonFontMeta = (page: PDFPageProxy, fontName: string): PdfFontMetadata => {
  if (!page.commonObjs.has(fontName)) return { label: fontName, bold: false, italic: false };
  try {
    const raw: unknown = page.commonObjs.get(fontName);
    if (!raw || typeof raw !== 'object') return { label: fontName, bold: false, italic: false };
    const nameProp = 'name' in raw && typeof raw.name === 'string' ? raw.name : '';
    const loadedProp = 'loadedName' in raw && typeof raw.loadedName === 'string' ? raw.loadedName : '';
    const label = `${nameProp} ${loadedProp} ${fontName}`.trim();
    const flagBold = ('bold' in raw && Boolean(raw.bold)) || ('black' in raw && Boolean(raw.black));
    const flagItalic = 'italic' in raw && Boolean(raw.italic);
    const nameBold = /bold|black|heavy|semibold|demi|medi/i.test(label);
    const nameItalic = /italic|oblique|slant/i.test(label);
    return {
      label,
      bold: flagBold || nameBold,
      italic: flagItalic || nameItalic,
    };
  } catch {
    return { label: fontName, bold: false, italic: false };
  }
};

const inferFontFamily = (style: TextStyle | undefined, fontLabel: string): FontFamilyKind => {
  const family = style?.fontFamily?.toLowerCase() ?? '';
  if (family.includes('mono') || /courier|consolas|menlo|monaco|mono|code/i.test(fontLabel)) {
    return 'monospace';
  }

  if (family === 'serif' || /times|georgia|garamond|palatino|cambria|serif/i.test(fontLabel)) {
    return 'serif';
  }

  return 'sans-serif';
};

const normalizeSpan = (
  item: TextItem,
  page: PDFPageProxy,
  vp: ReturnType<PDFPageProxy['getViewport']>,
  styles: Record<string, TextStyle>,
): RawSpan | null => {
  if (!item.str.trim()) return null;

  const matrix = item.transform.map(Number);
  const scaleX = Math.hypot(matrix[0] ?? 0, matrix[1] ?? 0);
  const scaleY = Math.hypot(matrix[2] ?? 0, matrix[3] ?? 0);
  const fontSize = Math.max(4, item.height > 0 ? item.height : scaleY || scaleX || 12);
  const [vx, vyBase] = vp.convertToViewportPoint(matrix[4] ?? 0, matrix[5] ?? 0);
  const style = styles[item.fontName];
  const ascent = style?.ascent && style.ascent > 0 ? style.ascent : 0.78;
  const descent = style?.descent && style.descent < 0 ? style.descent : -0.22;
  const meta = readCommonFontMeta(page, item.fontName);
  const fontFamily = inferFontFamily(style, meta.label);
  const vyTop = vyBase - fontSize * (ascent + BOX_PAD_RATIO);
  const vyBottom = vyBase - fontSize * (descent - BOX_PAD_RATIO);

  return {
    str: item.str,
    vx,
    vyBase,
    vyTop,
    vyBottom,
    width: Math.max(item.width, fontSize * 0.35),
    fontSize,
    bold: meta.bold,
    italic: meta.italic,
    fontFamily,
    ascent,
    descent,
  };
};

const canMergeSpans = (prev: RawSpan, next: RawSpan): boolean => {
  if (prev.bold !== next.bold || prev.italic !== next.italic || prev.fontFamily !== next.fontFamily) {
    return false;
  }

  const sizeDiff = Math.abs(prev.fontSize - next.fontSize) / Math.max(prev.fontSize, next.fontSize, 1);
  if (sizeDiff > 0.16) return false;

  const baselineDiff = Math.abs(prev.vyBase - next.vyBase);
  if (baselineDiff > Math.max(prev.fontSize, next.fontSize) * 0.35) return false;

  const gap = next.vx - (prev.vx + prev.width);
  const maxWordGap = Math.max(prev.fontSize, next.fontSize) * 1.15;
  const minKerningOverlap = -Math.max(prev.fontSize, next.fontSize) * 0.45;
  return gap >= minKerningOverlap && gap <= maxWordGap;
};

const mergeSpanPair = (prev: RawSpan, next: RawSpan): RawSpan => {
  const gap = next.vx - (prev.vx + prev.width);
  const needsSpace =
    gap > prev.fontSize * 0.16 &&
    !prev.str.endsWith(' ') &&
    !next.str.startsWith(' ');
  const combinedText = needsSpace ? `${prev.str} ${next.str}` : `${prev.str}${next.str}`;
  const rightEdge = Math.max(prev.vx + prev.width, next.vx + next.width);

  return {
    ...prev,
    str: combinedText,
    vx: Math.min(prev.vx, next.vx),
    vyTop: Math.min(prev.vyTop, next.vyTop),
    vyBottom: Math.max(prev.vyBottom, next.vyBottom),
    width: rightEdge - Math.min(prev.vx, next.vx),
  };
};

/** Extract clickable, style-grouped text items on a page (1-based `pageNumber`) in viewport fractions. */
export async function extractPageTextItems(
  page: PDFPageProxy,
  pageNumber: number,
): Promise<ExtractedTextItem[]> {
  try {
    await page.getOperatorList();
  } catch {
    // Font styles still resolve from TextContent styles if operator list fails.
  }

  const vp = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const spans = content.items
    .filter(isTextItem)
    .map((item) => normalizeSpan(item, page, vp, content.styles))
    .filter((span): span is RawSpan => span !== null);

  if (!spans.length) return [];

  const buckets = spans.reduce<LineBucket[]>((acc, span) => {
    const existing = acc.find(
      (bucket) => Math.abs(bucket.baselineY - span.vyBase) <= Math.max(bucket.fontSize, span.fontSize) * 0.35,
    );
    if (existing) {
      existing.spans.push(span);
      return acc;
    }

    return [...acc, { baselineY: span.vyBase, fontSize: span.fontSize, spans: [span] }];
  }, []);

  const orderedLines = [...buckets]
    .sort((a, b) => a.baselineY - b.baselineY)
    .map((bucket) => [...bucket.spans].sort((a, b) => a.vx - b.vx));

  const mergedGroups = orderedLines.flatMap((lineSpans) =>
    lineSpans.reduce<RawSpan[]>((acc, current) => {
      const previous = acc[acc.length - 1];
      if (!previous || !canMergeSpans(previous, current)) return [...acc, current];
      return [...acc.slice(0, -1), mergeSpanPair(previous, current)];
    }, []),
  );

  return mergedGroups.map((group, index) => {
    const boxWidth = group.width + 2;
    const boxHeight = Math.max(group.vyBottom - group.vyTop, group.fontSize * 1.1);
    const fx = Math.max(0, Math.min(1, group.vx / vp.width));
    const fy = Math.max(0, Math.min(1, group.vyTop / vp.height));
    const fw = Math.max(0.01, Math.min(1 - fx, boxWidth / vp.width));
    const fh = Math.max(0.01, Math.min(1 - fy, boxHeight / vp.height));
    const baselineRatio = (group.vyBase - group.vyTop) / boxHeight;

    return {
      id: `p${pageNumber}-t${index}`,
      page: pageNumber,
      originalText: group.str,
      text: group.str,
      fontSize: Number(group.fontSize.toFixed(1)),
      bold: group.bold,
      italic: group.italic,
      fontFamily: group.fontFamily,
      color: DEFAULT_TEXT_COLOR,
      baselineRatio: Math.max(0.5, Math.min(0.95, baselineRatio)),
      fx,
      fy,
      fw,
      fh,
      origFx: fx,
      origFy: fy,
      origFw: fw,
      origFh: fh,
      deleted: false,
    };
  });
}

export const hasTextItemChanged = (change: InPlaceTextChange): boolean =>
  change.deleted ||
  change.text !== change.originalText ||
  Math.abs(change.fx - change.origFx) > 0.0015 ||
  Math.abs(change.fy - change.origFy) > 0.0015 ||
  Math.abs(change.fontSize - change.origFontSize) > 0.25 ||
  change.bold !== change.origBold ||
  change.italic !== change.origItalic ||
  change.fontFamily !== change.origFontFamily ||
  change.color.toLowerCase() !== DEFAULT_TEXT_COLOR;

const standardFontFor = (family: FontFamilyKind, bold: boolean, italic: boolean): StandardFonts => {
  if (family === 'monospace') {
    if (bold && italic) return StandardFonts.CourierBoldOblique;
    if (bold) return StandardFonts.CourierBold;
    if (italic) return StandardFonts.CourierOblique;
    return StandardFonts.Courier;
  }

  if (family === 'serif') {
    if (bold && italic) return StandardFonts.TimesRomanBoldItalic;
    if (bold) return StandardFonts.TimesRomanBold;
    if (italic) return StandardFonts.TimesRomanItalic;
    return StandardFonts.TimesRoman;
  }

  if (bold && italic) return StandardFonts.HelveticaBoldOblique;
  if (bold) return StandardFonts.HelveticaBold;
  if (italic) return StandardFonts.HelveticaOblique;
  return StandardFonts.Helvetica;
};

const createFontResolver = (doc: PDFDocument) => {
  const cache = new Map<StandardFonts, Promise<PDFFont>>();
  return (family: FontFamilyKind, bold: boolean, italic: boolean): Promise<PDFFont> => {
    const key = standardFontFor(family, bold, italic);
    const existing = cache.get(key);
    if (existing) return existing;
    const embedded = doc.embedFont(key);
    cache.set(key, embedded);
    return embedded;
  };
};

/**
 * Apply in-place extracted text replacements/deletions plus free-form overlays directly onto the PDF.
 * Modified or deleted original text items have their exact original bounding boxes covered before writing updated text.
 */
export async function applyInPlaceEdits(
  bytes: Uint8Array,
  pdfDoc: PDFDocumentProxy,
  textChanges: InPlaceTextChange[],
  overlays: InPlaceOverlay[],
): Promise<Uint8Array> {
  const doc = await load(bytes);
  const pages = doc.getPages();
  const resolveFont = createFontResolver(doc);

  const viewportCache = new Map<number, ReturnType<PDFPageProxy['getViewport']>>();
  const getViewport = async (pageNumber: number) => {
    const cached = viewportCache.get(pageNumber);
    if (cached) return cached;
    const page = await pdfDoc.getPage(pageNumber);
    const vp = page.getViewport({ scale: 1 });
    viewportCache.set(pageNumber, vp);
    return vp;
  };

  const activeChanges = textChanges.filter(hasTextItemChanged);

  await activeChanges.reduce<Promise<void>>(async (chain, change) => {
    await chain;
    const targetPage = pages[change.page - 1];
    if (!targetPage) return;

    const vp = await getViewport(change.page);
    const padX = 1.5;
    const padY = 1.5;
    const [ax, ay] = vp.convertToPdfPoint(
      Math.max(0, change.origFx * vp.width - padX),
      Math.max(0, change.origFy * vp.height - padY),
    );
    const [bx, by] = vp.convertToPdfPoint(
      Math.min(vp.width, (change.origFx + change.origFw) * vp.width + padX),
      Math.min(vp.height, (change.origFy + change.origFh) * vp.height + padY),
    );

    const coverTuple = change.coverColor ?? [1, 1, 1];
    targetPage.drawRectangle({
      x: Math.min(ax, bx),
      y: Math.min(ay, by),
      width: Math.abs(bx - ax),
      height: Math.abs(by - ay),
      color: rgb(coverTuple[0], coverTuple[1], coverTuple[2]),
    });

    if (change.deleted || !change.text.length) return;

    const font = await resolveFont(change.fontFamily, change.bold, change.italic);
    const colorTuple = hexToRgbTuple(change.color);
    const textColor = rgb(colorTuple[0], colorTuple[1], colorTuple[2]);
    const lineHeight = change.fontSize * 1.2;
    const startVx = change.fx * vp.width;
    const startVyBase = (change.fy + change.fh * change.baselineRatio) * vp.height;
    const safeLines = sanitizeWinAnsi(change.text).split('\n');
    const rotation = vp.rotation ? degrees(vp.rotation) : undefined;

    safeLines.forEach((line, lineIndex) => {
      if (!line) return;
      const [px, py] = vp.convertToPdfPoint(startVx, startVyBase + lineIndex * lineHeight);
      targetPage.drawText(line, {
        x: px,
        y: py,
        size: change.fontSize,
        font,
        color: textColor,
        rotate: rotation,
      });
    });
  }, Promise.resolve());

  await overlays.reduce<Promise<void>>(async (chain, overlay) => {
    await chain;
    const targetPage = pages[overlay.page - 1];
    if (!targetPage) return;

    const vp = await getViewport(overlay.page);
    const [ax, ay] = vp.convertToPdfPoint(overlay.fx * vp.width, overlay.fy * vp.height);
    const [bx, by] = vp.convertToPdfPoint((overlay.fx + overlay.fw) * vp.width, (overlay.fy + overlay.fh) * vp.height);
    const rectX = Math.min(ax, bx);
    const rectY = Math.min(ay, by);
    const rectW = Math.abs(bx - ax);
    const rectH = Math.abs(by - ay);
    const colorTuple = overlay.color ?? [0.08, 0.09, 0.11];
    const color = rgb(colorTuple[0], colorTuple[1], colorTuple[2]);

    if (overlay.kind === 'rect') {
      targetPage.drawRectangle({
        x: rectX,
        y: rectY,
        width: rectW,
        height: rectH,
        color,
        opacity: overlay.opacity ?? 1,
      });
      return;
    }

    if (overlay.kind === 'image' && overlay.png) {
      const embedded = await doc.embedPng(overlay.png);
      targetPage.drawImage(embedded, {
        x: rectX,
        y: rectY,
        width: rectW,
        height: rectH,
        opacity: overlay.opacity ?? 1,
      });
      return;
    }

    if (overlay.kind === 'text' && overlay.text) {
      const size = overlay.size ?? 14;
      const font = await resolveFont(overlay.fontFamily ?? 'sans-serif', Boolean(overlay.bold), Boolean(overlay.italic));
      const lineHeight = size * 1.2;
      const startVx = overlay.fx * vp.width;
      const startVyBase = overlay.fy * vp.height + size * 0.9;
      const rotation = vp.rotation ? degrees(vp.rotation) : undefined;

      sanitizeWinAnsi(overlay.text)
        .split('\n')
        .forEach((line, lineIndex) => {
          if (!line) return;
          const [px, py] = vp.convertToPdfPoint(startVx, startVyBase + lineIndex * lineHeight);
          targetPage.drawText(line, {
            x: px,
            y: py,
            size,
            font,
            color,
            rotate: rotation,
          });
        });
    }
  }, Promise.resolve());

  return doc.save();
}

// ---------- Document Mode Extraction ----------

interface PageLineSummary {
  text: string;
  vxLeft: number;
  vxRight: number;
  vyTop: number;
  vyBottom: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
}

const LIST_PREFIX_RE = /^(?:[•●◦▪▫–—-]|\d+[.)]|[a-zA-Z][.)])\s+/;

const computeMedianFontSize = (lines: PageLineSummary[]): number => {
  const weighted = lines.flatMap((line) => {
    const weight = Math.max(1, Math.min(8, Math.round(line.text.length / 12)));
    return Array.from({ length: weight }, () => line.fontSize);
  });

  if (!weighted.length) return 11;
  const sorted = [...weighted].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 11;
};

const groupItemsIntoVisualLines = (items: ExtractedTextItem[], vpWidth: number, vpHeight: number): PageLineSummary[] => {
  if (!items.length) return [];

  const rows = items.reduce<ExtractedTextItem[][]>((acc, item) => {
    const itemCenterY = (item.fy + item.fh * 0.5) * vpHeight;
    const match = acc.find((row) => {
      const ref = row[0];
      const refCenterY = (ref.fy + ref.fh * 0.5) * vpHeight;
      return Math.abs(itemCenterY - refCenterY) <= Math.max(ref.fontSize, item.fontSize) * 0.45;
    });
    if (match) {
      match.push(item);
      return acc;
    }

    return [...acc, [item]];
  }, []);

  return [...rows]
    .sort((a, b) => (a[0]?.fy ?? 0) - (b[0]?.fy ?? 0))
    .map((row) => {
      const sorted = [...row].sort((a, b) => a.fx - b.fx);
      const text = sorted
        .map((item) => item.text.trim())
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      const totalChars = sorted.reduce((sum, item) => sum + Math.max(1, item.text.trim().length), 0);
      const boldChars = sorted.reduce((sum, item) => sum + (item.bold ? item.text.trim().length : 0), 0);
      const italicChars = sorted.reduce((sum, item) => sum + (item.italic ? item.text.trim().length : 0), 0);
      const avgFontSize = sorted.reduce(
        (sum, item) => sum + item.fontSize * Math.max(1, item.text.trim().length),
        0,
      ) / Math.max(1, totalChars);

      const vxLeft = Math.min(...sorted.map((item) => item.fx * vpWidth));
      const vxRight = Math.max(...sorted.map((item) => (item.fx + item.fw) * vpWidth));
      const vyTop = Math.min(...sorted.map((item) => item.fy * vpHeight));
      const vyBottom = Math.max(...sorted.map((item) => (item.fy + item.fh) * vpHeight));

      return {
        text,
        vxLeft,
        vxRight,
        vyTop,
        vyBottom,
        fontSize: Number(avgFontSize.toFixed(1)),
        bold: boldChars / Math.max(1, totalChars) >= 0.55,
        italic: italicChars / Math.max(1, totalChars) >= 0.55,
      };
    })
    .filter((line) => line.text.length > 0);
};

interface PendingBlock {
  kind: 'heading' | 'paragraph' | 'list';
  level: 1 | 2 | 3;
  text: string;
  bold: boolean;
  italic: boolean;
  fontSize: number;
  lastBottom: number;
  lastRight: number;
  firstLeft: number;
}

const classifyLineKind = (line: PageLineSummary, bodySize: number): { kind: 'heading' | 'paragraph' | 'list'; level: 1 | 2 | 3 } => {
  if (LIST_PREFIX_RE.test(line.text)) return { kind: 'list', level: 3 };
  if (line.fontSize >= bodySize * 1.55 && line.text.length < 140) return { kind: 'heading', level: 1 };
  if (line.fontSize >= bodySize * 1.25 && line.text.length < 160) return { kind: 'heading', level: 2 };
  if (line.fontSize >= bodySize * 1.12 && line.bold && line.text.length < 120) return { kind: 'heading', level: 3 };
  return { kind: 'paragraph', level: 3 };
};

const shouldJoinParagraphLine = (
  prev: PendingBlock,
  nextLine: PageLineSummary,
  nextKind: 'heading' | 'paragraph' | 'list',
  maxRight: number,
): boolean => {
  if (prev.kind !== 'paragraph' || nextKind !== 'paragraph') return false;

  const sizeRatio = Math.abs(prev.fontSize - nextLine.fontSize) / Math.max(prev.fontSize, nextLine.fontSize, 1);
  if (sizeRatio > 0.18) return false;

  const verticalGap = nextLine.vyTop - prev.lastBottom;
  if (verticalGap > prev.fontSize * 1.25 || verticalGap < -prev.fontSize * 0.5) return false;

  const indentShift = Math.abs(nextLine.vxLeft - prev.firstLeft);
  if (indentShift > prev.fontSize * 1.8) return false;

  const prevLookedShort = prev.lastRight < maxRight * 0.72 && /[.!?:)"”]$/.test(prev.text);
  if (prevLookedShort) return false;

  return true;
};

interface EmbeddedImageData {
  width: number;
  height: number;
  bitmap?: ImageBitmap;
  data?: Uint8ClampedArray;
}

const readPageImageObject = (page: PDFPageProxy, name: string): Promise<EmbeddedImageData | null> =>
  new Promise((resolve) => {
    const store = name.startsWith('g_') ? page.commonObjs : page.objs;
    const timer = setTimeout(() => resolve(null), 500);
    try {
      store.get(name, (value: unknown) => {
        clearTimeout(timer);
        if (!value || typeof value !== 'object') {
          resolve(null);
          return;
        }

        const width = 'width' in value && typeof value.width === 'number' ? value.width : 0;
        const height = 'height' in value && typeof value.height === 'number' ? value.height : 0;
        const bitmap = 'bitmap' in value && value.bitmap instanceof ImageBitmap ? value.bitmap : undefined;
        const data = 'data' in value && value.data instanceof Uint8ClampedArray ? value.data : undefined;
        resolve(width > 0 && height > 0 ? { width, height, bitmap, data } : null);
      });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });

const imageObjectToPng = async (img: EmbeddedImageData): Promise<Uint8Array | null> => {
  if (typeof document === 'undefined' || img.width < 28 || img.height < 28) return null;

  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (img.bitmap) {
    ctx.drawImage(img.bitmap, 0, 0);
  } else if (img.data) {
    const channels = Math.max(1, Math.round(img.data.length / (img.width * img.height)));
    const rgba = new Uint8ClampedArray(img.width * img.height * 4);
    const pixelCount = img.width * img.height;
    Array.from({ length: pixelCount }).forEach((_, pixelIndex) => {
      const srcOffset = pixelIndex * channels;
      const dstOffset = pixelIndex * 4;
      rgba[dstOffset] = img.data![srcOffset] ?? 0;
      rgba[dstOffset + 1] = img.data![channels >= 3 ? srcOffset + 1 : srcOffset] ?? 0;
      rgba[dstOffset + 2] = img.data![channels >= 3 ? srcOffset + 2 : srcOffset] ?? 0;
      rgba[dstOffset + 3] = channels === 4 ? (img.data![srcOffset + 3] ?? 255) : 255;
    });
    ctx.putImageData(new ImageData(rgba, img.width, img.height), 0, 0);
  } else {
    return null;
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) return null;
  return new Uint8Array(await blob.arrayBuffer());
};

const extractPageImageBlocks = async (page: PDFPageProxy, pageNumber: number): Promise<DocImageBlock[]> => {
  if (typeof document === 'undefined') return [];

  try {
    const ops = await page.getOperatorList();
    const imageNames = Array.from(
      new Set(
        ops.fnArray
          .map((fn, idx) => (fn === OPS.paintImageXObject ? String(ops.argsArray[idx]?.[0] ?? '') : ''))
          .filter(Boolean),
      ),
    );

    const blocks = await Promise.all(
      imageNames.map(async (name, idx): Promise<DocImageBlock | null> => {
        const img = await readPageImageObject(page, name);
        if (!img) return null;
        const png = await imageObjectToPng(img);
        if (!png) return null;
        const blob = new Blob([png as BlobPart], { type: 'image/png' });
        return {
          id: `p${pageNumber}-img-${idx}`,
          kind: 'image',
          png,
          url: URL.createObjectURL(blob),
          width: img.width,
          height: img.height,
        };
      }),
    );

    return blocks.filter((block): block is DocImageBlock => block !== null);
  } catch {
    return [];
  }
};

/** Extract all PDF pages into editable reflowable text blocks (headings, lists, paragraphs) and images. */
export async function extractDocumentPages(pdfDoc: PDFDocumentProxy): Promise<DocPage[]> {
  const pageNumbers = Array.from({ length: pdfDoc.numPages }, (_, index) => index + 1);

  return pageNumbers.reduce<Promise<DocPage[]>>(async (accPromise, pageNumber) => {
    const acc = await accPromise;
    const page = await pdfDoc.getPage(pageNumber);
    const vp = page.getViewport({ scale: 1 });
    const items = await extractPageTextItems(page, pageNumber);
    const lines = groupItemsIntoVisualLines(items, vp.width, vp.height);
    const bodySize = computeMedianFontSize(lines);
    const proseLines = lines.filter((line) => line.text.length >= 24);
    const maxRightPool = proseLines.length ? proseLines : lines;
    const maxRight = maxRightPool.length ? Math.max(...maxRightPool.map((line) => line.vxRight)) : vp.width * 0.85;

    const pendingBlocks = lines.reduce<PendingBlock[]>((blocks, line) => {
      const classified = classifyLineKind(line, bodySize);
      const prev = blocks[blocks.length - 1];
      if (prev && shouldJoinParagraphLine(prev, line, classified.kind, maxRight)) {
        const updated: PendingBlock = {
          ...prev,
          text: `${prev.text} ${line.text}`,
          lastBottom: line.vyBottom,
          lastRight: line.vxRight,
        };
        return [...blocks.slice(0, -1), updated];
      }

      const nextBlock: PendingBlock = {
        kind: classified.kind,
        level: classified.level,
        text: line.text,
        bold: classified.kind === 'heading' ? true : line.bold,
        italic: line.italic,
        fontSize: classified.kind === 'heading' ? line.fontSize : Math.max(9, Math.min(18, line.fontSize)),
        lastBottom: line.vyBottom,
        lastRight: line.vxRight,
        firstLeft: line.vxLeft,
      };
      return [...blocks, nextBlock];
    }, []);

    const textBlocks: DocTextBlock[] = pendingBlocks.map((block, index) => ({
      id: `p${pageNumber}-b${index}`,
      kind: block.kind,
      level: block.level,
      text: block.text,
      bold: block.bold,
      italic: block.italic,
      fontSize: block.fontSize,
    }));

    const imageBlocks = await extractPageImageBlocks(page, pageNumber);
    return [...acc, { pageNumber, blocks: [...textBlocks, ...imageBlocks] }];
  }, Promise.resolve([]));
}

// ---------- Document Mode Exports (PDF + DOCX) ----------

interface WrappedWord {
  text: string;
  font: PDFFont;
  x: number;
}

const wrapTextRuns = (
  text: string,
  size: number,
  maxWidth: number,
  baseBold: boolean,
  baseItalic: boolean,
  pickFont: (style: Style | 'boldItalic') => PDFFont,
): WrappedWord[][] => {
  const runs = inline(text);
  const lines: WrappedWord[][] = [[]];
  let cursorX = 0;

  runs.forEach((run) => {
    const resolvedStyle: Style | 'boldItalic' =
      run.style === 'mono'
        ? 'mono'
        : (baseBold || run.style === 'bold') && (baseItalic || run.style === 'italic')
          ? 'boldItalic'
          : baseBold || run.style === 'bold'
            ? 'bold'
            : baseItalic || run.style === 'italic'
              ? 'italic'
              : 'reg';
    const font = pickFont(resolvedStyle);

    sanitizeWinAnsi(run.text)
      .split(/(\s+)/)
      .forEach((token) => {
        if (!token) return;
        if (/^\s+$/.test(token)) {
          if (cursorX > 0) cursorX += font.widthOfTextAtSize(' ', size);
          return;
        }

        const width = font.widthOfTextAtSize(token, size);
        if (cursorX + width > maxWidth && cursorX > 0) {
          lines.push([]);
          cursorX = 0;
        }

        lines[lines.length - 1].push({ text: token, font, x: cursorX });
        cursorX += width;
      });
  });

  return lines;
};

/** Rebuild a freshly typeset, selectable PDF from Document Mode pages and blocks. */
export async function buildPdfFromDocument(
  pages: DocPage[],
  options: DocumentExportOptions = {},
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  if (options.title) doc.setTitle(options.title);

  const fontReg = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const fontBoldItalic = await doc.embedFont(StandardFonts.HelveticaBoldOblique);
  const fontMono = await doc.embedFont(StandardFonts.Courier);

  const pickFont = (style: Style | 'boldItalic'): PDFFont => {
    if (style === 'bold') return fontBold;
    if (style === 'italic') return fontItalic;
    if (style === 'boldItalic') return fontBoldItalic;
    if (style === 'mono') return fontMono;
    return fontReg;
  };

  const [pageW, pageH] = options.pageSize === 'letter' ? [612, 792] : [595.28, 841.89];
  const margin = 56;
  const contentWidth = pageW - margin * 2;
  const ink = rgb(0.11, 0.12, 0.14);
  const muted = rgb(0.42, 0.44, 0.48);

  let currentPage = doc.addPage([pageW, pageH]);
  let cursorY = pageH - margin;

  const ensureSpace = (neededHeight: number) => {
    if (cursorY - neededHeight >= margin) return;
    currentPage = doc.addPage([pageW, pageH]);
    cursorY = pageH - margin;
  };

  await pages.reduce<Promise<void>>(async (pageChain, docPage, pageIndex) => {
    await pageChain;
    if (options.keepPageBreaks && pageIndex > 0) {
      currentPage = doc.addPage([pageW, pageH]);
      cursorY = pageH - margin;
    }

    await docPage.blocks.reduce<Promise<void>>(async (blockChain, block) => {
      await blockChain;

      if (block.kind === 'image') {
        const embedded = await doc.embedPng(block.png);
        const scale = Math.min(1, contentWidth / Math.max(1, block.width));
        const drawWidth = Math.max(24, block.width * scale);
        const drawHeight = Math.max(24, block.height * scale);
        const cappedHeight = Math.min(drawHeight, pageH - margin * 2 - 20);
        const cappedWidth = cappedHeight < drawHeight ? (drawWidth * cappedHeight) / drawHeight : drawWidth;
        const captionHeight = block.caption?.trim() ? 18 : 0;

        ensureSpace(cappedHeight + captionHeight + 10);
        cursorY -= cappedHeight;
        currentPage.drawImage(embedded, {
          x: margin,
          y: cursorY,
          width: cappedWidth,
          height: cappedHeight,
        });

        if (block.caption?.trim()) {
          cursorY -= 14;
          currentPage.drawText(sanitizeWinAnsi(block.caption.trim()), {
            x: margin,
            y: cursorY,
            size: 9.5,
            font: fontItalic,
            color: muted,
          });
        }

        cursorY -= 12;
        return;
      }

      const trimmed = block.text.trim();
      if (!trimmed) return;

      const size =
        block.kind === 'heading'
          ? block.level === 1
            ? 20
            : block.level === 2
              ? 15.5
              : 13
          : Math.max(9, Math.min(24, block.fontSize || 11));
      const leading = size * (block.kind === 'heading' ? 1.32 : 1.48);

      if (block.kind === 'heading') {
        cursorY -= block.level === 1 ? 12 : 8;
      }

      const indent = block.kind === 'list' ? 16 : 0;
      const paragraphs = trimmed.split('\n');

      paragraphs.forEach((paragraphLine, lineIdx) => {
        const cleanLine = paragraphLine.trim();
        if (!cleanLine) {
          cursorY -= leading * 0.5;
          return;
        }

        const displayText =
          block.kind === 'list' && lineIdx === 0
            ? cleanLine.replace(/^[•●◦▪▫–—-]\s+/, '')
            : cleanLine;
        const hasNumberMarker = block.kind === 'list' && /^(\d+[.)]|[a-zA-Z][.)])\s+/.test(cleanLine);
        const wrapped = wrapTextRuns(
          displayText,
          size,
          contentWidth - indent,
          block.bold,
          block.italic,
          pickFont,
        );

        wrapped.forEach((words, wrappedIdx) => {
          ensureSpace(leading);
          cursorY -= leading;
          if (block.kind === 'list' && lineIdx === 0 && wrappedIdx === 0 && !hasNumberMarker) {
            currentPage.drawText('•', {
              x: margin + 4,
              y: cursorY,
              size,
              font: fontReg,
              color: muted,
            });
          }

          words.forEach((word) => {
            currentPage.drawText(word.text, {
              x: margin + indent + word.x,
              y: cursorY,
              size,
              font: word.font,
              color: ink,
            });
          });
        });
      });

      cursorY -= block.kind === 'heading' ? 4 : 8;
    }, Promise.resolve());
  }, Promise.resolve());

  return doc.save();
}

/** Export Document Mode pages and blocks to an editable Word (.docx) document. */
export async function buildDocxFromDocument(
  pages: DocPage[],
  options: DocumentExportOptions = {},
): Promise<Uint8Array> {
  const { Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } = await import('docx');

  const children = pages.flatMap((docPage, pageIndex) =>
    docPage.blocks.flatMap((block, blockIndex) => {
      const pageBreakBefore = Boolean(options.keepPageBreaks && pageIndex > 0 && blockIndex === 0);

      if (block.kind === 'image') {
        const maxWidth = 540;
        const scale = block.width > maxWidth ? maxWidth / block.width : 1;
        const width = Math.max(24, Math.round(block.width * scale));
        const height = Math.max(24, Math.round(block.height * scale));
        const paragraphs = [
          new Paragraph({
            pageBreakBefore,
            spacing: { before: 120, after: block.caption?.trim() ? 60 : 140 },
            children: [
              new ImageRun({
                type: 'png',
                data: block.png,
                transformation: { width, height },
              }),
            ],
          }),
        ];

        if (block.caption?.trim()) {
          paragraphs.push(
            new Paragraph({
              spacing: { after: 140 },
              children: [new TextRun({ text: block.caption.trim(), italics: true, size: 19, color: '5B626E' })],
            }),
          );
        }

        return paragraphs;
      }

      const lines = block.text.split('\n').filter((line) => line.trim().length > 0);
      if (!lines.length) return [];

      return lines.map((line, lineIdx) => {
        const isFirst = lineIdx === 0;
        const isBulletList = block.kind === 'list' && /^[•●◦▪▫–—-]\s+/.test(line.trim());
        const normalizedLine = isBulletList ? line.trim().replace(/^[•●◦▪▫–—-]\s+/, '') : line;
        const runs = inline(normalizedLine).map(
          (run) =>
            new TextRun({
              text: run.text,
              bold: block.bold || run.style === 'bold',
              italics: block.italic || run.style === 'italic',
              font: run.style === 'mono' ? 'Courier New' : undefined,
              size:
                block.kind === 'heading'
                  ? (block.level === 1 ? 20 : block.level === 2 ? 15 : 13) * 2
                  : Math.round((block.fontSize || 11) * 2),
            }),
        );

        const heading =
          block.kind === 'heading'
            ? block.level === 1
              ? HeadingLevel.HEADING_1
              : block.level === 2
                ? HeadingLevel.HEADING_2
                : HeadingLevel.HEADING_3
            : undefined;

        return new Paragraph({
          pageBreakBefore: pageBreakBefore && isFirst,
          heading,
          bullet: isBulletList ? { level: 0 } : undefined,
          spacing: {
            before: block.kind === 'heading' ? 200 : 0,
            after: block.kind === 'heading' ? 100 : 140,
          },
          children: runs,
        });
      });
    }),
  );

  const safeChildren = children.length
    ? children
    : [new Paragraph({ children: [new TextRun({ text: '' })] })];

  const document = new Document({
    title: options.title,
    sections: [{ children: safeChildren }],
  });

  return Packer.pack(document, 'uint8array');
}
