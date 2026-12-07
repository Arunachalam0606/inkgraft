// True in-place text editing: interpret a page's content stream, group show operators into editable lines,
// and rewrite those operators (never cover them) when the user edits, restyles or deletes text. Pure: no DOM.
import { toLogical } from './script.ts';
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFContext, type PDFDocument, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';

import { fmtNum, hexString, latin1, nameToken, parseContent, serializeOp, type ContentOp, type PdfStr, type PdfValue } from './pdfContent.ts';
import { readPdfFont, streamBytes, type FontGlyph, type FontProgramProbe, type PdfFontModel } from './pdfFonts.ts';

export type Mat = [number, number, number, number, number, number];
const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
/** `a` then `b` (PDF row-vector order). */
export const mul = (a: Mat, b: Mat): Mat => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
export const invert = ([a, b, c, d, e, f]: Mat): Mat => {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
};
export const apply = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const translate = (x: number): Mat => [1, 0, 0, 1, x, 0];

interface ShowGlyph extends FontGlyph {
  /** start offset from the operator's origin, in text-space units (the tx of ISO 32000 §9.4.4) */
  x: number;
  adv: number;
}

interface GState {
  ctm: Mat; fontKey: string; size: number; tc: number; tw: number; th: number; tl: number; rise: number; render: number;
  fill: string; fillOps: string; strokeOps: string; lineWidth: number; alpha: number;
}

export interface ShowOp {
  index: number;
  font: PdfFontModel;
  state: GState;
  /** text matrix and text line matrix at the operator's start */
  tm: Mat;
  tlm: Mat;
  /** text space → page user space at the operator's start (Tm × CTM) */
  m: Mat;
  glyphs: ShowGlyph[];
  advance: number;
  /** operators that must survive a rewrite (`'` → T*, `"` → Tw Tc T*) */
  prefix: string;
  /** enclosing BDC operators whose inline properties carry a text copy (/ActualText, /Alt, /E) */
  marked: number[];
}

interface Element {
  show?: ShowOp;
  gi?: number;
  /** position/advance in the anchor operator's text-space units */
  x: number;
  adv: number;
  unicode: string;
}

/** An editable line of text, in PDF user-space geometry (unrotated page coordinates). */
export interface TextRunItem {
  id: string;
  page: number;
  text: string;
  fontId: string;
  fontName: string;
  baseFont: string;
  editable: boolean;
  reason?: string;
  origin: [number, number];
  dir: [number, number];
  up: [number, number];
  width: number;
  size: number;
  hScale: number;
  ascent: number;
  descent: number;
  charSpacing: number;
  wordSpacing: number;
  color: string;
  opacity: number;
  bold: boolean;
  italic: boolean;
  serif: boolean;
  mono: boolean;
}

export interface ItemRun {
  anchor: ShowOp;
  elements: Element[];
  spaceAdv: number;
}

export interface PageTextAnalysis {
  page: number;
  items: TextRunItem[];
  runs: Map<string, ItemRun>;
  fonts: Map<string, PdfFontModel>;
  content: Uint8Array;
  ops: ContentOp[];
  /** page-space origin and font id of every glyph, to match pdf.js text items to fonts */
  glyphOrigins: [number, number, string][];
  /** every text-showing operator, including those that made no item */
  shows: ShowOp[];
}

const TEXT_COPY_KEYS = ['ActualText', 'Alt', 'E'];

/**
 * Characters that can't be drawn by mapping one character to one glyph: combining marks (Indic vowel signs and
 * viramas, Thai marks …) and right-to-left joining scripts. Typing them needs a shaping font.
 */
export const needsShaping = (ch: string) =>
  /\p{M}/u.test(ch) || /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u.test(ch);
const isStr = (v: PdfValue): v is PdfStr => !!v && typeof v === 'object' && !Array.isArray(v) && v.type === 'string';
const num = (v: PdfValue | undefined, d = 0) => (typeof v === 'number' ? v : d);
const hex2 = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');

function colorHex(args: PdfValue[]): string {
  const n = args.filter((a): a is number => typeof a === 'number');
  if (n.length === 1) return `#${hex2(n[0]).repeat(3)}`;
  if (n.length === 3) return `#${hex2(n[0])}${hex2(n[1])}${hex2(n[2])}`;
  if (n.length === 4) {
    const k = 1 - n[3];
    return `#${hex2((1 - n[0]) * k)}${hex2((1 - n[1]) * k)}${hex2((1 - n[2]) * k)}`;
  }
  return '#000000';
}

export const rgbOf = (hex: string): [number, number, number] => {
  const h = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1] ?? '000000';
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number];
};

/** Decoded content of all of a page's content streams, joined (streams may split BT/ET pairs). */
export function readPageContent(ctx: PDFContext, page: PDFPage): Uint8Array {
  const contents = page.node.get(PDFName.of('Contents'));
  const resolved = contents instanceof PDFRef ? ctx.lookup(contents) : contents;
  const list = resolved instanceof PDFArray ? resolved.asArray() : resolved ? [resolved] : [];
  const parts = list.map((x) => streamBytes(x instanceof PDFRef ? ctx.lookup(x) : x) ?? new Uint8Array());
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0));
  let at = 0;
  parts.forEach((p) => { out.set(p, at); at += p.length; out[at++] = 0x0a; });
  return out;
}

function resourceDict(ctx: PDFContext, page: PDFPage, kind: string): PDFDict | undefined {
  const f = page.node.Resources()?.get(PDFName.of(kind));
  const d = f instanceof PDFRef ? ctx.lookup(f) : f;
  return d instanceof PDFDict ? d : undefined;
}

export type FontProbes = Map<string, FontProgramProbe>;

