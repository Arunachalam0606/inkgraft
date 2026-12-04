// What to draw edited text with when the PDF's own font lacks a glyph. Tiers:
//   native    – every glyph is in the embedded font (no fallback needed)
//   lookalike – a new font keeping every original outline, with the missing glyphs taken from the closest
//               open donor font and reshaped to the original's measured metrics (glyphEngine.morphGlyph)
//   metric    – the font isn't embedded (standard 14 etc.): the metric-compatible open font (Arial → Arimo …)
//   open      – an open font the user picked (or the best match when the original can't be outlined, e.g. Type3)
// Pure: no DOM. Font files come through `FontSource.loadFile` (fetch in the browser, fs in tests).
import { PDFDocument, PDFRef } from '@cantoo/pdf-lib';
import type { Font as FkFont } from '@cantoo/fontkit';

import { buildCff, glyphName, measureMetrics, morphGlyph, outlineFromPath, shapeSimilarity, widthRatio, type FontMetrics, type Outline } from './glyphEngine.ts';
import { OPEN_FONTS, bestStyle, fontFileNames, metricCompatible, sameFamily, type FontCategory, type FontStyleKey, type OpenFont } from './openFonts.ts';
import { latin1 } from './pdfContent.ts';
import type { FontGlyph, FontProgramProbe, PdfFontModel } from './pdfFonts.ts';
import {
  addPageFont, analyzePageText, dropOrphans, missingGlyphs, needsShaping, rewritePageText,
  type EditOutcome, type FontProbes, type ItemEdit, type PageTextAnalysis, type ReplacementFont,
} from './pdfTextEdit.ts';

/** pdf.js's converted font program for a PDF font (with `fontExtraProperties`), and its charcode → glyph map. */
export interface ProgramData {
  data: Uint8Array;
  toFontChar?: Map<number, number>;
}

export type FontChoice = NonNullable<ItemEdit['font']>;
export type Tier = 'native' | 'lookalike' | 'metric' | 'open';

export interface FontSource {
  /** converted programs by font id (see matchPdfjsFonts) */
  programs?: Map<string, ProgramData>;
  loadFile(file: string): Promise<Uint8Array>;
}

type Lookup = (ch: string) => Outline | null;

const fontkit = () => import('@cantoo/fontkit');
const faceCache = new Map<string, Promise<FkFont | null>>();

async function face(src: FontSource, file: string): Promise<FkFont | null> {
  if (!faceCache.has(file)) {
    faceCache.set(file, (async () => {
      try {
        const { create } = await fontkit();
        return create(await src.loadFile(file)) as FkFont;
      } catch {
        return null;
      }
    })());
  }
  return faceCache.get(file)!;
}

const outlineOf = (f: FkFont, cp: number): Outline | null => {
  const g = f.glyphForCodePoint(cp);
  if (!g || !g.id) return null;
  const k = 1000 / f.unitsPerEm;
  return outlineFromPath(g.path.commands, k, g.advanceWidth * k);
};

const openFaces = async (src: FontSource, font: OpenFont, style: FontStyleKey) =>
  (await Promise.all(fontFileNames(font, style).map((f) => face(src, f)))).filter((f): f is FkFont => !!f);

/** Glyph lookup over an open font's subset files (Latin, Latin Extended, its script). */
export async function openFontLookup(src: FontSource, font: OpenFont, style: FontStyleKey): Promise<Lookup> {
  const faces = await openFaces(src, font, style);
  const cache = new Map<string, Outline | null>();
  return (ch) => {
    if (!cache.has(ch)) {
      const cp = ch.codePointAt(0)!;
      cache.set(ch, faces.map((f) => outlineOf(f, cp)).find((o) => o) ?? null);
    }
    return cache.get(ch)!;
  };
}

export interface OriginalGlyph { code: number; outline: Outline }

