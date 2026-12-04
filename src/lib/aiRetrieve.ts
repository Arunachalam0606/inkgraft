// On-device retrieval for "Chat with PDF": page-aware passage chunking, BM25 ranking, highlighting, prompt building. Pure TS, no DOM.
import { splitSentences, tokenize } from './aiSummarize.ts';
import { dominantScript } from './script.ts';

export interface Passage {
  id: number;
  /** 1-based page number the passage came from. */
  page: number;
  text: string;
}

/** Group each page's sentences into passages of about `maxChars`; passages never cross a page, so every citation is exact. */
export function chunkPages(pages: { page: number; text: string }[], maxChars = 600): Passage[] {
  const out: Passage[] = [];
  for (const { page, text } of pages) {
    let cur = '';
    const push = () => { if (cur) { out.push({ id: out.length, page, text: cur }); cur = ''; } };
    for (const s of splitSentences(text)) {
      for (let at = 0; at < s.length; at += maxChars) { // a single enormous "sentence" (tables, OCR noise) is cut hard
        const part = s.slice(at, at + maxChars);
        if (cur && cur.length + part.length + 1 > maxChars) push();
        cur += (cur ? ' ' : '') + part;
      }
    }
    push();
  }
  return out;
}

export interface Bm25Index {
  passages: Passage[];
  /** term frequencies per passage */
  tf: Map<string, number>[];
  /** passages containing each term */
  df: Map<string, number>;
  lengths: number[];
  avgLen: number;
}

export function buildIndex(passages: Passage[]): Bm25Index {
  const df = new Map<string, number>();
  const lengths: number[] = [];
  const tf = passages.map((p) => {
    const terms = tokenize(p.text);
    lengths.push(terms.length);
    const m = new Map<string, number>();
    for (const t of terms) m.set(t, (m.get(t) ?? 0) + 1);
    for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    return m;
  });
  return { passages, tf, df, lengths, avgLen: lengths.reduce((a, b) => a + b, 0) / (lengths.length || 1) || 1 };
}

export interface Hit {
  passage: Passage;
  score: number;
}

/** Levenshtein distance, giving up (returning max + 1) once it must exceed `max`. */
export function editDistance(a: string, b: string, max = 1): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) { cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); best = Math.min(best, cur[j]); }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/**
 * Query terms with weights. A term the document never uses is matched, at a lower weight, to document terms one typo
 * away ("recieve" -> "receive") or sharing a long prefix ("subscript" -> "subscription"). Numbers are never fuzzed.
 */
export function queryTerms(index: Bm25Index, query: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of new Set(tokenize(query))) {
    if (index.df.has(t)) { out.set(t, 1); continue; }
    if ([...t].length < 4 || /\p{N}/u.test(t)) continue;
    for (const v of index.df.keys()) {
      if (/\p{N}/u.test(v) || [...v].length < 4) continue;
      const prefix = (v.startsWith(t) || t.startsWith(v)) && Math.min(v.length, t.length) >= 5 && Math.abs(v.length - t.length) <= 4;
      if (prefix || editDistance(t, v) <= 1) out.set(v, Math.max(out.get(v) ?? 0, 0.7));
    }
  }
  return out;
}

/** Okapi BM25 (k1 1.5, b 0.75). Passages sharing no term with the query are never returned, nor ones scoring under `minRatio` of the best. */
export function search(index: Bm25Index, query: string, k = 4, minRatio = 0.3): Hit[] {
  const terms = queryTerms(index, query);
  const N = index.passages.length;
  const hits: Hit[] = [];
  index.passages.forEach((passage, i) => {
    let score = 0;
    for (const [t, w] of terms) {
      const f = index.tf[i].get(t);
      if (!f) continue;
      const n = index.df.get(t)!;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += w * idf * ((f * 2.5) / (f + 1.5 * (0.25 + 0.75 * (index.lengths[i] / index.avgLen))));
    }
    if (score > 0) hits.push({ passage, score });
  });
  hits.sort((a, b) => b.score - a.score || a.passage.id - b.passage.id);
  return hits.filter((h) => h.score >= hits[0].score * minRatio).slice(0, k);
}

/**
 * Hybrid retrieval: reciprocal-rank fusion (k = 60) of the BM25 ranking and the cosine ranking of unit-length
 * embeddings. The cosine list keeps only passages within `band` of the best one, so an off-topic question doesn't
 * promote noise. `passageVecs[i]` belongs to `index.passages[i]`. Scores are fused ranks, not BM25 scores.
 */
export function hybridSearch(index: Bm25Index, query: string, qVec: number[], passageVecs: number[][], k = 4, band = 0.08): Hit[] {
  const sims = passageVecs.map((v) => v.reduce((s, x, i) => s + x * qVec[i], 0));
  const best = Math.max(...sims);
  const semantic = sims.map((s, i) => ({ i, s })).filter((x) => x.s >= best - band).sort((a, b) => b.s - a.s || a.i - b.i);
  const fused = new Map<number, number>();
  const add = (i: number, rank: number) => fused.set(i, (fused.get(i) ?? 0) + 1 / (60 + rank));
  search(index, query, index.passages.length).forEach((h, r) => add(h.passage.id, r));
  semantic.forEach((x, r) => add(x.i, r));
  return [...fused].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, k).map(([i, score]) => ({ passage: index.passages[i], score }));
}