/** Interpret the page's text operators (§9.3–9.4) and group them into editable lines. */
export function analyzePageText(
  doc: PDFDocument,
  pageIndex: number,
  fontCache = new Map<string, PdfFontModel>(),
  probes?: FontProbes,
): PageTextAnalysis {
  const ctx = doc.context;
  const page = doc.getPage(pageIndex);
  const content = readPageContent(ctx, page);
  const ops = parseContent(content);
  const fontRes = resourceDict(ctx, page, 'Font');
  const gsRes = resourceDict(ctx, page, 'ExtGState');
  const fonts = new Map<string, PdfFontModel>();
  const fontFor = (key: string): PdfFontModel | undefined => {
    if (fonts.has(key)) return fonts.get(key);
    const raw = fontRes?.get(PDFName.of(key));
    const dict = raw instanceof PDFRef ? ctx.lookup(raw) : raw;
    if (!(dict instanceof PDFDict)) return undefined;
    const id = raw instanceof PDFRef ? raw.toString() : `${pageIndex}:${key}`;
    const model = fontCache.get(id) ?? readPdfFont(ctx, dict, id, probes?.get(id));
    fontCache.set(id, model);
    fonts.set(key, model);
    return model;
  };

  let gs: GState = {
    ctm: IDENTITY, fontKey: '', size: 0, tc: 0, tw: 0, th: 1, tl: 0, rise: 0, render: 0,
    fill: '#000000', fillOps: '', strokeOps: '', lineWidth: 1, alpha: 1,
  };
  let fillCs = '';
  let strokeCs = '';
  const stack: GState[] = [];
  let tm: Mat = IDENTITY;
  let tlm: Mat = IDENTITY;
  const shows: ShowOp[] = [];
  // marked-content nesting; entries are BDC op indexes with a text copy in their properties, or -1
  const mc: number[] = [];

  const nextLine = (tx: number, ty: number) => { tlm = mul([1, 0, 0, 1, tx, ty], tlm); tm = tlm; };
  const show = (index: number, parts: PdfValue[], prefix: string) => {
    const font = fontFor(gs.fontKey);
    if (!font) return;
    const glyphs: ShowGlyph[] = [];
    let x = 0;
    for (const p of parts) {
      if (typeof p === 'number') { x -= (p / 1000) * gs.size * gs.th; continue; }
      if (!isStr(p)) continue;
      for (const g of font.decode(p.bytes)) {
        const word = !font.twoByte && g.code === 32 ? gs.tw : 0;
        const adv = ((g.width / 1000) * gs.size + gs.tc + word) * gs.th;
        glyphs.push({ ...g, x, adv });
        x += adv;
      }
    }
    shows.push({ index, font, state: { ...gs }, tm, tlm, m: mul(tm, gs.ctm), glyphs, advance: x, prefix, marked: mc.filter((k) => k >= 0) });
    tm = mul(translate(x), tm);
  };

  ops.forEach((o, i) => {
    const a = o.args;
    switch (o.op) {
      case 'q': stack.push({ ...gs }); break;
      case 'Q': gs = stack.pop() ?? gs; break;
      case 'cm': gs.ctm = mul(a.map((v) => num(v)) as Mat, gs.ctm); break;
      case 'cs': fillCs = serializeOp(o.op, a); gs.fill = '#000000'; gs.fillOps = fillCs; break;
      case 'CS': strokeCs = serializeOp(o.op, a); gs.strokeOps = strokeCs; break;
      case 'g': case 'rg': case 'k': gs.fill = colorHex(a); gs.fillOps = serializeOp(o.op, a); break;
      case 'sc': case 'scn': gs.fill = colorHex(a); gs.fillOps = `${fillCs} ${serializeOp(o.op, a)}`.trim(); break;
      case 'G': case 'RG': case 'K': gs.strokeOps = serializeOp(o.op, a); break;
      case 'SC': case 'SCN': gs.strokeOps = `${strokeCs} ${serializeOp(o.op, a)}`.trim(); break;
      case 'w': gs.lineWidth = num(a[0], 1); break;
      case 'gs': {
        const key = (a[0] as { name?: string })?.name ?? '';
        const raw = gsRes?.get(PDFName.of(key));
        const d = raw instanceof PDFRef ? ctx.lookup(raw) : raw;
        const ca = d instanceof PDFDict ? d.get(PDFName.of('ca')) : undefined;
        if (ca instanceof PDFNumber) gs.alpha = ca.asNumber();
        break;
      }
      case 'BT': tm = IDENTITY; tlm = IDENTITY; break;
      case 'BMC': mc.push(-1); break;
      case 'BDC': {
        const props = a[1];
        const copy = props && typeof props === 'object' && !Array.isArray(props) && props.type === 'dict' &&
          TEXT_COPY_KEYS.some((k) => props.entries.has(k));
        mc.push(copy ? i : -1);
        break;
      }
      case 'EMC': mc.pop(); break;
      case 'Tf': gs.fontKey = (a[0] as { name?: string })?.name ?? ''; gs.size = num(a[1]); break;
      case 'Tc': gs.tc = num(a[0]); break;
      case 'Tw': gs.tw = num(a[0]); break;
      case 'Tz': gs.th = num(a[0], 100) / 100; break;
      case 'TL': gs.tl = num(a[0]); break;
      case 'Ts': gs.rise = num(a[0]); break;
      case 'Tr': gs.render = num(a[0]); break;
      case 'Td': nextLine(num(a[0]), num(a[1])); break;
      case 'TD': gs.tl = -num(a[1]); nextLine(num(a[0]), num(a[1])); break;
      case 'Tm': tlm = a.map((v) => num(v)) as Mat; tm = tlm; break;
      case 'T*': nextLine(0, -gs.tl); break;
      case 'Tj': show(i, [a[0]], ''); break;
      case 'TJ': show(i, Array.isArray(a[0]) ? a[0] : [], ''); break;
      case "'": nextLine(0, -gs.tl); show(i, [a[0]], 'T*'); break;
      case '"':
        gs.tw = num(a[0]); gs.tc = num(a[1]); nextLine(0, -gs.tl);
        show(i, [a[2]], `${fmtNum(gs.tw)} Tw ${fmtNum(gs.tc)} Tc T*`);
        break;
    }
  });

  const items: TextRunItem[] = [];
  const runs = new Map<string, ItemRun>();
  buildLines(shows).forEach((segs) => {
    const anchor = segs[0].show;
    const st = anchor.state;
    const a = anchor.m;
    const ax2 = a[0] * a[0] + a[1] * a[1];
    const em = st.size * st.th;
    const elements: Element[] = [];
    const gaps: number[] = [];
    segs.forEach(({ show: s, from, to }) => {
      const scale = Math.sqrt((s.m[0] * s.m[0] + s.m[1] * s.m[1]) / ax2);
      for (let gi = from; gi < to; gi++) {
        const g = s.glyphs[gi];
        const [px, py] = apply(s.m, g.x, 0);
        const x = ((px - a[4]) * a[0] + (py - a[5]) * a[1]) / ax2;
        const prev = elements[elements.length - 1];
        if (prev) {
          const gap = x - (prev.x + prev.adv);
          if (gap > 0.2 * em && !/\s$/.test(prev.unicode) && !/^\s/.test(g.unicode)) {
            elements.push({ x: prev.x + prev.adv, adv: gap, unicode: ' ' });
            gaps.push(gap);
          }
        }
        elements.push({ show: s, gi, x, adv: g.adv * scale, unicode: g.unicode });
      }
    });
    const text = toLogical(elements.map((e) => e.unicode).join(''));
    if (!text.trim()) return;
    const font = anchor.font;
    const id = `p${pageIndex + 1}-t${items.length}`;
    const first = elements[0];
    const last = elements[elements.length - 1];
    const ax = Math.sqrt(ax2);
    const ay = Math.hypot(a[2], a[3]);
    const height = Math.abs(a[0] * a[3] - a[1] * a[2]) / ax; // perpendicular to the baseline, so oblique text is not taller
    const undecodable = elements.some((e) => e.show && !e.unicode);
    const reason = font.unsupported ?? (undecodable ? 'some glyphs have no Unicode mapping' : !st.size || !st.th ? 'zero font size' : undefined);
    const spaceGlyph = font.encodeChar(' ');
    const spaceAdv = gaps.length
      ? gaps.sort((p, q) => p - q)[gaps.length >> 1]
      : spaceGlyph ? ((spaceGlyph.width / 1000) * st.size + st.tc + (font.twoByte ? 0 : st.tw)) * st.th : 0.25 * em;
    runs.set(id, { anchor, elements, spaceAdv });
    items.push({
      id, page: pageIndex + 1, text, fontId: font.id, fontName: font.displayName, baseFont: font.baseFont,
      editable: !reason, reason,
      origin: apply(a, first.x, st.rise),
      dir: [a[0] / ax, a[1] / ax],
      up: [a[2] / ay, a[3] / ay],
      width: (last.x + last.adv - first.x) * ax,
      size: st.size * height,
      hScale: (st.th * ax) / height,
      ascent: (font.ascent / 1000) * st.size * height,
      descent: (font.descent / 1000) * st.size * height,
      charSpacing: st.tc * st.th * ax,
      wordSpacing: font.twoByte ? 0 : st.tw * st.th * ax,
      color: st.fill,
      opacity: st.alpha,
      bold: font.bold, italic: font.italic, serif: font.serif, mono: font.mono,
    });
  });
  const glyphOrigins = shows.flatMap((s) => s.glyphs.map((g) => [...apply(s.m, g.x, s.state.rise), s.font.id] as [number, number, string]));
  return { page: pageIndex + 1, items, runs, fonts, content, ops, glyphOrigins, shows };
}