/** Outlines of every glyph the PDF font maps to Unicode, read from pdf.js's converted program. */
export async function originalGlyphs(model: PdfFontModel, prog: ProgramData): Promise<Map<string, OriginalGlyph>> {
  const out = new Map<string, OriginalGlyph>();
  let f: FkFont;
  try {
    const { create } = await fontkit();
    f = create(prog.data) as FkFont;
  } catch {
    return out;
  }
  const k = 1000 / f.unitsPerEm;
  for (const g of model.codes()) {
    if (!g.unicode || out.has(g.unicode)) continue;
    const fc = prog.toFontChar?.get(g.code) ?? g.unicode.codePointAt(0)!;
    const glyph = f.glyphForCodePoint(fc);
    if (!glyph || !glyph.id || (!glyph.path.commands.length && g.unicode.trim())) continue;
    out.set(g.unicode, { code: g.code, outline: outlineFromPath(glyph.path.commands, k, g.width) });
  }
  return out;
}

/** "Does the embedded program really have a glyph for this code?", from the converted program. */
export async function programProbe(prog: ProgramData): Promise<FontProgramProbe | undefined> {
  if (!prog.toFontChar) return undefined;
  try {
    const { create } = await fontkit();
    const f = create(prog.data) as FkFont;
    return {
      has: (code) => {
        const fc = prog.toFontChar!.get(code);
        if (fc === undefined) return undefined;
        const g = f.glyphForCodePoint(fc);
        return !!g && g.id !== 0 && g.path.commands.length > 0;
      },
    };
  } catch {
    return undefined;
  }
}

/**
 * Metrics of the original and a donor measured on the *same* glyphs (what the subset has), so the morph
 * compares like with like; anything the subset can't show falls back to the donor's full measurement.
 */
function measurePair(orig: Lookup, donor: Lookup): { to: FontMetrics; from: FontMetrics } {
  const to = measureMetrics(orig);
  const same = measureMetrics((ch) => (orig(ch) ? donor(ch) : null));
  const full = measureMetrics(donor);
  const from = { ...full, ...Object.fromEntries(Object.entries(same).filter(([, v]) => v !== undefined)) } as FontMetrics;
  return { to, from };
}

const categoryOf = (m: PdfFontModel): FontCategory => (m.mono ? 'mono' : m.serif ? 'serif' : 'sans');

export interface RankedFont {
  font: OpenFont;
  match: number;
  /** has a glyph for every character of the text being typed */
  covers: boolean;
}

/**
 * Every bundled open font, best match first: fonts that can draw the text, then same family, metric-compatible
 * and measured similarity. Fonts made for the text's script (e.g. Noto Sans Tamil) lead when it needs them.
 */
export async function rankOpenFonts(model: PdfFontModel, original: Lookup | null, src: FontSource, text = ''): Promise<RankedFont[]> {
  const chars = [...new Set(text)].filter((c) => c.trim());
  const ranked = await Promise.all(OPEN_FONTS.map(async (font) => {
    const lookup = await openFontLookup(src, font, bestStyle(font, model.bold, model.italic));
    const covers = chars.every((c) => !!lookup(c));
    const { to: target, from: m } = original ? measurePair(original, lookup) : { to: undefined, from: measureMetrics(lookup) };
    const cat = font.category === categoryOf(model) ? 1 : font.category === 'handwriting' ? 0.35 : 0.7;
    const alias = !!font.metricAliases?.test(model.baseFont);
    let score = cat * (alias ? 0.97 : 0.8);
    if (target?.cap && m.cap && original) {
      // weighted mean of log-differences over the metrics both fonts expose
      const terms: [number, number | undefined, number | undefined][] = [
        [3, target.xh && target.xh / target.cap, m.xh && m.xh / m.cap],
        [3, target.stem && target.stem / target.cap, m.stem && m.stem / m.cap],
        [1.5, target.hstem && target.stem && target.hstem / target.stem, m.hstem && m.stem && m.hstem / m.stem],
      ];
      const ratio = widthRatio(original, lookup);
      let sum = 2 * Math.abs(Math.log(ratio)) + 2 * Math.abs(target.slant - m.slant);
      let weight = 4;
      for (const [w, a, b] of terms) if (a && b) { sum += w * Math.abs(Math.log(a / b)); weight += w; }
      const shape = shapeSimilarity(original, lookup, ratio);
      score = cat * (0.55 * shape + 0.45 * Math.exp((-6 * sum) / weight));
      if (alias) score = Math.max(score, 0.9);
    }
    if (sameFamily(model.baseFont) === font) score = 0.99;
    if (font.script && chars.some((c) => font.script!.test(c))) score = Math.max(score, 0.95);
    if (!covers) score = Math.min(score, 0.2);
    return { font, match: Math.round(score * 100), covers };
  }));
  return ranked.sort((a, b) => Number(b.covers) - Number(a.covers) || b.match - a.match);
}

