// "Same layout" PDF → Word: every line of text becomes a page-anchored DrawingML text box, over a picture of everything else
// (rules, fills, photos). The text that is made editable is exactly the text hidden from that picture.
// Pure (pdf-lib + docx): the browser supplies the page renderer.
import { PDFDocument, PDFName, StandardFonts, type PDFPage } from '@cantoo/pdf-lib';
import {
  Document, HorizontalPositionRelativeFrom, ImageRun, Packer, PageOrientation, Paragraph, SectionType, TextRun,
  TextWrappingType, VerticalPositionRelativeFrom,
} from 'docx';
import { ShapeRun } from 'docx/shapes';

import { latin1 } from './pdfContent.ts';
import { analyzePageText, type PageTextAnalysis, type TextRunItem } from './pdfTextEdit.ts';

export type PageArt = { type: 'png' | 'jpg'; data: Uint8Array };
/** Renders each page of the text-free copy; undefined for a page with nothing left to show. */
export type RenderArt = (stripped: Uint8Array) => Promise<(PageArt | undefined)[]>;

interface View { W: number; H: number; at: (x: number, y: number) => [number, number] }
interface Word { item: TextRunItem; x: number; y: number; space: boolean }

const twips = (pt: number) => Math.round(pt * 20);

/** User space → top-left points of the page as displayed (CropBox and /Rotate), matching the pdf.js render. */
function view(page: PDFPage): View {
  const { x: x0, y: y0, width: w, height: h } = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const side = rot === 90 || rot === 270;
  return {
    W: side ? h : w,
    H: side ? w : h,
    at: (x, y) => {
      const u = x - x0, v = y - y0;
      return rot === 90 ? [v, u] : rot === 180 ? [w - u, v] : rot === 270 ? [h - v, w - u] : [u, h - v];
    },
  };
}

// Stays in the picture: RTL (the analysis returns it in drawing order), symbol-font private-use glyphs
// (a substitute font draws them as boxes) and control characters (invalid in XML).
const KEEP_AS_PICTURE = /[\u0000-\u001F֐-ࣿ-יִ-﷿ﹰ-﻿�]/;

/** Ids of the lines to emit as text. */
function pick(a: PageTextAnalysis, v: View): Set<string> {
  const ids = new Set<string>();
  const rejected: TextRunItem[] = [];
  for (const item of a.items) {
    const [ox, oy] = item.origin;
    const from = v.at(ox, oy);
    const right = v.at(ox + item.dir[0], oy + item.dir[1]);
    const up = v.at(ox + item.up[0], oy + item.up[1]);
    const upright = right[0] - from[0] > 0.98 && up[1] < from[1];
    // render modes 4–7 also clip, which hiding would undo
    const plain = a.runs.get(item.id)!.elements.every((e) => !e.show || e.show.state.render <= 2);
    if (item.editable && upright && plain && item.opacity > 0 && !KEEP_AS_PICTURE.test(item.text)) ids.add(item.id);
    else rejected.push(item);
  }
  // one operator can draw several lines: if any of them stays in the picture, the whole operator must
  const opsOf = (id: string) => a.runs.get(id)!.elements.flatMap((e) => (e.show ? [e.show.index] : []));
  const blocked = new Set(rejected.flatMap((i) => opsOf(i.id)));
  for (let changed = true; changed;) {
    changed = false;
    for (const id of ids) {
      const ops = opsOf(id);
      if (!ops.some((o) => blocked.has(o))) continue;
      ids.delete(id);
      ops.forEach((o) => blocked.add(o));
      changed = true;
    }
  }
  return ids;
}

/** Make the emitted show operators invisible (not deleted, so the positions of what follows do not move). */
function hide(doc: PDFDocument, a: PageTextAnalysis, ids: Set<string>) {
  const shows = new Map<number, number>();
  for (const id of ids) {
    for (const e of a.runs.get(id)!.elements) if (e.show) shows.set(e.show.index, e.show.state.render);
  }
  if (!shows.size) return;
  const pieces: Uint8Array[] = [];
  let at = 0;
  for (const [index, render] of [...shows].sort((p, q) => p[0] - q[0])) {
    const { start, end } = a.ops[index];
    pieces.push(a.content.subarray(at, start), latin1('\n3 Tr '), a.content.subarray(start, end), latin1(` ${render} Tr\n`));
    at = end;
  }
  pieces.push(a.content.subarray(at));
  const bytes = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of pieces) { bytes.set(p, o); o += p.length; }
  doc.getPage(a.page - 1).node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(bytes)));
}

/** Rows by baseline, then split at wide gaps so columns become separate frames. */
function group(items: TextRunItem[], v: View): { words: Word[] }[] {
  const placed = items.map((item) => {
    const [x, y] = v.at(...item.origin);
    return { item, x, y, space: false };
  }).sort((p, q) => p.y - q.y);
  const rows: Word[][] = [];
  for (const w of placed) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - w.y) < 0.3 * w.item.size) row.push(w);
    else rows.push([w]);
  }
  return rows.flatMap((row) => {
    row.sort((p, q) => p.x - q.x);
    const lines: Word[][] = [];
    for (const w of row) {
      const line = lines[lines.length - 1];
      const prev = line?.[line.length - 1];
      const gap = prev ? w.x - (prev.x + prev.item.width) : Infinity;
      if (!prev || gap > 0.8 * w.item.size) { lines.push([w]); continue; }
      w.space = gap > 0.15 * w.item.size && !/\s$/.test(prev.item.text) && !/^\s/.test(w.item.text);
      line.push(w);
    }
    return lines.map((words) => ({ words }));
  });
}

