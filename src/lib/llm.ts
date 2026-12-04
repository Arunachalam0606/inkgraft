// Pure logic for the in-browser LLM (transformers.js in a worker): model catalogue, token budgets, prompts, map-reduce summary.
// No DOM, no transformers.js import, so it runs under node:test and adds nothing to the main bundle.
import { chunkText, type SummaryLength } from './aiSummarize.ts';
import { buildPrompt, type Hit } from './aiRetrieve.ts';
import { replyInstruction, type ReplyLang } from './lang.ts';

export type Dtype = 'q4f16' | 'q4';
export type ModelSize = 'standard' | 'lite';

export interface ChatModel {
  repo: string;
  label: string;
  /** Language codes the model writes well; any other reply language is produced by the translation model. */
  direct: readonly string[];
  /** Per dtype: download size in MB (weights + tokenizer/config, as listed on the Hub) and the largest weight file. */
  weights: Partial<Record<Dtype, { mb: number; file: string }>> & { q4: { mb: number; file: string } };
}

/**
 * Both are Apache-2.0 (Llama and Gemma ship custom, non-permissive licences, so they are not used). Picked by running
 * them on WebGPU (Chrome, Apple GPU): Qwen2.5 in q4f16 overflows fp16 and emits garbage, while Qwen3 0.6B is correct in
 * q4f16 (570 MB) and answers with citations in under a second. Single-file weights above ~1.4 GB cannot be created in
 * 32-bit wasm memory (Qwen3-1.7B q4f16 and Qwen2.5-1.5B q4 both fail with std::bad_alloc), which caps the size.
 * `direct` lists the languages a model writes well; other reply languages go through the translation model.
 */
export const CHAT_MODELS: Record<ModelSize, ChatModel> = {
  standard: { repo: 'onnx-community/Qwen3-0.6B-ONNX', label: 'Qwen3 0.6B', direct: ['en', 'zh', 'es', 'fr', 'de', 'it', 'pt', 'ru', 'ja', 'ko', 'ar', 'tr', 'vi', 'th', 'id', 'nl', 'pl'], weights: { q4f16: { mb: 581, file: 'onnx/model_q4f16.onnx' }, q4: { mb: 930, file: 'onnx/model_q4.onnx' } } },
  lite: { repo: 'onnx-community/Qwen2.5-0.5B-Instruct', label: 'Qwen2.5 0.5B Instruct (Lite)', direct: ['en'], weights: { q4: { mb: 794, file: 'onnx/model_q4.onnx' } } },
};

/** q4f16 halves the download but needs the WebGPU `shader-f16` feature; plain q4 runs on every WebGPU adapter. */
export const pickDtype = (m: ChatModel, f16: boolean): Dtype => (f16 && m.weights.q4f16 ? 'q4f16' : 'q4');