export interface Lookalike {
  donor: OpenFont;
  match: number;
  originals: Map<string, OriginalGlyph>;
  /** original outline when the font has it, else the morphed donor glyph */
  glyph(ch: string): Outline | null;
  target: FontMetrics;
}

/** Everything needed to draw (and preview) a look-alike of an embedded font, or null if it can't be outlined. */
export async function prepareLookalike(model: PdfFontModel, prog: ProgramData, src: FontSource, text = ''): Promise<Lookalike | null> {
  // one glyph per character can't render text that needs shaping; that goes to a real shaping font instead
  if (model.subtype === 'Type3' || [...text].some(needsShaping)) return null;
  const originals = await originalGlyphs(model, prog);
  if ([...originals.keys()].filter((u) => u.trim()).length < 2) return null;
  const orig: Lookup = (ch) => originals.get(ch)?.outline ?? null;
  const ranked = (await rankOpenFonts(model, orig, src, text)).filter((r) => r.font.category !== 'handwriting');
  if (!ranked[0].covers) return null; // no donor can draw the typed characters
  const { font: donor, match } = ranked[0];
  const donorGlyph = await openFontLookup(src, donor, bestStyle(donor, model.bold, model.italic));
  const { from, to: target } = measurePair(orig, donorGlyph);
  const hScale = widthRatio(orig, donorGlyph);
  const cache = new Map<string, Outline | null>();
  return {
    donor, match, originals, target,
    glyph: (ch) => {
      const own = originals.get(ch)?.outline;
      if (own) return own;
      if (!cache.has(ch)) {
        const d = donorGlyph(ch);
        cache.set(ch, d ? morphGlyph(d, from, target, hScale, ch !== ch.toLowerCase() || /\d/.test(ch)) : null);
      }
      return cache.get(ch)!;
    },
  };
}

interface BuiltFont {
  ref: PDFRef;
  codes: Map<string, { code: number; width: number }>;
  shape?: (text: string) => FontGlyph[] | null;
  sameMetrics: boolean;
  tier: Tier;
  /** what the run is drawn with, for the UI ("Calibri Bold (look-alike from Carlito)") */
  label: string;
}

const randomTag = () => Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');

function toUnicodeCMap(entries: [number, string][]): Uint8Array {
  const hex = (s: string) => [...s].flatMap((c) => {
    const cp = c.codePointAt(0)!;
    if (cp <= 0xffff) return [cp];
    const v = cp - 0x10000;
    return [0xd800 + (v >> 10), 0xdc00 + (v & 0x3ff)];
  }).map((u) => u.toString(16).padStart(4, '0')).join('');
  const blocks: string[] = [];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    blocks.push(`${chunk.length} beginbfchar\n${chunk.map(([c, u]) => `<${c.toString(16).padStart(2, '0')}> <${hex(u)}>`).join('\n')}\nendbfchar`);
  }
  return latin1(
    '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
    `/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n${blocks.join('\n')}\n` +
    'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n',
  );
}