const ALIASES: Record<string, string> = { Helvetica: 'Arial', Times: 'Times New Roman', 'Times Roman': 'Times New Roman', Courier: 'Courier New' };
const STYLE_WORDS = /([\s,-]+(Bold|Italic|Oblique|Regular|Semi ?Bold|Demi|Medium|Light|Black|Heavy|Condensed|BoldItalic|BoldOblique|It|MT|PS|PSMT))+$/i;
// the families whose metrics match the PDF standard fonts, so widths can be corrected exactly
const METRIC: Record<string, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  Arial: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  'Times New Roman': [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  'Courier New': [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};

function family(item: TextRunItem): string {
  const name = item.fontName.replace(STYLE_WORDS, '').replace(/\s*(PS ?MT|MT)$/, '').trim();
  if (!/^\p{L}/u.test(name) || /^(F|T|TT)\d+|^Unnamed/.test(name)) {
    return item.mono ? 'Courier New' : item.serif ? 'Times New Roman' : 'Arial';
  }
  return ALIASES[name] ?? name;
}

type Measure = (font: StandardFonts, text: string, size: number) => number;

/** Extra twips per character that make the substitute font end where the original line ended. */
function spacing(item: TextRunItem, fam: string, measure: Measure): number {
  const faces = METRIC[fam];
  const width = faces ? measure(faces[(item.bold ? 1 : 0) + (item.italic ? 2 : 0)], item.text, item.size) * item.hScale : 0;
  if (!width) return twips(item.charSpacing);
  const extra = (item.width - width) / [...item.text].length;
  if (Math.abs(item.width - width) < 0.5) return 0;
  return twips(Math.max(-0.2 * item.size, Math.min(0.2 * item.size, extra)));
}

/** Pinned to a point on the page, in points from its top left corner. */
const floating = (x: number, y: number, behindDocument: boolean) => ({
  horizontalPosition: { relative: HorizontalPositionRelativeFrom.PAGE, offset: Math.round(x * 12700) },
  verticalPosition: { relative: VerticalPositionRelativeFrom.PAGE, offset: Math.round(y * 12700) },
  behindDocument,
  allowOverlap: true,
  lockAnchor: true,
  wrap: { type: TextWrappingType.NONE },
});
const px = (pt: number) => Math.round((pt * 4) / 3);

/** One line as a borderless text box. Text boxes, not paragraph frames: Quick Look and phone previews ignore frames. */
function lineBox({ words }: { words: Word[] }, measure: Measure): ShapeRun {
  const first = words[0];
  const last = words[words.length - 1];
  const size = Math.max(...words.map((w) => w.item.size));
  const runs = words.map(({ item, space }) => {
    const font = family(item);
    const points = Math.round(item.size * 2);
    const scale = Math.round(item.hScale * 100);
    return new TextRun({
      text: (space ? ' ' : '') + item.text,
      font: { ascii: font, hAnsi: font, cs: font, eastAsia: font },
      size: points,
      sizeComplexScript: points,
      bold: item.bold,
      boldComplexScript: item.bold,
      italics: item.italic,
      color: item.color === '#000000' ? undefined : item.color.slice(1),
      scale: scale === 100 ? undefined : scale,
      characterSpacing: spacing(item, font, measure) || undefined,
    });
  });
  return new ShapeRun({
    type: 'rectangle',
    // slack so a wider substitute font does not clip
    transformation: { width: px((last.x + last.item.width - first.x) * 1.15 + 2), height: px(size * 1.4) },
    // shortcut: assumes the stand-in font's ascent is 0.9 em (baseline error about 1 pt); read real metrics if that shows
    floating: floating(first.x, first.y - 0.9 * size, false),
    line: 'none',
    textOptions: { margins: { top: 0, right: 0, bottom: 0, left: 0 }, wrap: false, verticalAlignment: 'top' },
    children: [new Paragraph({ spacing: { before: 0, after: 0, line: 240 }, children: runs })],
  });
}

/** One paragraph holds everything on the page: the page picture behind, then the lines in reading order. */
function pageParagraph(art: PageArt | undefined, v: View, lines: { words: Word[] }[], measure: Measure): Paragraph {
  const picture = art ? [new ImageRun({
    type: art.type,
    data: art.data,
    transformation: { width: (v.W * 4) / 3, height: (v.H * 4) / 3 },
    floating: floating(0, 0, true),
  })] : [];
  return new Paragraph({ run: { size: 2 }, children: [...picture, ...lines.map((line) => lineBox(line, measure))] });
}

export async function pdfToWordLayout(bytes: Uint8Array, renderArt?: RenderArt): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes);
  const scratch = await PDFDocument.create();
  const faces = new Map<StandardFonts, ReturnType<PDFDocument['embedStandardFont']>>();
  const measure: Measure = (name, text, size) => {
    let face = faces.get(name);
    if (!face) faces.set(name, (face = scratch.embedStandardFont(name)));
    try { return face.widthOfTextAtSize(text, size); } catch { return 0; } // outside WinAnsi
  };

  const fonts = new Map();
  const pages = doc.getPages().map((page, index) => {
    const v = view(page);
    const a = analyzePageText(doc, index, fonts);
    const ids = pick(a, v);
    hide(doc, a, ids);
    return { v, lines: group(a.items.filter((i) => ids.has(i.id)), v) };
  });
  const art = renderArt ? await renderArt(await doc.save()) : [];

  return Packer.pack(new Document({
    sections: pages.map(({ v, lines }, index) => ({
      properties: {
        type: SectionType.NEXT_PAGE,
        page: {
          // docx swaps width and height itself for landscape
          size: {
            width: twips(Math.min(v.W, v.H)),
            height: twips(Math.max(v.W, v.H)),
            orientation: v.W > v.H ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
          },
          margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0, gutter: 0 },
        },
      },
      children: [pageParagraph(art[index], v, lines, measure)],
    })),
  }), 'uint8array');
}
