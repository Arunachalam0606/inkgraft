// Translate-PDF planning: split page text into sentences, decide per sentence whether it needs translating, run a
// translator over the ones that do, and put the pieces back. Language-agnostic: the source language is detected per
// sentence (lang.ts), so a document mixing Tamil, English and Hindi translates only what is not already in the target.
// Pure TS, no DOM; the translator itself is injected.
import { chunkText, splitSentences } from './aiSummarize.ts';
import { CITATION } from './aiRetrieve.ts';
import { language, segments } from './lang.ts';

/** Sentences with no letters, URLs, e-mail addresses and code-like tokens are never sent to the translator. */
const KEEP = /^(?:[\p{N}\p{P}\p{S}\s]*|(?:https?:\/\/|www\.)\S+|\S+@\S+\.\S+|[A-Z0-9_\-./#:]{4,})$/u;

export interface Unit { text: string; /** detected source language ('und' when none) */ lang: string; translate: boolean; /** why a unit is kept as is */ why?: 'target' | 'no-letters' | 'unsupported' }

/** Language with the most letters in `s`, ignoring undecided runs (names, codes). */
export function dominantLang(s: string): string {
  const n = new Map<string, number>();
  for (const seg of segments(s)) if (seg.lang !== 'und') n.set(seg.lang, (n.get(seg.lang) ?? 0) + [...seg.text].filter((c) => /\p{L}/u.test(c)).length);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'und';
}

export function planUnits(text: string, target: string): Unit[] {
  return splitSentences(text).map((s): Unit => {
    if (KEEP.test(s.trim())) return { text: s, lang: 'und', translate: false, why: 'no-letters' };
    const lang = dominantLang(s);
    if (lang === 'und') return { text: s, lang, translate: false, why: 'no-letters' };
    if (lang === target) return { text: s, lang, translate: false, why: 'target' };
    if (!language(lang)?.m2m) return { text: s, lang, translate: false, why: 'unsupported' };
    return { text: s, lang, translate: true };
  });
}

export type Translator = (texts: string[], from: string, to: string) => Promise<string[]>;
export interface Translated {
  pages: { page: number; text: string }[];
  translated: number;
  kept: number;
  /** Sentences left as is because the translator has no model for their language, by language code. */
  unsupported: Record<string, number>;
}

/** Longest piece sent to the translator at once (~400 tokens for most scripts). */
export const MAX_PIECE = 450;

/** Translate every page into `target`. Pieces are sent in order, grouped by source language. */
export async function translatePages(pages: { page: number; text: string }[], target: string, translate: Translator, o: { onProgress?: (done: number, total: number, page: number) => void; aborted?: () => boolean } = {}): Promise<Translated> {
  const plans = pages.map((p) => ({ page: p.page, units: planUnits(p.text, target) }));
  const total = plans.reduce((n, p) => n + p.units.filter((u) => u.translate).length, 0);
  const result: Translated = { pages: [], translated: 0, kept: 0, unsupported: {} };
  let done = 0;
  for (const { page, units } of plans) {
    const out: string[] = [];
    for (const u of units) {
      if (o.aborted?.()) throw new DOMException('Stopped', 'AbortError');
      if (!u.translate) {
        out.push(u.text); result.kept++;
        if (u.why === 'unsupported') result.unsupported[u.lang] = (result.unsupported[u.lang] ?? 0) + 1;
        continue;
      }
      const pieces = u.text.length > MAX_PIECE ? chunkText(u.text, MAX_PIECE) : [u.text];
      out.push((await translate(pieces, u.lang, target)).join(' ').trim());
      result.translated++; o.onProgress?.(++done, total, page);
    }
    result.pages.push({ page, text: out.join(' ') });
  }
  return result;
}

/**
 * Translate a generated answer or summary (lines, bullets, sentences with "[p.3]" citations). Citations never go through
 * the translator: each sentence is translated without them and they are put back at its end. Bullet markers are kept.
 */
export async function translateAnswer(text: string, from: string, to: string, translate: Translator): Promise<string> {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const lead = line.match(/^\s*(?:[-*\u2022]|\d+[.)])\s+/)?.[0] ?? '';
    // Citations become letter-free markers first, so "(p. 3)" can't be mistaken for a sentence end.
    const cites: string[] = [];
    const masked = line.slice(lead.length).replace(CITATION, (m) => `\u0001${cites.push(m) - 1}\u0001`);
    const sentences: string[] = [];
    for (const s of splitSentences(masked)) {
      const mine = [...s.matchAll(/\u0001(\d+)\u0001/g)].map((m) => cites[Number(m[1])]);
      const body = s.replace(/\u0001\d+\u0001/g, '').replace(/\s+/g, ' ').replace(/\s+([.,;!?])/g, '$1').trim();
      if (!body || KEEP.test(body)) { sentences.push([body, ...mine].filter(Boolean).join(' ')); continue; }
      const pieces = body.length > MAX_PIECE ? chunkText(body, MAX_PIECE) : [body];
      sentences.push([(await translate(pieces, from, to)).join(' ').trim(), ...mine].join(' '));
    }
    out.push(sentences.length ? lead + sentences.join(' ') : line);
  }
  return out.join('\n');
}