interface Segment { show: ShowOp; from: number; to: number; along: number; end: number; perp: number; angle: number; size: number }

/** Split operators at wide internal gaps, bucket by baseline, sort by reading order, merge same-style neighbours. */
function buildLines(shows: ShowOp[]): Segment[][] {
  const segs: Segment[] = [];
  for (const s of shows) {
    if (s.state.render === 3 || s.state.render === 7 || !s.glyphs.length) continue; // invisible text (e.g. OCR layers)
    const ax = Math.hypot(s.m[0], s.m[1]);
    const ay = Math.hypot(s.m[2], s.m[3]);
    if (!ax || !ay) continue;
    const dir: [number, number] = [s.m[0] / ax, s.m[1] / ax];
    const em = s.state.size * s.state.th;
    let from = 0;
    const push = (to: number) => {
      const g0 = s.glyphs[from], gl = s.glyphs[to - 1];
      const start = apply(s.m, g0.x, 0);
      const along = start[0] * dir[0] + start[1] * dir[1];
      segs.push({
        show: s, from, to, along, end: along + (gl.x + gl.adv - g0.x) * ax,
        perp: -start[0] * dir[1] + start[1] * dir[0], angle: Math.round(Math.atan2(dir[1], dir[0]) * 100) / 100,
        size: Math.abs(s.state.size) * ay,
      });
    };
    for (let i = 1; i < s.glyphs.length; i++) {
      const p = s.glyphs[i - 1];
      if (s.glyphs[i].x - (p.x + p.adv) > 1.2 * Math.abs(em)) { push(i); from = i; }
    }
    push(s.glyphs.length);
  }
  segs.sort((p, q) => p.angle - q.angle || q.perp - p.perp || p.along - q.along);
  const lines: Segment[][] = [];
  for (const sg of segs) {
    const line = lines.find((l) => l[0].angle === sg.angle && Math.abs(l[0].perp - sg.perp) < 0.25 * Math.max(l[0].size, sg.size));
    if (line) line.push(sg);
    else lines.push([sg]);
  }
  const out: Segment[][] = [];
  for (const line of lines) {
    line.sort((p, q) => p.along - q.along);
    let cur: Segment[] = [];
    for (const sg of line) {
      const prev = cur[cur.length - 1];
      const same =
        prev && prev.show.font === sg.show.font && Math.abs(prev.size - sg.size) < 0.02 * sg.size &&
        prev.show.state.fill === sg.show.state.fill && Math.abs(prev.show.state.th - sg.show.state.th) < 1e-3 &&
        sg.along - prev.end < 0.9 * sg.size && sg.along - prev.end > -0.3 * sg.size;
      if (prev && !same) { out.push(cur); cur = []; }
      cur.push(sg);
    }
    if (cur.length) out.push(cur);
  }
  return out;
}