export const formatMb = (mb: number) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${Math.round(mb)} MB`);

export interface Msg { role: 'system' | 'user' | 'assistant'; content: string }

/** Rough token count for English prose with a BPE vocabulary (~3.5 chars/token); errs high so prompts never overflow. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 3.5);
const msgTokens = (m: Msg[]) => m.reduce((n, x) => n + estimateTokens(x.content) + 4, 0);

/**
 * Prompt budget. Qwen2.5 accepts 32k tokens, but in a browser tab the KV cache and prefill time grow with every token,
 * so inputs are kept to a few thousand tokens: fast on integrated GPUs and well inside the window.
 */
export const BUDGET = { input: 3000, summaryOut: { short: 160, medium: 280, long: 450 } as Record<SummaryLength, number>, notesOut: 220, chatOut: 300 };

const LENGTH_WORDS: Record<SummaryLength, string> = { short: '2-3 sentences', medium: 'one paragraph of 4-6 sentences', long: 'two or three paragraphs' };
const POINTS: Record<SummaryLength, string> = { short: '3 bullet points', medium: '5-7 bullet points', long: '8-12 bullet points' };

export const SUMMARY_SYSTEM = 'You summarize documents faithfully. Use only facts stated in the text. Do not add opinions, preambles or closing remarks.';

/** Final summary of text that fits the budget. */
export function summaryMessages(text: string, o: { length: SummaryLength; bullets: boolean; reply?: ReplyLang }): Msg[] {
  const shape = o.bullets ? `as ${POINTS[o.length]}, each starting with "- ". No headings, no bold` : `in ${LENGTH_WORDS[o.length]} of plain prose. No lists, headings or markdown`;
  return [
    { role: 'system', content: SUMMARY_SYSTEM + replyInstruction(o.reply ?? 'en') },
    { role: 'user', content: `Summarize the following document ${shape}.\n\n---\n${text}\n---` },
  ];
}

/** Map step: dense notes for one part of a long document, later summarized together. */
export function notesMessages(text: string, part: number, parts: number): Msg[] {
  return [
    { role: 'system', content: SUMMARY_SYSTEM },
    { role: 'user', content: `This is part ${part} of ${parts} of a longer document. Write concise notes (at most 6 short bullet points) with its key facts, names and numbers.\n\n---\n${text}\n---` },
  ];
}

export type Generate = (messages: Msg[], maxTokens: number) => Promise<string>;

/** Characters of document text that fit one prompt next to the instructions. */
export const chunkChars = (budgetTokens = BUDGET.input) => Math.floor((budgetTokens - 120) * 3.5);

/**
 * Map-reduce summary: while the text is over budget, split it on sentence boundaries, turn each part into notes (map),
 * and join the notes (reduce). Then one final summary. `onStep(i, n, round)` reports each part, `onFinal` the last call.
 */
export async function mapReduceSummary(text: string, generate: Generate, o: { length: SummaryLength; bullets: boolean; reply?: ReplyLang; budgetTokens?: number; onStep?: (i: number, n: number, round: number) => void; onFinal?: () => void; aborted?: () => boolean }): Promise<string> {
  const max = chunkChars(o.budgetTokens);
  let current = text.trim();
  for (let round = 1; round <= 4 && current.length > max; round++) {
    const parts = chunkText(current, max);
    const notes: string[] = [];
    for (const [i, part] of parts.entries()) {
      if (o.aborted?.()) throw new DOMException('Stopped', 'AbortError');
      o.onStep?.(i, parts.length, round);
      notes.push((await generate(notesMessages(part, i + 1, parts.length), BUDGET.notesOut)).trim());
    }
    current = notes.join('\n');
  }
  if (o.aborted?.()) throw new DOMException('Stopped', 'AbortError');
  o.onFinal?.();
  return (await generate(summaryMessages(current.slice(0, max), o), BUDGET.summaryOut[o.length])).trim();
}

/** Split a bullet-style model answer into items ("- x", "* x", "1. x"), dropping markdown bold; prose comes back as one item. */
export function bulletItems(out: string): string[] {
  return out.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.replace(/^(?:[-*•]|\d+[.)])\s+/, '').replace(/\*\*(.+?)\*\*/g, '$1'));
}

/**
 * Small local models need the citation format spelled out with an example; the built-in AI keeps its own prompt.
 * Tried on small instruct models (WebGPU): without the example it cites "(p.1)" or "page p.1"; dropping the "could not find" line
 * from the user prompt made it invent answers, so that line stays even though it is sometimes appended needlessly.
 */
export const CHAT_SYSTEM = 'You answer questions about a PDF using only the numbered passages you are given. Reply in one to four sentences, with no preamble and no notes. End each sentence with the page it came from in square brackets, exactly like this: "Revenue rose 5% [p.2]." Only if no passage is relevant, reply: "I could not find that in the document."';

export interface ChatTurn { question: string; answer: string }

/**
 * Messages for one chat turn: system prompt, as many earlier Q/A pairs as fit the budget (newest kept first),
 * then the question with its retrieved passages. Earlier turns carry only their text, not their passages, to save tokens.
 */
export function chatMessages(history: ChatTurn[], question: string, hits: Hit[], budgetTokens = BUDGET.input, reply: ReplyLang = 'en'): Msg[] {
  const head: Msg[] = [{ role: 'system', content: CHAT_SYSTEM + replyInstruction(reply) }];
  const last: Msg = { role: 'user', content: buildPrompt(question, hits) };
  let left = budgetTokens - msgTokens([...head, last]);
  const kept: Msg[] = [];
  for (let i = history.length - 1; i >= 0; i--) {
    const pair: Msg[] = [{ role: 'user', content: history[i].question }, { role: 'assistant', content: history[i].answer }];
    const cost = msgTokens(pair);
    if (cost > left) break;
    kept.unshift(...pair);
    left -= cost;
  }
  return [...head, ...kept, last];
}