/** Embed a simple Type1C font (≤ 255 glyphs) and return its ref and Unicode → code/width map. */
function embedType1C(
  doc: PDFDocument,
  baseFont: string,
  glyphs: { unicode: string; outline: Outline; code?: number; key?: string }[],
  info: { flags: number; italicAngle: number; ascent: number; descent: number; capHeight: number; stemV: number },
  avoid32: boolean,
): Pick<BuiltFont, 'ref' | 'codes'> {
  const used = new Set<number>();
  const assigned: { unicode: string; outline: Outline; code: number; name: string; key?: string }[] = [];
  const names = new Set<string>();
  const nextFree = (() => { let c = 33; return () => { while (used.has(c) || (avoid32 && c === 32)) c++; return c; }; })();
  const sorted = [...glyphs].sort((a, b) => (a.code === undefined ? 1 : 0) - (b.code === undefined ? 1 : 0));
  for (const g of sorted) {
    let code = g.code !== undefined && g.code > 0 && g.code < 256 && !used.has(g.code) ? g.code : g.unicode === ' ' && !avoid32 && !used.has(32) ? 32 : nextFree();
    if (code > 255) break;
    if (avoid32 && code === 32) code = nextFree();
    used.add(code);
    let name = g.key ? `g${g.key.replace(/\W/g, '_')}` : glyphName(g.unicode);
    while (names.has(name)) name += '.alt';
    names.add(name);
    assigned.push({ ...g, code, name });
  }
  assigned.sort((a, b) => a.code - b.code);
  const ctx = doc.context;
  const cff = buildCff(baseFont, assigned.map((g) => ({ name: g.name, outline: g.outline })));
  const first = assigned[0]?.code ?? 0;
  const last = assigned[assigned.length - 1]?.code ?? 0;
  const widths = Array.from({ length: last - first + 1 }, (_, i) => Math.round(assigned.find((g) => g.code === first + i)?.outline.adv ?? 0));
  const differences: (number | string)[] = [];
  assigned.forEach((g, i) => { if (i === 0 || assigned[i - 1].code !== g.code - 1) differences.push(g.code); differences.push(g.name); });
  const fontFile = ctx.register(ctx.flateStream(cff, { Subtype: 'Type1C' }));
  const bboxes = assigned.flatMap((g) => g.outline.cmds.flatMap((c) => (c[0] === 'Z' ? [] : c.slice(1))) as number[]);
  const xs = bboxes.filter((_, i) => i % 2 === 0), ys = bboxes.filter((_, i) => i % 2 === 1);
  const fontBBox = xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round) : [0, 0, 0, 0];
  const ref = ctx.register(ctx.obj({
    Type: 'Font', Subtype: 'Type1', BaseFont: baseFont, FirstChar: first, LastChar: last, Widths: widths,
    Encoding: { Type: 'Encoding', Differences: differences },
    FontDescriptor: ctx.register(ctx.obj({
      Type: 'FontDescriptor', FontName: baseFont, Flags: info.flags, FontBBox: fontBBox, ItalicAngle: info.italicAngle,
      Ascent: Math.round(info.ascent), Descent: Math.round(info.descent), CapHeight: Math.round(info.capHeight),
      StemV: Math.round(info.stemV), FontFile3: fontFile,
    })),
    ToUnicode: ctx.register(ctx.stream(toUnicodeCMap(assigned.filter((g) => g.unicode).map((g) => [g.code, g.unicode])))),
  }));
  return { ref, codes: new Map(assigned.map((g) => [g.key ?? g.unicode, { code: g.code, width: g.outline.adv }])) };
}

const flagsFor = (m: PdfFontModel) => 4 | (m.serif ? 2 : 0) | (m.mono ? 1 : 0) | (m.italic ? 64 : 0);

/** The look-alike font for `model` covering `chars` (original glyphs kept, missing ones synthesised). */
async function buildLookalike(doc: PDFDocument, model: PdfFontModel, la: Lookalike, chars: Set<string>): Promise<BuiltFont | null> {
  const needed = [...chars].filter((c) => !la.originals.has(c));
  if (needed.some((c) => c.trim() && !la.glyph(c))) return null;
  const all = [...la.originals.entries()];
  // keep every original glyph when it fits in one simple font, else the ones this edit uses
  const keep = all.length + needed.length <= 250 ? all : all.filter(([u]) => chars.has(u));
  const glyphs = [
    ...keep.map(([unicode, g]) => ({ unicode, outline: g.outline, code: model.twoByte ? undefined : g.code })),
    ...needed.map((unicode) => ({ unicode, outline: la.glyph(unicode) ?? { cmds: [], adv: (la.originals.get(' ')?.outline.adv ?? 250) } })),
  ];
  const name = `${randomTag()}+${model.baseFont.replace(/^[A-Z]{6}\+/, '')}`;
  const t = la.target;
  const built = embedType1C(doc, name, glyphs, {
    flags: flagsFor(model), italicAngle: model.italicAngle, ascent: model.ascent, descent: model.descent,
    capHeight: t.cap ?? model.capHeight, stemV: t.stem ?? 80,
  }, model.twoByte);
  return { ...built, sameMetrics: true, tier: 'lookalike', label: `${model.displayName} (look-alike from ${la.donor.family})` };
}