// ---------- edits ----------

/** What the user changed about one line. Absent fields keep the original. Sizes/spacing/moves in page units. */
export interface ItemEdit {
  text?: string;
  size?: number;
  color?: string;
  opacity?: number;
  letterSpacing?: number;
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  dx?: number;
  dy?: number;
  /** how to draw this line when its font lacks glyphs, or an open font the user picked for it */
  font?: { kind: 'lookalike' } | { kind: 'open'; family: string; whole?: boolean };
}

/** A font used to draw an edited line when the original font lacks glyphs (see the fallback tiers). */
export interface ReplacementFont {
  /** resource name registered on the page */
  key: string;
  /** one glyph per character (widths in 1/1000 em), null where this font cannot draw it */
  encode(text: string): (FontGlyph | null)[];
  twoByte: boolean;
  /** true when every original glyph keeps its width (a look-alike built on the original), so kerning can be kept */
  sameMetrics: boolean;
  /** shaped glyph run for a whole string (complex scripts), or null if the font can't shape it */
  shape?(text: string): FontGlyph[] | null;
  /**
   * 'all': the whole line is drawn with this font (a look-alike, or a font the user picked for the line).
   * 'missing': only words the line's own font can't draw or shape use it; everything else keeps the own font.
   */
  scope: 'all' | 'missing';
}

interface GroupStyle {
  font: ReplacementFont | null;
  size: number;
  tc: number;
  rise: number;
  fill?: [number, number, number];
  alphaKey?: string;
  bold?: boolean;
  italic?: boolean;
}

interface Placed { bytes: Uint8Array; width: number; x: number; style: GroupStyle | null }

export interface LayoutResult {
  placed: Placed[];
  /** characters the chosen font cannot draw */
  missing: string[];
  start: number;
  end: number;
}

const advOf = (g: Pick<FontGlyph, 'width' | 'bytes'>, size: number, tc: number, tw: number, th: number, twoByte: boolean) =>
  ((g.width / 1000) * size + tc + (!twoByte && g.bytes.length === 1 && g.bytes[0] === 32 ? tw : 0)) * th;

/**
 * Lay out `text` for a line. Without metric changes, the unchanged prefix/suffix glyphs keep their exact
 * positions (kerning, word gaps) and only the changed middle is set fresh; otherwise the line is re-set from
 * its start (honouring alignment within the original width).
 */
