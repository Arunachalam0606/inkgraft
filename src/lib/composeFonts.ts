// Fonts for the PDF composer: every character is drawn from the Noto Sans file that holds it (per-script packages, listed
// in /vendor/fonts/noto/manifest.json by scripts/vendor.mjs), so mixed Tamil + English + Arabic text just works. Also the
// bidi reordering of words in a line. Pure TS apart from the pdf-lib embedding in loadBank.
import type { PDFDocument, PDFFont } from '@cantoo/pdf-lib';
import { RTL_SCRIPTS, scriptOf, scriptRuns, type ScriptOrCommon } from './script.ts';
import { woffToSfnt } from './woff.ts';

export type Manifest = Record<string, { f: string; r: [number, number][] }[]>;

const FAMILY: Partial<Record<ScriptOrCommon, string>> = {
  Arabic: 'arabic', Hebrew: 'hebrew', Bengali: 'bengali', Tamil: 'tamil', Telugu: 'telugu', Kannada: 'kannada', Malayalam: 'malayalam',
  Gujarati: 'gujarati', Gurmukhi: 'gurmukhi', Oriya: 'oriya', Sinhala: 'sinhala', Thai: 'thai', Lao: 'lao', Khmer: 'khmer', Myanmar: 'myanmar',
  Armenian: 'armenian', Georgian: 'georgian', Ethiopic: 'ethiopic', Hangul: 'kr', Han: 'sc', Hiragana: 'jp', Katakana: 'jp',
};

/** Font packages to try for a character of `script`, best first. Han is drawn with the Japanese face when the text has kana. */
export function families(script: ScriptOrCommon, ja = false): string[] {
  if (script === 'Han') return (ja ? ['jp', 'sc', 'kr'] : ['sc', 'jp', 'kr']).map((f) => `noto-sans-${f}`).concat('noto-sans'); // a face lacking a variant glyph hands over to the next
  const f = FAMILY[script];
  return f ? [`noto-sans-${f}`, 'noto-sans'] : ['noto-sans'];
}

/** Does the text contain kana (so its Han characters are Japanese)? */
export const hasKana = (text: string) => /[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);

export function pickFile(m: Manifest, fams: string[], cp: number): string | undefined {
  for (const fam of fams) for (const e of m[fam] ?? []) if (e.r.some(([lo, hi]) => cp >= lo && cp <= hi)) return e.f;
  return undefined;
}

export interface Piece { text: string; file: string; script: ScriptOrCommon }

/** Split text into pieces that each come from one font file. Characters no file holds get file '' (drawn as "?"). */
export function splitFaces(m: Manifest, text: string, ja = false): Piece[] {
  const out: Piece[] = [];
  for (const run of scriptRuns(text)) {
    const fams = families(run.script, ja);
    for (const ch of run.text) {
      const file = pickFile(m, fams, ch.codePointAt(0)!) ?? '';
      const last = out[out.length - 1];
      if (last && last.file === file && last.script === run.script) last.text += ch; else out.push({ text: ch, file, script: run.script });
    }
  }
  return out;
}

/** Base direction of a paragraph: the first strong letter decides. */
export function isRtlText(text: string): boolean {
  for (const ch of text) { const s = scriptOf(ch); if (s !== 'Common') return RTL_SCRIPTS.has(s); }
  return false;
}

export type Dir = 'L' | 'R' | 'N';
/** Direction of a word: its first letter's; digits and punctuation only ('N') follow their neighbours. */
export function wordDir(word: string): Dir {
  for (const ch of word) { const s = scriptOf(ch); if (s !== 'Common') return RTL_SCRIPTS.has(s) ? 'R' : 'L'; }
  return 'N';
}

/**
 * Visual (left-to-right on the page) order of the words of one line given in logical order. Neutral words join the
 * direction before them (the paragraph's at the start); consecutive same-direction words form a group; in an RTL
 * paragraph the groups run right to left, and inside an RTL group the words do as well. Numbers inside Arabic
 * therefore keep their own left-to-right order.
 */
export function visualOrder<T extends { dir: Dir }>(words: T[], rtl: boolean): T[] {
  const groups: { rtl: boolean; items: T[] }[] = [];
  let cur = rtl;
  for (const w of words) {
    if (w.dir !== 'N') cur = w.dir === 'R';
    const g = groups[groups.length - 1];
    if (g && g.rtl === cur) g.items.push(w); else groups.push({ rtl: cur, items: [w] });
  }
  return (rtl ? [...groups].reverse() : groups).flatMap((g) => (g.rtl ? [...g.items].reverse() : g.items));
}

export interface Bank {
  /** A face for Latin text, used for list markers and space widths. */
  latin: PDFFont;
  split(text: string): { text: string; font: PDFFont }[];
}

/**
 * Embed, from `load`, exactly the font files `text` needs and return a splitter. WOFF is unwrapped to sfnt first. Fonts are
 * subset by pdf-lib, so the PDF only carries the glyphs used. Throws if a file can't be loaded (callers fall back).
 */
export async function loadBank(doc: PDFDocument, text: string, m: Manifest, load: (file: string) => Promise<Uint8Array>): Promise<Bank> {
  const ja = hasKana(text);
  doc.registerFontkit((await import('@cantoo/fontkit')) as never);
  const latinFile = pickFile(m, ['noto-sans'], 0x41)!;
  const files = new Set([latinFile, ...splitFaces(m, text, ja).map((p) => p.file).filter(Boolean)]);
  const faces = new Map<string, PDFFont>();
  for (const f of files) faces.set(f, await doc.embedFont(await woffToSfnt(await load(f)), { subset: true }));
  const latin = faces.get(latinFile)!;
  return {
    latin,
    split: (t) => splitFaces(m, t, ja).map((p) => (p.file ? { text: p.text, font: faces.get(p.file) ?? latin } : { text: '?'.repeat([...p.text].length), font: latin })),
  };
}