/** Split text into runs per font file (marks stay with their base) and shape each with OpenType layout. */
function shapeWith(faces: FkFont[], text: string): { face: number; glyph: import('@cantoo/fontkit').Glyph; xAdvance: number; xOffset: number }[] | null {
  const out: { face: number; glyph: import('@cantoo/fontkit').Glyph; xAdvance: number; xOffset: number }[] = [];
  const runs: { face: number; text: string }[] = [];
  for (const ch of text) {
    const prev = runs[runs.length - 1];
    const fi = /\p{M}/u.test(ch) && prev ? prev.face : faces.findIndex((f) => f.hasGlyphForCodePoint(ch.codePointAt(0)!));
    if (fi < 0) return null;
    if (prev && prev.face === fi) prev.text += ch;
    else runs.push({ face: fi, text: ch });
  }
  for (const r of runs) {
    const res = faces[r.face].layout(r.text);
    res.glyphs.forEach((glyph, i) => {
      const pos = res.positions?.[i];
      out.push({ face: r.face, glyph, xAdvance: pos?.xAdvance ?? glyph.advanceWidth, xOffset: pos?.xOffset ?? 0 });
    });
  }
  return out.some((g) => g.glyph.id === 0) ? null : out;
}

/** An open font that shapes complex scripts: the glyphs OpenType layout picks for the edited texts. */
async function buildShaped(doc: PDFDocument, model: PdfFontModel, font: OpenFont, texts: string[], src: FontSource, tier: Tier): Promise<BuiltFont | null> {
  const style = bestStyle(font, model.bold, model.italic);
  const faces = await openFaces(src, font, style);
  const glyphs = new Map<string, { unicode: string; outline: Outline; key: string }>();
  for (const t of texts) {
    const run = shapeWith(faces, t);
    if (!run) return null;
    for (const g of run) {
      const key = `${g.face}_${g.glyph.id}`;
      const k = 1000 / faces[g.face].unitsPerEm;
      if (!glyphs.has(key)) glyphs.set(key, { key, unicode: String.fromCodePoint(...g.glyph.codePoints), outline: outlineFromPath(g.glyph.path.commands, k, g.glyph.advanceWidth * k) });
    }
  }
  const name = `${randomTag()}+${font.family.replace(/\s/g, '')}-${style[0].toUpperCase()}${style.slice(1)}`;
  const built = embedType1C(doc, name, [...glyphs.values()], {
    flags: 4 | (font.category === 'serif' ? 2 : 0), italicAngle: 0, ascent: 900, descent: -300, capHeight: 700, stemV: 80,
  }, model.twoByte);
  const shape = (text: string): FontGlyph[] | null => {
    const run = shapeWith(faces, text);
    if (!run) return null;
    const out: FontGlyph[] = [];
    for (const g of run) {
      const c = built.codes.get(`${g.face}_${g.glyph.id}`);
      if (!c) return null;
      const k = 1000 / faces[g.face].unitsPerEm;
      out.push({ bytes: Uint8Array.of(c.code), code: c.code, unicode: String.fromCodePoint(...g.glyph.codePoints), width: g.xAdvance * k, xOffset: g.xOffset * k });
    }
    return out;
  };
  return { ...built, shape, sameMetrics: false, tier, label: font.family };
}