/** Best cosine below this, with no shared words, means "not in this document". Calibrated with multilingual-e5-small on a sample report: unrelated questions score 0.74-0.84, answerable ones 0.85-0.89. */
export const OFF_TOPIC_FLOOR = 0.84;

/**
 * True when the question has no word in common with the document AND nothing is semantically close. Cross-script
 * questions (a Tamil question over an English PDF) score lower even when relevant, so they are never judged off-topic.
 */
export function isOffTopic(index: Bm25Index, query: string, qVec: number[], passageVecs: number[][], floor = OFF_TOPIC_FLOOR): boolean {
  if (search(index, query, 1).length) return false;
  if (dominantScript(query) !== dominantScript(index.passages.slice(0, 5).map((p) => p.text).join(' '))) return false;
  const best = Math.max(...passageVecs.map((v) => v.reduce((s, x, i) => s + x * qVec[i], 0)));
  return best < floor;
}

const GENERAL = [
  /\b(?:summar|overview|tl;?dr|gist|synopsis|outline|main (?:idea|point|topic)s?|key (?:point|takeaway)s?)/i,
  /\bwhat(?:'s|s| is| are)?\b.{0,40}\b(?:this|the|it)\b.{0,30}\babout\b/i,
  /\bwhat (?:does|do) (?:this|it|the)(?: \w+)? (?:say|cover|contain|describe|talk about)/i,
  /\b(?:explain|describe|tell me about) (?:this|the|it)\b(?: (?:document|doc|pdf|file|paper|report|text))?\s*[?.!]?$/i,
];

/** "What is this about?", "summarize", "key points": questions about the whole document rather than a detail in it. */
export const isGeneralQuestion = (q: string) => GENERAL.some((re) => re.test(q.trim())) || tokenize(q).length === 0;

export interface Context {
  /** whole: every passage fits the prompt; search: the retrieved hits; summary: too long and nothing (or everything) matched. */
  mode: 'whole' | 'search' | 'summary';
  hits: Hit[];
}

/**
 * What a model should read to answer `question`. A document that fits `budgetChars` is always given whole, so short
 * PDFs never get "no passage matches". Longer ones use the retrieved `hits`, or a whole-document summary when the
 * question is general or nothing matched.
 */
export function selectContext(index: Bm25Index, question: string, hits: Hit[], budgetChars: number): Context {
  const total = index.passages.reduce((n, p) => n + p.text.length + 8, 0);
  if (total <= budgetChars) return { mode: 'whole', hits: index.passages.map((passage) => ({ passage, score: 0 })) };
  if (!hits.length || isGeneralQuestion(question)) return { mode: 'summary', hits: [] };
  return { mode: 'search', hits };
}

export interface Segment { text: string; hit: boolean }

/** Split `text` into runs so a UI can mark the words matching the query (by stem) without touching innerHTML. */
export function highlight(text: string, query: string): Segment[] {
  const terms = new Set(tokenize(query));
  const out: Segment[] = [];
  let last = 0;
  const push = (t: string, hit: boolean) => {
    if (!t) return;
    const prev = out[out.length - 1];
    if (prev && prev.hit === hit) prev.text += t; else out.push({ text: t, hit });
  };
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    push(text.slice(last, m.index), false);
    push(m[0], tokenize(m[0]).some((t) => terms.has(t)));
    last = m.index + m[0].length;
  }
  push(text.slice(last), false);
  return out;
}

/** Prompt for a built-in language model: numbered passages with page tags, and a hard instruction to stay inside them. */
export function buildPrompt(question: string, hits: Hit[]): string {
  const context = hits.map((h) => `${h.passage.page ? `[p.${h.passage.page}]` : '[summary of the whole document]'} ${h.passage.text}`).join('\n\n');
  return `Passages from the document:\n\n${context}\n\nQuestion: ${question}\n\nAnswer using only the passages above. After each claim cite its page like [p.3]. If the passages do not contain the answer, say you could not find it in the document.`;
}

export const SYSTEM_PROMPT = 'You answer questions about a PDF document using only the passages you are given. Be concise and factual. Never invent information.';

/** A page citation in square brackets or parentheses: `[p.3]`, `(p. 3)`, `[p.3, p.5]`, `(page 2)`. Small models mix both. */
export const CITATION = /[[(]([^\])]*\bp(?:p|age|ages)?\.?\s*\d[^\])]*)[\])]/gi;

/** Page numbers the model cited as `[p.3]` / `(p. 3)` / `[p.3, p.5]`, in order of first mention, limited to pages we supplied. */
export function extractCitations(answer: string, allowed: Iterable<number>): number[] {
  const ok = new Set(allowed);
  const seen: number[] = [];
  for (const m of answer.matchAll(CITATION)) {
    for (const n of m[1].matchAll(/\d+/g)) {
      const page = Number(n[0]);
      if (ok.has(page) && !seen.includes(page)) seen.push(page);
    }
  }
  return seen;
}