export function layoutEdit(run: ItemRun, text: string, style: GroupStyle, align?: 'left' | 'center' | 'right', dx = 0): LayoutResult {
  const { anchor, elements: el } = run;
  const st = anchor.state;
  const font = style.font;
  const twoByte = font ? font.twoByte : anchor.font.twoByte;
  const enc = (str: string): (FontGlyph | null)[] => (font ? font.encode(str) : [...str].map((ch) => anchor.font.encodeChar(ch)));
  const placed: Placed[] = [];
  const missing = new Set<string>();
  const scale = style.size / st.size;
  // mixing: the line keeps its own font; words it can't draw (or shape) switch to `font`
  const mixing = !!font && font.scope === 'missing' && !font.sameMetrics;
  const own: GroupStyle = { ...style, font: null };
  const metricsKept = Math.abs(scale - 1) < 1e-6 && Math.abs(style.tc - st.tc) < 1e-9 && (!font || font.sameMetrics || mixing) && (!align || align === 'left');
  const spaceGlyph = mixing ? anchor.font.encodeChar(' ') : enc(' ')[0];

  const put = (str: string, x: number, keep?: Element): number => {
    if ((!font || mixing) && keep?.show && keep.gi !== undefined) {
      const g = keep.show.glyphs[keep.gi];
      placed.push({ bytes: g.bytes, width: g.width, x, style: mixing ? own : style });
      return x + keep.adv;
    }
    let cx = x;
    const chars = [...str];
    enc(str).forEach((g, i) => {
      // the page's own font is drawn one glyph per character: no shaping, so marks and RTL text can't be typed
      if (!font && g && needsShaping(chars[i])) g = null;
      if (!g) { if (chars[i]?.trim()) missing.add(chars[i]); return; }
      placed.push({ bytes: g.bytes, width: g.width, x: cx, style });
      cx += advOf(g, style.size, style.tc, st.tw, st.th, twoByte);
    });
    return keep ? x + keep.adv : cx;
  };
  const ownWord = (word: string) => [...word].map((ch) => (needsShaping(ch) ? null : anchor.font.encodeChar(ch)));
  const placeRun = (glyphs: FontGlyph[], x: number, gs: GroupStyle, wide: boolean) => {
    for (const g of glyphs) {
      placed.push({ bytes: g.bytes, width: g.width, x: x + ((g.xOffset ?? 0) / 1000) * gs.size * st.th, style: gs });
      x += advOf(g, gs.size, gs.tc, st.tw, st.th, wide);
    }
    return x;
  };
  const setMiddle = (str: string, x: number) => {
    if (mixing) {
      for (const tok of str.split(/(\s+)/)) {
        if (!tok) continue;
        if (/^\s+$/.test(tok)) {
          for (const ch of tok) {
            const sp = ch === ' ' ? spaceGlyph : null;
            x = sp ? placeRun([sp], x, own, anchor.font.twoByte) : x + run.spaceAdv * scale;
          }
          continue;
        }
        const mine = ownWord(tok);
        if (mine.every(Boolean)) { x = placeRun(mine as FontGlyph[], x, own, anchor.font.twoByte); continue; }
        const theirs = font!.shape ? font!.shape(tok) : font!.encode(tok);
        if (!theirs || theirs.some((g) => !g)) { [...tok].forEach((c) => missing.add(c)); continue; }
        x = placeRun(theirs as FontGlyph[], x, style, font!.twoByte);
      }
      return x;
    }
    for (const ch of str) {
      if (/\s/.test(ch) && (!spaceGlyph || ch !== ' ')) x += run.spaceAdv * scale + (style.tc - st.tc) * st.th;
      else x = put(ch, x);
    }
    return x;
  };

  const x0 = el.length ? el[0].x : 0;
  if (font?.shape && !mixing) {
    const shaped = font.shape(text);
    let x = x0;
    if (!shaped) [...text].forEach((c) => c.trim() && missing.add(c));
    for (const g of shaped ?? []) {
      placed.push({ bytes: g.bytes, width: g.width, x: x + ((g.xOffset ?? 0) / 1000) * style.size * st.th, style });
      x += advOf(g, style.size, style.tc, st.tw, st.th, twoByte);
    }
    const w0 = el.length ? el[el.length - 1].x + el[el.length - 1].adv - x0 : 0;
    const shift = (align === 'center' ? (w0 - (x - x0)) / 2 : align === 'right' ? w0 - (x - x0) : 0) + dx;
    placed.forEach((p) => { p.x += shift; });
    return { placed, missing: [...missing], start: x0 + shift, end: x + shift };
  }
  const visual = el.map((e) => e.unicode).join('');
  // drawing order differs from typing order: kept-prefix/suffix matching can't work, so keep all glyphs or re-set all
  const reordered = toLogical(visual) !== visual;
  if ((!metricsKept || reordered) && !font && text === toLogical(visual)) {
    // restyle without retyping: re-emit the original glyphs (shaping and kerning included), scaled
    let n = 0;
    for (const e of el) {
      if (!e.show || e.gi === undefined) continue;
      const g = e.show.glyphs[e.gi];
      placed.push({ bytes: g.bytes, width: g.width, x: x0 + (e.x - x0) * scale + (style.tc - st.tc) * st.th * n++, style });
    }
    const last = el[el.length - 1];
    const end = x0 + (last.x + last.adv - x0) * scale + (style.tc - st.tc) * st.th * n;
    const w0 = last.x + last.adv - x0;
    const shift = (align === 'center' ? (w0 - (end - x0)) / 2 : align === 'right' ? w0 - (end - x0) : 0) + dx;
    placed.forEach((p) => { p.x += shift; });
    return { placed, missing: [], start: x0 + shift, end: end + shift };
  }
  if (!metricsKept || reordered) {
    const end = setMiddle(text, x0);
    const w0 = el.length ? el[el.length - 1].x + el[el.length - 1].adv - x0 : 0;
    const shift = (align === 'center' ? (w0 - (end - x0)) / 2 : align === 'right' ? w0 - (end - x0) : 0) + dx;
    placed.forEach((p) => { p.x += shift; });
    return { placed, missing: [...missing], start: x0 + shift, end: end + shift };
  }

  let p = 0;
  let pre = '';
  while (p < el.length && text.startsWith(pre + el[p].unicode)) pre += el[p++].unicode;
  let s = 0;
  let suf = '';
  while (s < el.length - p && text.slice(pre.length).endsWith(el[el.length - 1 - s].unicode + suf)) suf = el[el.length - 1 - s++].unicode + suf;
  const middle = text.slice(pre.length, text.length - suf.length);

  for (let i = 0; i < p; i++) if (el[i].show) put(el[i].unicode, el[i].x + dx, el[i]);
  const midStart = p < el.length ? el[p].x : el.length ? el[el.length - 1].x + el[el.length - 1].adv : 0;
  let x = setMiddle(middle, midStart + dx);
  if (s) {
    const delta = x - (el[el.length - s].x + dx);
    for (let i = el.length - s; i < el.length; i++) if (el[i].show) put(el[i].unicode, el[i].x + dx + delta, el[i]);
    x = el[el.length - 1].x + el[el.length - 1].adv + dx + delta;
  }
  return { placed, missing: [...missing], start: x0 + dx, end: x };
}