/** An unmodified open font (subset to `chars`) as a replacement. */
async function buildOpen(doc: PDFDocument, model: PdfFontModel, font: OpenFont, chars: Set<string>, src: FontSource, tier: Tier, texts: string[] = []): Promise<BuiltFont | null> {
  if (texts.some((t) => [...t].some(needsShaping))) return buildShaped(doc, model, font, texts, src, tier);
  const style = bestStyle(font, model.bold, model.italic);
  const lookup = await openFontLookup(src, font, style);
  const glyphs = [...chars].map((unicode) => ({ unicode, outline: lookup(unicode) }));
  if (glyphs.some((g) => !g.outline && g.unicode.trim())) return null;
  const space = lookup(' ') ?? { cmds: [], adv: 250 };
  const m = measureMetrics(lookup);
  const name = `${randomTag()}+${font.family.replace(/\s/g, '')}-${style[0].toUpperCase()}${style.slice(1)}`;
  const built = embedType1C(doc, name, glyphs.map((g) => ({ unicode: g.unicode, outline: g.outline ?? space })), {
    flags: 4 | (font.category === 'serif' ? 2 : 0) | (font.category === 'mono' ? 1 : 0) | (style === 'italic' ? 64 : 0),
    italicAngle: style === 'italic' ? -10 : 0, ascent: m.asc ?? 750, descent: m.desc ?? -200, capHeight: m.cap ?? 700, stemV: m.stem ?? 80,
  }, model.twoByte);
  return { ...built, sameMetrics: false, tier, label: font.family };
}

const categoryDefault = (m: PdfFontModel) => OPEN_FONTS.find((f) => f.slug === (m.mono ? 'cousine' : m.serif ? 'tinos' : 'arimo'))!;

export interface FontPlan {
  /** 'none': no bundled font can draw every typed character, so nothing is offered */
  tier: Exclude<Tier, 'native'> | 'none';
  /** the open font the fallback is drawn with or built from (absent for tier 'none') */
  font?: OpenFont;
  match?: number;
  lookalike?: Lookalike;
}

const NONE: FontPlan = { tier: 'none' };

/** Whether an open font has a glyph for every visible character of `text`. */
async function coversText(src: FontSource, font: OpenFont, model: PdfFontModel, text: string): Promise<boolean> {
  const lookup = await openFontLookup(src, font, bestStyle(font, model.bold, model.italic));
  return [...text].every((c) => !c.trim() || !!lookup(c));
}

/** How a font's missing glyphs would be handled for a given choice (drives the consent dialog). */
export async function planFont(model: PdfFontModel, src: FontSource, choice: FontChoice = { kind: 'lookalike' }, text = ''): Promise<FontPlan> {
  if (choice.kind === 'open') {
    const font = OPEN_FONTS.find((f) => f.family === choice.family) ?? categoryDefault(model);
    return (await coversText(src, font, model, text)) ? { tier: 'open', font } : NONE;
  }
  const prog = src.programs?.get(model.id);
  const la = model.program && prog ? await prepareLookalike(model, prog, src, text) : null;
  if (la) return { tier: 'lookalike', font: la.donor, match: la.match, lookalike: la };
  const shaping = [...text].some(needsShaping);
  const metric = metricCompatible(model.baseFont) ?? categoryDefault(model);
  if (!model.program && !shaping && (await coversText(src, metric, model, text))) return { tier: 'metric', font: metric };
  const [best] = await rankOpenFonts(model, null, src, text);
  return best.covers ? { tier: 'open', font: best.font, match: best.match } : NONE;
}

export interface TieredOutcome extends EditOutcome {
  tier: Tier;
  /** font the run is drawn with */
  label: string;
}

export interface FallbackOptions {
  src: FontSource;
  /** per original font id: how to handle missing glyphs, or a font the user picked for its runs */
  choices?: Map<string, FontChoice>;
  probes?: FontProbes;
}

/**
 * Apply edits to `doc` (keyed by analyzePageText item ids), building replacement fonts by tier where the
 * original font can't draw the new text, or where the user picked an open font for it.
 */
