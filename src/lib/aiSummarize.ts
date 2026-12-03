// On-device extractive summarizer: sentence splitting, TF-IDF + TextRank, position bias. Pure TS, no DOM.
import { scriptRuns, UNSPACED } from './script.ts';

export type SummaryLength = 'short' | 'medium' | 'long';

const STOP = new Set(('a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its may more most no not of on or our she should so some such than that the their them then there these they this those to too was we were what when where which while who will with would you your also about after all any because before between both each few other over said same still under up very just only own out off once here again further being during above below down against am us him my me ours theirs yours').split(' '));

/** Keep this lazy on purpose: a light plural/-ing/-ed stripper, good enough for ranking, never shown to users. */
export function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('es') && /(s|x|z|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Units and currency written many ways in real documents ("sq. ft.", "sqft", "square feet", "sft") fold to one token. */
const UNITS: [RegExp, string][] = [
  [/(?<![\p{L}\p{N}])(?:sq(?:uare)?\.?\s*(?:ft|feet|foot)\.?|sft|ft2)(?![\p{L}])/gu, ' sqft '],
  [/(?<![\p{L}\p{N}])(?:sq(?:uare)?\.?\s*(?:mtrs?|mts?|m|metres?|meters?)\.?|sqm|m2)(?![\p{L}\p{N}])/gu, ' sqm '],
  [/(?<![\p{L}\p{N}])(?:sq(?:uare)?\.?\s*(?:yds?|yards?)\.?|sqyds?)(?![\p{L}])/gu, ' sqyd '],
  [/(?<![\p{L}\p{N}])(?:kms?|kilomet(?:er|re)s?)(?![\p{L}])/gu, ' km '],
  [/(?<![\p{L}\p{N}])(?:lakhs?|lacs?)(?![\p{L}])/gu, ' lakh '],
  [/(?<![\p{L}\p{N}])(?:crores?|cr\.?)(?![\p{L}])/gu, ' crore '],
  [/₹|(?<![\p{L}\p{N}])(?:rs\.?|inr)(?![\p{L}])/gu, ' inr '],
  [/\$|(?<![\p{L}\p{N}])usd(?![\p{L}])/gu, ' usd '], [/€/g, ' eur '], [/£/g, ' gbp '],
  [/%|(?<![\p{L}\p{N}])per\s?cent(?![\p{L}])/gu, ' percent '],
];
export const foldUnits = (lower: string) => UNITS.reduce((t, [re, to]) => t.replace(re, to), lower);

/** A number ("1,200", "12.5", "9:30", "2024-25") or a run of letters, marks and digits in any script. */
const WORD = /\p{N}+(?:[.,:/-]\p{N}+)*(?![\p{L}\p{M}])|[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)?/gu;

/**
 * Lower-cased search terms for any script. Words split where the script changes ("iPhoneகள்" -> "iphone", "கள்");
 * numbers keep their decimals and drop thousands separators; Latin words lose stop words and get a light stem;
 * scripts written without spaces (Chinese, Japanese, Thai…) become overlapping character bigrams.
 */
export function tokenize(text: string): string[] {
  const out: string[] = [];
  for (const m of foldUnits(text.normalize('NFKC').toLowerCase()).matchAll(WORD)) {
    if (/^\p{N}/u.test(m[0]) && !/[\p{L}\p{M}]/u.test(m[0])) { out.push(m[0].replace(/,(?=\d{2,3}\b)/g, '').replace(/\.0+$/, '')); continue; }
    for (const run of scriptRuns(m[0])) {
      const w = run.text.replace(/['’]s$/, '');
      if (UNSPACED.has(run.script)) {
        const chars = [...w];
        if (chars.length === 1) out.push(w);
        for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
      } else if (run.script === 'Latin' || run.script === 'Common') {
        if (w.length < 2 || STOP.has(w)) continue;
        out.push(stem(w));
      } else out.push(w);
    }
  }
  return out;
}

const ABBREVIATION = /(?:^|[\s(])(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|fig|figs|inc|ltd|corp|e\.g|i\.e|cf|al|approx|dept|est|vol|pp|ref)\.$/i;
const INITIAL = /(?:^|[\s(])\p{Lu}\.$/u;

/** A short line with no closing punctuation followed by a capital: a heading, so it must not glue onto the next sentence. */
const headingLike = (line: string) => line.length <= 60 && !/[.!?:;,]$/.test(line);

/** Split prose (as pdf.js gives it, with hard line wraps) into sentences. Blank lines and headings are boundaries. */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  const paragraphs = text.replace(/\r/g, '').replace(/(\p{L})-\n(\p{Ll})/gu, '$1$2').split(/\n\s*\n/);
  for (const para of paragraphs) {
    const blocks: string[] = [];
    let cur = '', prev = '';
    for (const raw of para.split('\n')) {
      const line = raw.replace(/\s+/g, ' ').trim();
      if (!line) continue;
      if (cur && headingLike(prev) && /^[\p{Lu}\p{N}]/u.test(line)) { blocks.push(cur); cur = ''; }
      cur += (cur ? ' ' : '') + line;
      prev = line;
    }
    if (cur) blocks.push(cur);
    for (const block of blocks) {
      // Latin needs a capital after the stop ("e.g. this" is not a boundary); caseless scripts (\p{Lo}) accept any letter.
      // Danda, Arabic and CJK full stops end a sentence on their own.
      const re = /[.!?…؟]+["'”’)\]]*\s+(?=["'“‘(\[]?[\p{Lu}\p{N}\p{Lo}])|[।॥。！？]+["'”’)\]]*\s*/gu;
      let start = 0;
      for (let m = re.exec(block); m; m = re.exec(block)) {
        const end = m.index + m[0].length;
        const piece = block.slice(start, end).trim();
        const bare = piece.replace(/["'”’)\]]+$/, '');
        if (ABBREVIATION.test(bare) || INITIAL.test(bare)) continue; // "Dr. Smith", "e.g. this", "J. R. R." stay together
        out.push(piece);
        start = end;
      }
      const tail = block.slice(start).trim();
      if (tail) out.push(tail);
    }
  }
  return out;
}

type Vec = Map<string, number>;

function tfidfVectors(sentences: string[]): Vec[] {
  const tokens = sentences.map(tokenize);
  const df = new Map<string, number>();
  for (const t of tokens) for (const w of new Set(t)) df.set(w, (df.get(w) ?? 0) + 1);
  const n = sentences.length;
  return tokens.map((t) => {
    const v: Vec = new Map();
    for (const w of t) v.set(w, (v.get(w) ?? 0) + 1);
    let norm = 0;
    for (const [w, tf] of v) { const x = (1 + Math.log(tf)) * Math.log(1 + n / df.get(w)!); v.set(w, x); norm += x * x; }
    norm = Math.sqrt(norm) || 1;
    for (const [w, x] of v) v.set(w, x / norm);
    return v;
  });
}

function cosine(a: Vec, b: Vec): number {
  if (a.size > b.size) [a, b] = [b, a];
  let s = 0;
  for (const [w, x] of a) { const y = b.get(w); if (y) s += x * y; }
  return s;
}

/** Sentences scored for importance, 0..1: TextRank over TF-IDF cosine similarity blended with a centroid-similarity score and a position prior. */
export function scoreSentences(sentences: string[]): { scores: number[]; vectors: Vec[] } {
  const n = sentences.length;
  const vectors = tfidfVectors(sentences);
  if (n === 1) return { scores: [1], vectors };
  const sim: Float64Array[] = Array.from({ length: n }, () => new Float64Array(n));
  const rowSum = new Float64Array(n);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const c = cosine(vectors[i], vectors[j]);
    sim[i][j] = sim[j][i] = c; rowSum[i] += c; rowSum[j] += c;
  }
  const d = 0.85;
  let rank = new Float64Array(n).fill(1 / n);
  for (let it = 0; it < 40; it++) {
    const next = new Float64Array(n).fill((1 - d) / n);
    for (let j = 0; j < n; j++) {
      if (!rowSum[j]) continue;
      const share = (d * rank[j]) / rowSum[j];
      for (let i = 0; i < n; i++) next[i] += share * sim[j][i];
    }
    rank = next;
  }
  const max = Math.max(...rank) || 1;
  // TextRank alone lets a tight off-topic pair (two sentences about one dog) vote each other up; closeness to the document centroid keeps it on topic.
  const centroid: Vec = new Map();
  for (const v of vectors) for (const [w, x] of v) centroid.set(w, (centroid.get(w) ?? 0) + x);
  const central = vectors.map((v) => cosine(v, centroid));
  const cMax = Math.max(...central) || 1;
  const scores = Array.from(rank, (r, i) => {
    const words = sentences[i].split(/\s+/).length;
    const position = 1 - 0.6 * (i / (n - 1));                   // lead sentences usually carry the topic
    const lengthFit = words > 60 ? 0.8 : words < 6 ? 0.6 : 1;   // run-ons and fragments make poor summary lines
    return (0.4 * (r / max) + 0.4 * (central[i] / cMax) + 0.2 * position) * lengthFit;
  });
  return { scores, vectors };
}

const LENGTHS: Record<SummaryLength, { ratio: number; min: number; max: number }> = {
  short: { ratio: 0.04, min: 3, max: 4 },
  medium: { ratio: 0.08, min: 5, max: 8 },
  long: { ratio: 0.15, min: 8, max: 16 },
};

/** How many sentences a summary of `n` source sentences should have. */
export const targetCount = (n: number, length: SummaryLength) => {
  const l = LENGTHS[length];
  return Math.min(n, Math.max(l.min, Math.min(l.max, Math.round(n * l.ratio))));
};

/** Indices (ascending, i.e. original order) of the `k` best sentences, skipping near-duplicates. */
export function pickIndices(sentences: string[], k: number): number[] {
  if (k >= sentences.length) return sentences.map((_, i) => i);
  const { scores, vectors } = scoreSentences(sentences);
  const order = scores.map((s, i) => [s, i] as const).sort((a, b) => b[0] - a[0]).map(([, i]) => i);
  const chosen: number[] = [];
  for (const i of order) {
    if (chosen.length >= k) break;
    if (chosen.some((c) => cosine(vectors[i], vectors[c]) > 0.6)) continue;
    chosen.push(i);
  }
  for (const i of order) { if (chosen.length >= k) break; if (!chosen.includes(i)) chosen.push(i); } // top up if dedupe was too strict
  return chosen.sort((a, b) => a - b);
}

/** Past this many sentences the O(n²) similarity step is split into chunks (map), then re-ranked together (reduce). */
export const CHUNK_SENTENCES = 250;

export interface ExtractiveSummary {
  /** Chosen sentences in the order they appear in the document. */
  sentences: string[];
  totalSentences: number;
  /** Map-reduce chunks used (1 = the whole document was ranked at once). */
  chunks: number;
}

export function summarizeExtractive(text: string, length: SummaryLength): ExtractiveSummary {
  const all = splitSentences(text);
  const real = all.filter((s) => s.split(/\s+/).length >= 4); // drop headings, page numbers and stray fragments
  const pool = real.length ? real : all;
  const k = targetCount(pool.length, length);
  if (pool.length <= CHUNK_SENTENCES) return { sentences: pickIndices(pool, k).map((i) => pool[i]), totalSentences: pool.length, chunks: 1 };

  const chunks = Math.ceil(pool.length / CHUNK_SENTENCES);
  const size = Math.ceil(pool.length / chunks);
  const perChunk = Math.max(3, Math.ceil((k * 2) / chunks));
  const candidates: string[] = [];
  for (let c = 0; c < chunks; c++) {
    const part = pool.slice(c * size, (c + 1) * size);
    for (const i of pickIndices(part, perChunk)) candidates.push(part[i]);
  }
  return { sentences: pickIndices(candidates, k).map((i) => candidates[i]), totalSentences: pool.length, chunks };
}

/** Split text into pieces of at most `maxChars`, on sentence boundaries (very long sentences are cut hard). */
export function chunkText(text: string, maxChars: number): string[] {
  const out: string[] = [];
  let cur = '';
  const push = () => { if (cur) { out.push(cur); cur = ''; } };
  for (const s of splitSentences(text)) {
    for (let at = 0; at < s.length; at += maxChars) {
      const part = s.slice(at, at + maxChars);
      if (cur && cur.length + part.length + 1 > maxChars) push();
      cur += (cur ? ' ' : '') + part;
    }
  }
  push();
  return out;
}
