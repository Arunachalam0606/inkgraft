// Typed, feature-detected wrappers for the browser's built-in AI (Chrome Summarizer + Prompt APIs). Everything runs on-device;
// when an API is missing every getter returns undefined and callers fall back to the extractive engines. No DOM types needed.
import { chunkText, type SummaryLength } from './aiSummarize.ts';

export type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

interface DownloadMonitor { addEventListener(type: 'downloadprogress', cb: (e: { loaded: number }) => void): void }
type Monitor = (m: DownloadMonitor) => void;

interface SummarizerOptions { type?: 'tldr' | 'key-points' | 'teaser' | 'headline'; length?: SummaryLength; format?: 'markdown' | 'plain-text' }
export interface SummarizerSession {
  summarize(text: string, o?: { context?: string; signal?: AbortSignal }): Promise<string>;
  /** Largest input, in model tokens. */
  inputQuota?: number;
  destroy(): void;
}
export interface SummarizerApi {
  availability(o?: SummarizerOptions): Promise<Availability>;
  create(o?: SummarizerOptions & { monitor?: Monitor; signal?: AbortSignal }): Promise<SummarizerSession>;
}
/** The pre-launch `ai.summarizer` shape that Chrome shipped in origin trials. */
interface LegacySummarizerApi {
  capabilities(): Promise<{ available: 'no' | 'after-download' | 'readily' }>;
  create(o?: SummarizerOptions & { monitor?: Monitor; signal?: AbortSignal }): Promise<SummarizerSession>;
}

export interface LanguageModelSession {
  prompt(text: string, o?: { signal?: AbortSignal }): Promise<string>;
  destroy(): void;
}
interface LanguageModelOptions {
  expectedInputs?: { type: 'text'; languages: string[] }[];
  expectedOutputs?: { type: 'text'; languages: string[] }[];
}
export interface LanguageModelApi {
  availability(o?: LanguageModelOptions): Promise<Availability>;
  create(o?: LanguageModelOptions & { initialPrompts?: { role: 'system' | 'user' | 'assistant'; content: string }[]; monitor?: Monitor; signal?: AbortSignal }): Promise<LanguageModelSession>;
}

/** The slice of `globalThis` we look at; absent in Node, Firefox, Safari and older Chrome. */
export interface AiHost { Summarizer?: SummarizerApi; LanguageModel?: LanguageModelApi; ai?: { summarizer?: LegacySummarizerApi } }
const host = () => globalThis as unknown as AiHost;

export function getSummarizer(h: AiHost = host()): SummarizerApi | undefined {
  if (typeof h.Summarizer?.create === 'function') return h.Summarizer;
  const legacy = h.ai?.summarizer;
  if (typeof legacy?.capabilities !== 'function') return undefined;
  return {
    availability: async () => ({ no: 'unavailable', 'after-download': 'downloadable', readily: 'available' } as const)[(await legacy.capabilities()).available],
    create: (o) => legacy.create(o),
  };
}

export const getLanguageModel = (h: AiHost = host()): LanguageModelApi | undefined =>
  typeof h.LanguageModel?.create === 'function' ? h.LanguageModel : undefined;

const monitor = (onProgress?: (fraction: number) => void): Monitor | undefined =>
  onProgress && ((m) => m.addEventListener('downloadprogress', (e) => onProgress(e.loaded)));

const LANG = [{ type: 'text', languages: ['en'] }] as { type: 'text'; languages: string[] }[];

/** Resolves availability without downloading anything. */
export async function summarizerAvailability(api: SummarizerApi | undefined): Promise<Availability> {
  if (!api) return 'unavailable';
  try { return await api.availability({ type: 'tldr', length: 'medium', format: 'plain-text' }); } catch { return 'unavailable'; }
}
export async function languageModelAvailability(api: LanguageModelApi | undefined): Promise<Availability> {
  if (!api) return 'unavailable';
  try { return await api.availability({ expectedInputs: LANG, expectedOutputs: LANG }); } catch { return 'unavailable'; }
}

/** Create the session (downloads the model first time; needs a recent user click). */
export function createSummarizer(api: SummarizerApi, o: { length: SummaryLength; bullets: boolean; onProgress?: (f: number) => void; signal?: AbortSignal }) {
  return api.create({ type: o.bullets ? 'key-points' : 'tldr', length: o.length, format: o.bullets ? 'markdown' : 'plain-text', monitor: monitor(o.onProgress), signal: o.signal });
}

export function createChatModel(api: LanguageModelApi, systemPrompt: string, o: { onProgress?: (f: number) => void; signal?: AbortSignal } = {}) {
  return api.create({ initialPrompts: [{ role: 'system', content: systemPrompt }], expectedInputs: LANG, expectedOutputs: LANG, monitor: monitor(o.onProgress), signal: o.signal });
}

/** Chromium builds without Google's model expose the API but answer with a placeholder ("Model not available…", or an echo of the prompt) as if it were a result. */
export function checkOutput(out: string): string {
  if (!out.trim() || /^(on-device )?model (is )?not available/i.test(out.trim())) throw new Error('this browser exposes the API but has no model installed');
  return out;
}

/**
 * Summarize any length of text with one session. Input beyond the model's quota is split on sentence boundaries,
 * each piece is summarized (map), and the joined pieces are summarized again (reduce) until it fits.
 */
export async function summarizeWithSession(session: SummarizerSession, text: string, o: { signal?: AbortSignal; onStep?: (done: number, total: number) => void } = {}): Promise<string> {
  const maxChars = Math.max(2000, Math.min(24000, Math.floor((session.inputQuota ?? 4000) * 3))); // ~3 chars/token, with headroom
  let current = text;
  for (let round = 0; round < 4; round++) {
    const parts = chunkText(current, maxChars);
    if (parts.length <= 1) return checkOutput(await session.summarize(parts[0] ?? current, { signal: o.signal }));
    const out: string[] = [];
    for (const [i, part] of parts.entries()) {
      o.onStep?.(i, parts.length);
      out.push(checkOutput(await session.summarize(part, { signal: o.signal })));
    }
    current = out.join('\n\n');
  }
  return checkOutput(await session.summarize(current.slice(0, maxChars), { signal: o.signal })); // pathological: still too long after 4 rounds
}