export async function applyEditsWithFonts(doc: PDFDocument, edits: Map<string, ItemEdit>, opts: FallbackOptions): Promise<TieredOutcome[]> {
  const byPage = new Map<number, Map<string, ItemEdit>>();
  for (const [id, e] of edits) {
    const page = Number(/^p(\d+)-/.exec(id)?.[1] ?? 0);
    if (page && page <= doc.getPageCount()) byPage.set(page, (byPage.get(page) ?? new Map()).set(id, e));
  }
  const cache = new Map<string, PdfFontModel>();
  const analyses = new Map<number, PageTextAnalysis>();
  for (const page of byPage.keys()) analyses.set(page, analyzePageText(doc, page - 1, cache, opts.probes));

  // a line's own choice (ItemEdit.font) wins over the per-font choice; one replacement font per (font, choice)
  const choiceOf = (fontId: string, e: ItemEdit) => e.font ?? opts.choices?.get(fontId);
  const keyOf = (fontId: string, e: ItemEdit) => `${fontId}|${JSON.stringify(choiceOf(fontId, e) ?? null)}`;
  const needs = new Map<string, { model: PdfFontModel; chars: Set<string>; texts: string[]; choice?: FontChoice }>();
  for (const [page, list] of byPage) {
    const analysis = analyses.get(page)!;
    for (const [id, e] of list) {
      const item = analysis.items.find((it) => it.id === id);
      if (!item?.editable) continue;
      const text = e.text ?? item.text;
      const choice = choiceOf(item.fontId, e);
      const whole = choice?.kind === 'open' && !!choice.whole;
      if (!text || (!whole && !missingGlyphs(analysis, id, text).length)) continue;
      const key = keyOf(item.fontId, e);
      const need = needs.get(key) ?? { model: cache.get(item.fontId)!, chars: new Set<string>(), texts: [], choice };
      [...text].forEach((c) => need.chars.add(c));
      need.texts.push(text);
      needs.set(key, need);
    }
  }
  const built = new Map<string, BuiltFont>();
  for (const [key, { model, chars, texts, choice }] of needs) {
    const plan = await planFont(model, opts.src, choice, texts.join(''));
    if (!plan.font || plan.tier === 'none') continue;
    const font =
      (plan.lookalike && (await buildLookalike(doc, model, plan.lookalike, chars))) ||
      (await buildOpen(doc, model, plan.font, chars, opts.src, plan.tier === 'lookalike' ? 'open' : plan.tier, texts));
    if (font) built.set(key, font);
  }

  const outcomes: TieredOutcome[] = [];
  const orphans: PDFRef[] = [];
  for (const [page, list] of byPage) {
    const analysis = analyses.get(page)!;
    const res = rewritePageText(doc, analysis, list, (item, missing) => {
      const e = list.get(item.id) ?? {};
      const b = built.get(keyOf(item.fontId, e));
      const choice = choiceOf(item.fontId, e);
      const whole = choice?.kind === 'open' && !!choice.whole;
      if (!b || (!missing.length && !whole)) return null;
      return replacementFont(b, addPageFont(doc, page - 1, b.ref), whole || b.tier === 'lookalike' ? 'all' : 'missing');
    }, orphans);
    for (const o of res) {
      const item = analysis.items.find((it) => it.id === o.id)!;
      const b = built.get(keyOf(item.fontId, list.get(o.id) ?? {}));
      outcomes.push({ ...o, tier: o.result === 'replacement' && b ? b.tier : 'native', label: o.result === 'replacement' && b ? b.label : item.fontName });
    }
  }
  dropOrphans(doc, orphans);
  return outcomes;
}

function replacementFont(b: BuiltFont, key: string, scope: ReplacementFont['scope']): ReplacementFont {
  return {
    key,
    scope,
    twoByte: false,
    sameMetrics: b.sameMetrics,
    shape: b.shape,
    encode: (text) => [...text].map((ch): FontGlyph | null => {
      const g = b.codes.get(ch);
      return g ? { bytes: Uint8Array.of(g.code), code: g.code, unicode: ch, width: g.width } : null;
    }),
  };
}