const sameStyle = (a: GroupStyle | null, b: GroupStyle | null) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Content-stream text that redraws one show operator: kept glyphs + new glyphs, original end state restored. */
function emitOp(op: ShowOp, glyphs: Placed[]): string {
  const st = op.state;
  const out: string[] = op.prefix ? [op.prefix] : [];
  // runs of same-style glyphs in reading order, so extraction and copy/paste keep the text's order
  const groups: { style: GroupStyle | null; list: Placed[] }[] = [];
  for (const g of [...glyphs].sort((a, b) => a.x - b.x)) {
    const last = groups[groups.length - 1];
    if (last && sameStyle(last.style, g.style)) last.list.push(g);
    else groups.push({ style: g.style, list: [g] });
  }
  // all positions are along the operator's baseline, in text-space units from its origin
  let cur = 0;
  const kOrig = st.size * st.th;
  for (const { style, list } of groups) {
    const size = style?.size ?? st.size;
    const tc = style?.tc ?? st.tc;
    const font = style?.font ?? null;
    const twoByte = font ? font.twoByte : op.font.twoByte;
    const pre: string[] = [];
    const post: string[] = [];
    let origin = 0;
    if (style) {
      if (style.fill) { pre.push(`${style.fill.map(fmtNum).join(' ')} rg`); post.unshift(st.fillOps || '0 g'); }
      if (style.alphaKey) { pre.push(`${nameToken(style.alphaKey)} gs`); post.unshift(`${nameToken(`${style.alphaKey}r`)} gs`); }
      if (style.bold) {
        const [r, g, b] = style.fill ?? rgbOf(st.fill);
        pre.push(`2 Tr ${fmtNum(size * 0.032)} w ${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} RG`);
        post.unshift(`${fmtNum(st.render)} Tr ${fmtNum(st.lineWidth)} w ${st.strokeOps || '0 G'}`);
      }
      if (font || size !== st.size) {
        pre.push(`${nameToken(font?.key ?? st.fontKey)} ${fmtNum(size)} Tf`);
        post.unshift(`${nameToken(st.fontKey)} ${fmtNum(st.size)} Tf`);
      }
      if (tc !== st.tc) { pre.push(`${fmtNum(tc)} Tc`); post.unshift(`${fmtNum(st.tc)} Tc`); }
      if (style.rise !== st.rise) { pre.push(`${fmtNum(style.rise)} Ts`); post.unshift(`${fmtNum(st.rise)} Ts`); }
      if (style.italic) {
        // faux italic: shear the text matrix at the current point; Tm also resets Tlm, so both are restored after
        origin = cur;
        // shear about the (risen) baseline so the glyph origins stay put
        const m = mul([1, 0, 0.21, 1, -0.21 * style.rise, 0], mul(translate(cur), op.tm));
        pre.push(`${m.map(fmtNum).join(' ')} Tm`);
      }
    }
    const k = size * st.th;
    const parts: string[] = [];
    let run: number[] = [];
    const flush = () => { if (run.length) parts.push(hexString(run)); run = []; };
    let local = cur - origin;
    for (const g of list) {
      const d = g.x - origin - local;
      if (Math.abs(d) > 1e-6 * Math.max(1, Math.abs(k))) { flush(); parts.push(fmtNum((-d * 1000) / k)); }
      run.push(...g.bytes);
      local = g.x - origin + advOf(g, size, tc, st.tw, st.th, twoByte);
    }
    flush();
    out.push(...pre);
    if (parts.length) out.push(`[${parts.join(' ')}] TJ`);
    cur = local + origin;
    out.push(...post);
    if (style?.italic) {
      // back on the original line matrix, then advance to where we were
      const off = Math.abs(op.tlm[0]) > 1e-9 ? (op.tm[4] - op.tlm[4]) / op.tlm[0] : (op.tm[5] - op.tlm[5]) / (op.tlm[1] || 1);
      out.push(`${op.tlm.map(fmtNum).join(' ')} Tm`);
      const back = off + cur;
      if (Math.abs(back) > 1e-9) out.push(`[${fmtNum((-back * 1000) / kOrig)}] TJ`);
    }
  }
  const rest = op.advance - cur;
  if (Math.abs(rest) > 1e-6 * Math.max(1, Math.abs(kOrig))) out.push(`[${fmtNum((-rest * 1000) / kOrig)}] TJ`);
  return out.join(' ');
}

export interface EditOutcome {
  id: string;
  /** 'native': original font; 'replacement': drawn with `fontFor`'s font; 'unavailable': left untouched */
  result: 'native' | 'replacement' | 'deleted' | 'unavailable';
  missing: string[];
}

export const editChanges = (item: TextRunItem, e: ItemEdit): boolean =>
  (e.text !== undefined && e.text !== item.text) ||
  (e.size !== undefined && Math.abs(e.size - item.size) > 1e-3) ||
  (e.color !== undefined && e.color.toLowerCase() !== item.color.toLowerCase()) ||
  (e.opacity !== undefined && Math.abs(e.opacity - item.opacity) > 1e-3) ||
  (e.letterSpacing !== undefined && Math.abs(e.letterSpacing - item.charSpacing) > 1e-3) ||
  (!!e.align && e.align !== 'left') || (!!e.bold && !item.bold) || (!!e.italic && !item.italic) ||
  !!e.underline || !!e.strike || !!e.dx || !!e.dy || (e.font?.kind === 'open' && !!e.font.whole);

/** Characters of `text` the line's original font cannot draw (drives the consent dialog). */
export function missingGlyphs(analysis: PageTextAnalysis, id: string, text: string): string[] {
  const run = analysis.runs.get(id);
  if (!run) return [];
  const st = run.anchor.state;
  return layoutEdit(run, text, { font: null, size: st.size, tc: st.tc, rise: st.rise }).missing;
}

/**
 * Rewrite the page's content so edited lines show their new text/style ('' deletes). Old glyphs are removed
 * from the stream, untouched glyphs are re-emitted at their exact positions, and every rewritten operator
 * ends where the original did, so nothing else on the page moves. `fontFor` supplies a replacement font for a
 * line: called with the missing characters when the original lacks glyphs, and with [] to ask whether the
 * user picked a different font for it anyway.
 */
