// On-device retrieval for "Chat with PDF": page-aware passage chunking, BM25 ranking, highlighting, prompt building. Pure TS, no DOM.
import { splitSentences, tokenize } from './aiSummarize.ts';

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

/** Okapi BM25 (k1 1.5, b 0.75). Passages sharing no term with the query are never returned, nor ones scoring under `minRatio` of the best. */
export function search(index: Bm25Index, query: string, k = 4, minRatio = 0.3): Hit[] {
  const terms = [...new Set(tokenize(query))];
  const N = index.passages.length;
  const hits: Hit[] = [];
  index.passages.forEach((passage, i) => {
    let score = 0;
    for (const t of terms) {
      const f = index.tf[i].get(t);
      if (!f) continue;
      const n = index.df.get(t)!;
      const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
      score += idf * ((f * 2.5) / (f + 1.5 * (0.25 + 0.75 * (index.lengths[i] / index.avgLen))));
    }
    if (score > 0) hits.push({ passage, score });
  });
  hits.sort((a, b) => b.score - a.score || a.passage.id - b.passage.id);
  return hits.filter((h) => h.score >= hits[0].score * minRatio).slice(0, k);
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
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    push(text.slice(last, m.index), false);
    push(m[0], tokenize(m[0]).some((t) => terms.has(t)));
    last = m.index + m[0].length;
  }
  push(text.slice(last), false);
  return out;
}

/** Prompt for a built-in language model: numbered passages with page tags, and a hard instruction to stay inside them. */
export function buildPrompt(question: string, hits: Hit[]): string {
  const context = hits.map((h) => `[p.${h.passage.page}] ${h.passage.text}`).join('\n\n');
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
