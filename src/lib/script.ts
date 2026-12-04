// Unicode script classification and per-run splitting. Mixed-script text is the normal case (Tamil with English names and
// numbers, Hindi + English, Arabic + French), so everything downstream (tokenizer, language detection, fonts, bidi) works
// on runs, never on whole documents. Pure TS, no DOM.

/** Scripts we route on, in lookup order (Han last: it is the biggest class). Names are Unicode Script property values. */
export const SCRIPTS = [
  'Latin', 'Cyrillic', 'Greek', 'Armenian', 'Georgian', 'Hebrew', 'Arabic', 'Syriac', 'Thaana', 'Nko',
  'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala',
  'Thai', 'Lao', 'Tibetan', 'Myanmar', 'Khmer', 'Ethiopic', 'Cherokee', 'Canadian_Aboriginal', 'Mongolian', 'Tifinagh',
  'Ol_Chiki', 'Hangul', 'Hiragana', 'Katakana', 'Bopomofo', 'Han',
] as const;
export type Script = (typeof SCRIPTS)[number];
/** `Common`: digits, punctuation, spaces, symbols — they belong to whatever run surrounds them. */
export type ScriptOrCommon = Script | 'Common';

const TESTS = SCRIPTS.map((s) => [s, new RegExp(`\\p{Script=${s}}`, 'u')] as const);
const cache = new Map<number, ScriptOrCommon>();

export function scriptOf(ch: string): ScriptOrCommon {
  const cp = ch.codePointAt(0)!;
  if (cp < 0x80) return /[A-Za-z]/.test(ch) ? 'Latin' : 'Common';
  let s = cache.get(cp);
  if (!s) {
    s = TESTS.find(([, re]) => re.test(ch))?.[0] ?? 'Common';
    if (cache.size < 50_000) cache.set(cp, s);
  }
  return s;
}

export const RTL_SCRIPTS: ReadonlySet<ScriptOrCommon> = new Set<ScriptOrCommon>(['Hebrew', 'Arabic', 'Syriac', 'Thaana', 'Nko']);
/** Scripts written without spaces between words: the tokenizer falls back to character bigrams. */
export const UNSPACED: ReadonlySet<ScriptOrCommon> = new Set<ScriptOrCommon>(['Han', 'Hiragana', 'Katakana', 'Bopomofo', 'Thai', 'Lao', 'Khmer', 'Myanmar', 'Tibetan']);
/** Japanese kana and Han share one font family and one tokenizer path. */
export const CJK: ReadonlySet<ScriptOrCommon> = new Set<ScriptOrCommon>(['Han', 'Hiragana', 'Katakana', 'Bopomofo']);

export interface Run { script: ScriptOrCommon; text: string; start: number }

/**
 * Split text into maximal same-script runs. Common characters (spaces, digits, punctuation) and combining marks join the
 * run before them, or the next run at the start of the text, so "சதுர அடி 9,500" stays one Tamil run. A run is
 * Common only if the whole text is.
 */
export function scriptRuns(text: string): Run[] {
  const runs: Run[] = [];
  let i = 0;
  for (const ch of text) {
    let s = scriptOf(ch);
    if (s === 'Common' && /\p{M}/u.test(ch) && runs.length) s = runs[runs.length - 1].script; // Inherited marks
    const last = runs[runs.length - 1];
    if (last && (s === 'Common' || s === last.script || (CJK.has(s) && CJK.has(last.script)))) last.text += ch;
    else if (last && last.script === 'Common') { last.script = s; last.text += ch; }
    else runs.push({ script: s, text: ch, start: i });
    i += ch.length;
  }
  return runs;
}

/** The script with the most letters in `text` (Common only when there are no letters). */
export function dominantScript(text: string): ScriptOrCommon {
  const count = new Map<ScriptOrCommon, number>();
  for (const ch of text) { const s = scriptOf(ch); if (s !== 'Common') count.set(s, (count.get(s) ?? 0) + 1); }
  let best: ScriptOrCommon = 'Common', n = 0;
  for (const [s, c] of count) if (c > n) { best = s; n = c; }
  return best;
}

// Vowel signs that are drawn to the left of their consonant: Devanagari, Bengali, Gujarati, Oriya, Tamil, Malayalam.
const PRE = 'िিেৈિେெ-ைെ-ൈ';
const CONS = '[क-हक़-य़ক-হড়-য়ક-હକ-ହக-ஹക-ഺ]';
// a consonant with its virama-joined cluster; Tamil shows its virama, so only the க்ஷ ligature joins there
const CLUSTER = `(?:க்ஷ|(?:${CONS}़?[्্્୍്])*${CONS}़?)`;
const STRAY = new RegExp(`(?:^|(?!${CONS}|़)[^])[${PRE}]`);
const MOVE = new RegExp(`([${PRE}])(${CLUSTER})`, 'g');

/**
 * Text read glyph by glyph from a PDF is in drawing order. Put left-side vowel signs back after their consonant.
 * Only applied when the string proves it is visual (a sign with no consonant before it), so logical text is untouched.
 * shortcut: no reph reordering, and a visual line whose every sign happens to follow a consonant is missed.
 */
export const toLogical = (s: string): string => (STRAY.test(s) ? s.replace(MOVE, '$2$1').normalize('NFC') : s);