export function rewritePageText(
  doc: PDFDocument,
  analysis: PageTextAnalysis,
  edits: Map<string, ItemEdit>,
  fontFor?: (item: TextRunItem, missing: string[]) => ReplacementFont | null,
  /** collect replaced stream refs here instead of dropping them now (for batching across pages) */
  orphans?: PDFRef[],
): EditOutcome[] {
  const pageIndex = analysis.page - 1;
  const removed = new Set<string>();
  const added = new Map<ShowOp, Placed[]>();
  const outcomes: EditOutcome[] = [];
  const decorations: string[] = [];

  for (const [id, edit] of edits) {
    const run = analysis.runs.get(id);
    const item = analysis.items.find((it) => it.id === id);
    if (!run || !item || !item.editable || !editChanges(item, edit)) continue;
    const st = run.anchor.state;
    const a = run.anchor.m;
    const ax = Math.hypot(a[0], a[1]);
    const ay = Math.hypot(a[2], a[3]);
    const text = edit.text ?? item.text;
    const move = (edit.dx ?? 0) * item.dir[0] + (edit.dy ?? 0) * item.dir[1];
    const lift = (edit.dx ?? 0) * item.up[0] + (edit.dy ?? 0) * item.up[1];
    const style: GroupStyle = {
      font: null,
      size: edit.size !== undefined ? (edit.size / item.size) * st.size : st.size,
      tc: edit.letterSpacing !== undefined ? edit.letterSpacing / (st.th * ax) : st.tc,
      rise: st.rise + lift / ay,
      fill: edit.color && edit.color.toLowerCase() !== item.color.toLowerCase() ? rgbOf(edit.color) : undefined,
      bold: edit.bold && !item.bold ? true : undefined,
      italic: edit.italic && !item.italic ? true : undefined,
    };
    if (edit.opacity !== undefined && Math.abs(edit.opacity - item.opacity) > 1e-3) {
      style.alphaKey = addExtGState(doc, pageIndex, edit.opacity, item.opacity);
    }
    let layout = layoutEdit(run, text, style, edit.align, move / ax);
    let result: EditOutcome['result'] = text ? 'native' : 'deleted';
    const picked = text ? fontFor?.(item, []) ?? null : null;
    if (layout.missing.length || picked) {
      const font = picked ?? fontFor?.(item, layout.missing) ?? null;
      const alt = font ? layoutEdit(run, text, { ...style, font }, edit.align, move / ax) : null;
      if (!alt || alt.missing.length) {
        outcomes.push({ id, result: 'unavailable', missing: layout.missing });
        continue;
      }
      layout = alt;
      result = 'replacement';
    }
    run.elements.forEach((e) => e.show && removed.add(`${e.show.index}:${e.gi}`));
    added.set(run.anchor, [...(added.get(run.anchor) ?? []), ...layout.placed]);
    outcomes.push({ id, result, missing: [] });

    if ((edit.underline || edit.strike) && text) {
      const [r, g, b] = style.fill ?? rgbOf(item.color);
      const size = style.size * ay;
      const o = apply(a, layout.start, style.rise);
      const len = (layout.end - layout.start) * ax;
      const base = 0;
      const rot = [item.dir[0], item.dir[1], item.up[0], item.up[1], o[0], o[1]].map(fmtNum).join(' ');
      const ys = [edit.underline ? -0.12 : null, edit.strike ? 0.26 : null].filter((v): v is number => v !== null);
      decorations.push(
        `q ${fmtNum(r)} ${fmtNum(g)} ${fmtNum(b)} rg ${rot} cm ${ys.map((y) => `0 ${fmtNum(base + y * size)} ${fmtNum(len)} ${fmtNum(size * 0.055)} re`).join(' ')} f Q`,
      );
    }
  }
  if (!outcomes.some((o) => o.result !== 'unavailable')) return outcomes;

  const touched = new Map<number, ShowOp>();
  for (const run of analysis.runs.values()) {
    for (const e of run.elements) if (e.show && removed.has(`${e.show.index}:${e.gi}`)) touched.set(e.show.index, e.show);
  }
  for (const op of added.keys()) touched.set(op.index, op);

  // replacement text per operator index: rewritten show operators, plus marked-content properties around them
  // stripped of their copies of the old text (/ActualText etc. would otherwise keep it extractable)
  const replaced = new Map<number, string>();
  for (const op of touched.values()) {
    const kept: Placed[] = op.glyphs
      .filter((_, gi) => !removed.has(`${op.index}:${gi}`))
      .map((g) => ({ bytes: g.bytes, width: g.width, x: g.x, style: null }));
    replaced.set(op.index, emitOp(op, [...kept, ...(added.get(op) ?? [])]));
    for (const bdc of op.marked) {
      const [tag, props] = analysis.ops[bdc].args;
      if (!props || typeof props !== 'object' || Array.isArray(props) || props.type !== 'dict') continue;
      const entries = new Map([...props.entries].filter(([k]) => !TEXT_COPY_KEYS.includes(k)));
      replaced.set(bdc, serializeOp('BDC', [tag, { type: 'dict', entries }]));
    }
  }
  const pieces: Uint8Array[] = [];
  let at = 0;
  for (const index of [...replaced.keys()].sort((p, q) => p - q)) {
    const range = analysis.ops[index];
    pieces.push(analysis.content.subarray(at, range.start), latin1(replaced.get(index)!));
    at = range.end;
  }
  pieces.push(analysis.content.subarray(at));
  if (decorations.length) pieces.push(latin1(`\n${decorations.join('\n')}\n`));
  const bytes = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of pieces) { bytes.set(p, o); o += p.length; }

  const replacedStreams: PDFRef[] = [];
  replacePageContent(doc, pageIndex, bytes, replacedStreams);
  if (orphans) orphans.push(...replacedStreams);
  else dropOrphans(doc, replacedStreams);
  return outcomes;
}

/**
 * Give the page one new content stream. The replaced streams still hold the old text and unlinked objects are
 * still written by pdf-lib, so their refs are added to `orphans` for `dropOrphans`.
 */
export function replacePageContent(doc: PDFDocument, pageIndex: number, bytes: Uint8Array, orphans: PDFRef[]) {
  const ctx = doc.context;
  const node = doc.getPage(pageIndex).node;
  // the page's embedded thumbnail still shows the old content
  reach(ctx, node.get(PDFName.of('Thumb')), orphans);
  node.delete(PDFName.of('Thumb'));
  const old = node.get(PDFName.of('Contents'));
  node.set(PDFName.of('Contents'), ctx.register(ctx.flateStream(bytes)));
  const resolved = old instanceof PDFRef ? (orphans.push(old), ctx.lookup(old)) : old;
  if (resolved instanceof PDFArray) resolved.asArray().forEach((x) => x instanceof PDFRef && orphans.push(x));
}

