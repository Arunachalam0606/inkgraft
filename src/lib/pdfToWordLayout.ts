// "Same layout" PDF → Word: every line of text becomes a page-anchored DrawingML text box, over a picture of everything else
// (rules, fills, photos). The text that is made editable is exactly the text hidden from that picture.
// Pure (pdf-lib + docx): the browser supplies the page renderer.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFStream, StandardFonts, type PDFPage } from '@cantoo/pdf-lib';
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
// (a substitute font draws them as boxes) and characters that are invalid in XML.
export const KEEP_AS_PICTURE = /[\u0000-\u001F\u0590-\u08FF\uE000-\uF8FF\uFB1D-\uFDFF\uFE70-\uFEFF\uFFFD-\uFFFF\p{Cs}\u{10800}-\u{10FFF}]/u;

type Box = [number, number, number, number]; // x0, y0, x1, y1 in user space
type Matrix = number[];

const concat = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];
const moved = (m: Matrix, x: number, y: number): [number, number] => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
const bounds = (points: [number, number][]): Box => {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
const corners = (m: Matrix, [x0, y0, x1, y1]: Box) => bounds([moved(m, x0, y0), moved(m, x1, y0), moved(m, x0, y1), moved(m, x1, y1)]);
const overlaps = (a: Box, b: Box) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0.5 && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.5;
const contains = (outer: Box, inner: Box) =>
  outer[0] <= inner[0] + 0.5 && outer[1] <= inner[1] + 0.5 && outer[2] >= inner[2] - 0.5 && outer[3] >= inner[3] - 0.5;
const EVERYWHERE: Box = [-Infinity, -Infinity, Infinity, Infinity];
const numbers = (value: unknown, fallback: number[]) =>
  value instanceof PDFArray ? value.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0)) : fallback;

/**
 * Lines the page does not plainly show: painted over later (including by annotations), cut by a clip, in optional
 * content, or outside the page. A text box would reveal them, so they stay in the picture. Errs on that side.
 */