/** Collect every indirect object reachable from `start`, itself included. A stack: object chains can be very deep. */
export function reach(ctx: PDFContext, start: PDFObject | undefined, into: PDFRef[]) {
  const stack = [start];
  const seen = new Set<PDFObject>();
  while (stack.length) {
    const o = stack.pop();
    if (!o || seen.has(o)) continue;
    seen.add(o);
    if (o instanceof PDFRef) {
      into.push(o);
      stack.push(ctx.lookup(o));
    } else if (o instanceof PDFArray) for (const x of o.asArray()) stack.push(x);
    else if (o instanceof PDFDict) for (const x of o.values()) stack.push(x);
    else if (o instanceof PDFStream) stack.push(o.dict);
  }
}

function collectRefs(obj: PDFObject | undefined, into: Set<string>) {
  if (obj instanceof PDFRef) into.add(obj.toString());
  else if (obj instanceof PDFArray) obj.asArray().forEach((x) => collectRefs(x, into));
  else if (obj instanceof PDFDict) obj.values().forEach((x) => collectRefs(x, into));
  else if (obj instanceof PDFStream) collectRefs(obj.dict, into);
}

/**
 * Delete objects (old content streams, removed pictures) that nothing references any more. Anything shared with
 * another page or a Form XObject stays, because something still points at it.
 */
export function dropOrphans(doc: PDFDocument, candidates: PDFRef[]) {
  if (!candidates.length) return;
  const ctx = doc.context;
  const drop = new Set(candidates.map(String));
  // a candidate that turns out to be in use also keeps what it points at, so repeat until the set is stable
  for (let size = -1; size !== drop.size; ) {
    size = drop.size;
    const used = new Set<string>();
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) if (!drop.has(ref.toString())) collectRefs(obj, used);
    collectRefs(ctx.trailerInfo.Root, used);
    collectRefs(ctx.trailerInfo.Info, used);
    for (const ref of used) drop.delete(ref);
  }
  for (const ref of candidates) if (drop.has(ref.toString())) ctx.delete(ref);
}

function resources(doc: PDFDocument, pageIndex: number, kind: string): PDFDict {
  const ctx = doc.context;
  const node = doc.getPage(pageIndex).node;
  let res = node.Resources();
  if (!res) { res = ctx.obj({}); node.set(PDFName.of('Resources'), res); }
  let sub = res.get(PDFName.of(kind));
  if (sub instanceof PDFRef) sub = ctx.lookup(sub);
  if (!(sub instanceof PDFDict)) { sub = ctx.obj({}); res.set(PDFName.of(kind), sub); }
  return sub as PDFDict;
}

const freshKey = (dict: PDFDict, prefix: string) => {
  let n = 1;
  while (dict.get(PDFName.of(`${prefix}${n}`)) || dict.get(PDFName.of(`${prefix}${n}r`))) n++;
  return `${prefix}${n}`;
};

/** ExtGState pair for an opacity change: `<key>` sets it, `<key>r` restores the original. */
function addExtGState(doc: PDFDocument, pageIndex: number, alpha: number, original: number): string {
  const dict = resources(doc, pageIndex, 'ExtGState');
  const key = freshKey(dict, 'IGA');
  dict.set(PDFName.of(key), doc.context.obj({ Type: 'ExtGState', ca: Math.max(0, Math.min(1, alpha)) }));
  dict.set(PDFName.of(`${key}r`), doc.context.obj({ Type: 'ExtGState', ca: original }));
  return key;
}

/** Register a font dictionary on a page's /Resources /Font under a fresh key (or its existing key). */
export function addPageFont(doc: PDFDocument, pageIndex: number, fontRef: PDFRef, prefix = 'IGF'): string {
  const dict = resources(doc, pageIndex, 'Font');
  for (const [k, v] of dict.entries()) if (v instanceof PDFRef && v.toString() === fontRef.toString()) return k.decodeText();
  const key = freshKey(dict, prefix);
  dict.set(PDFName.of(key), fontRef);
  return key;
}

/** Analyse every page of `bytes` and apply `edits` (keyed by item id); returns the new PDF and per-edit outcomes. */
export async function applyTextEdits(
  doc: PDFDocument,
  edits: Map<string, ItemEdit>,
  fontFor?: (page: number, item: TextRunItem, missing: string[]) => ReplacementFont | null,
  probes?: FontProbes,
): Promise<EditOutcome[]> {
  const byPage = new Map<number, Map<string, ItemEdit>>();
  for (const [id, e] of edits) {
    const page = Number(/^p(\d+)-/.exec(id)?.[1] ?? 0);
    if (!page) continue;
    byPage.set(page, (byPage.get(page) ?? new Map()).set(id, e));
  }
  const cache = new Map<string, PdfFontModel>();
  const outcomes: EditOutcome[] = [];
  const orphans: PDFRef[] = [];
  for (const [page, list] of byPage) {
    if (page > doc.getPageCount()) continue;
    const analysis = analyzePageText(doc, page - 1, cache, probes);
    outcomes.push(...rewritePageText(doc, analysis, list, fontFor && ((item, missing) => fontFor(page, item, missing)), orphans));
  }
  dropOrphans(doc, orphans);
  return outcomes;
}

/** Map pdf.js font ids (loadedName) to our font ids by where their text items start on the page. */
export function matchPdfjsFonts(analysis: PageTextAnalysis, items: { fontName: string; transform: number[] }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const it of items) {
    if (out.has(it.fontName)) continue;
    const [x, y] = [it.transform[4], it.transform[5]];
    const hit = analysis.glyphOrigins.find(([gx, gy]) => Math.abs(gx - x) < 0.5 && Math.abs(gy - y) < 0.5);
    if (hit) out.set(it.fontName, hit[2]);
  }
  return out;
}