function covered(page: PDFPage, a: PageTextAnalysis): Set<string> {
  const lines = a.items.map((item) => {
    const shows = a.runs.get(item.id)!.elements.flatMap((e) => (e.show ? [e.show.index] : []));
    const [x, y] = item.origin;
    const at = (along: number, up: number): [number, number] =>
      [x + item.dir[0] * along + item.up[0] * up, y + item.dir[1] * along + item.up[1] * up];
    // baseline to about x-height and a bit: underlines and rules next to the line do not count as covering it
    const box = bounds([at(0.5, 0), at(item.width - 0.5, 0), at(0.5, 0.65 * item.size), at(item.width - 0.5, 0.65 * item.size)]);
    return { id: item.id, box, ends: [item.origin, at(item.width, 0)], first: Math.min(...shows), shows: new Set(shows) };
  });
  const shows = new Map(a.shows.map((s) => [s.index, s]));
  const hidden = new Set<string>();
  const paint = (index: number, area: Box) => {
    for (const line of lines) if (line.first < index && overlaps(line.box, area)) hidden.add(line.id);
  };

  const crop = page.getCropBox();
  const visible: Box = [crop.x, crop.y, crop.x + crop.width, crop.y + crop.height];
  for (const line of lines) {
    if (line.ends.some(([x, y]) => !contains(visible, [x, y, x, y]))) hidden.add(line.id);
  }

  let state = { ctm: [1, 0, 0, 1, 0, 0] as Matrix, clip: EVERYWHERE, odd: false, width: 1 };
  const stack: (typeof state)[] = [];
  let paths: [number, number][][] = [];
  let clipping = false;
  const optional: boolean[] = [];
  const xobjects = page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);

  a.ops.forEach(({ op, args }, index) => {
    const n = args.map((v) => (typeof v === 'number' ? v : 0));
    const point = (i: number) => moved(state.ctm, n[i], n[i + 1]);
    const path = paths[paths.length - 1];
    switch (op) {
      case 'q': stack.push({ ...state }); break;
      case 'Q': state = stack.pop() ?? state; break;
      case 'cm': state.ctm = concat(n, state.ctm); break;
      case 'w': state.width = n[0]; break;
      case 'm': paths.push([point(0)]); break;
      case 'l': path?.push(point(0)); break;
      case 'c': path?.push(point(0), point(2), point(4)); break;
      case 'v': case 'y': path?.push(point(0), point(2)); break;
      case 'h': if (path) path.push(path[0]); break;
      case 're': {
        const [x, y, w, h] = n;
        paths.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(([px, py]) => moved(state.ctm, px, py)));
        break;
      }
      case 'W': case 'W*': clipping = true; break;
      case 'n': case 'f': case 'F': case 'f*': case 'S': case 's': case 'B': case 'B*': case 'b': case 'b*': {
        if (/^[fFBb]/.test(op)) paths.forEach((p) => paint(index, bounds(p)));
        if (/^[SsBb]/.test(op)) {
          // edge by edge, so a table border drawn around text does not count as covering it
          const half = (state.width * Math.sqrt(Math.abs(state.ctm[0] * state.ctm[3] - state.ctm[1] * state.ctm[2]))) / 2;
          for (const p of paths) {
            const closed = /^[sb]/.test(op) ? [...p, p[0]] : p;
            for (let i = 1; i < closed.length; i++) {
              const [x0, y0, x1, y1] = bounds([closed[i - 1], closed[i]]);
              paint(index, [x0 - half, y0 - half, x1 + half, y1 + half]);
            }
          }
        }
        if (clipping && paths.length) {
          const area = bounds(paths.flat());
          // only a single upright rectangle is known to show everything inside its bounds
          const rect = paths.length === 1 && paths[0].every(([x, y]) =>
            (Math.abs(x - area[0]) < 0.01 || Math.abs(x - area[2]) < 0.01) && (Math.abs(y - area[1]) < 0.01 || Math.abs(y - area[3]) < 0.01));
          const c = state.clip;
          state.clip = [Math.max(c[0], area[0]), Math.max(c[1], area[1]), Math.min(c[2], area[2]), Math.min(c[3], area[3])];
          state.odd ||= !rect;
        }
        clipping = false;
        paths = [];
        break;
      }
      case 'BI': paint(index, corners(state.ctm, [0, 0, 1, 1])); break;
      case 'sh': paint(index, state.clip); break;
      case 'Do': {
        const object = xobjects?.lookup(PDFName.of((args[0] as { name?: string })?.name ?? ''));
        const dict = object instanceof PDFStream ? object.dict : undefined;
        if (dict?.get(PDFName.of('Subtype')) === PDFName.of('Image')) paint(index, corners(state.ctm, [0, 0, 1, 1]));
        else if (dict) {
          const matrix = numbers(dict.lookup(PDFName.of('Matrix')), [1, 0, 0, 1, 0, 0]);
          const box = numbers(dict.lookup(PDFName.of('BBox')), []) as Box;
          paint(index, box.length === 4 ? corners(concat(matrix, state.ctm), box) : EVERYWHERE);
        } else paint(index, EVERYWHERE);
        break;
      }
      case 'BMC': optional.push(false); break;
      case 'BDC': optional.push((args[0] as { name?: string })?.name === 'OC'); break;
      case 'EMC': optional.pop(); break;
      case 'Tj': case 'TJ': case "'": case '"': {
        // glyphs typed over an earlier line (a fake redaction made of ■ or █): both stay in the picture,
        // or deleting the cover's text box would uncover it. The inset lets kerned neighbours touch.
        const show = shows.get(index);
        if (show && show.state.render !== 3 && show.state.render !== 7) {
          const { m, state: { size, rise } } = show;
          // a font without a width table advances 0: guess, so its cover is still seen
          const advance = show.advance || show.glyphs.length * size * 0.5;
          const inset = Math.min(size * 0.2, advance / 4);
          const glyphs = bounds([inset, advance - inset].flatMap((x) => [moved(m, x, rise), moved(m, x, rise + 0.65 * size)]));
          const own = lines.filter((line) => line.shows.has(index));
          for (const under of lines) {
            if (under.shows.has(index) || under.first >= index || !overlaps(under.box, glyphs)) continue;
            [under, ...own].forEach((line) => hidden.add(line.id));
          }
        }
        for (const line of lines) {
          if (!line.shows.has(index)) continue;
          if (optional.includes(true) || state.odd || !contains(state.clip, line.box)) hidden.add(line.id);
        }
        break;
      }
    }
  });

  // annotations are drawn over the page (redaction marks, stamps, filled fields)
  const annots = page.node.Annots();
  for (let i = 0; i < (annots?.size() ?? 0); i++) {
    const annot = annots!.lookup(i);
    if (!(annot instanceof PDFDict)) continue;
    const subtype = annot.get(PDFName.of('Subtype'));
    if (subtype === PDFName.of('Link') || subtype === PDFName.of('Popup')) continue;
    const r = numbers(annot.lookup(PDFName.of('Rect')), []);
    if (r.length === 4) paint(Infinity, bounds([[r[0], r[1]], [r[2], r[3]]]));
  }
  return hidden;
}

/** Ids of the lines to emit as text. */
function pick(page: PDFPage, a: PageTextAnalysis, v: View): Set<string> {
  const unseen = covered(page, a);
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
    if (item.editable && upright && plain && !unseen.has(item.id) && item.opacity > 0 && !KEEP_AS_PICTURE.test(item.text)) ids.add(item.id);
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
    const ids = pick(page, a, v);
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
