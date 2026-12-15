// Guess the words a finger covered, from the text beside the gap only. Runs on this device: Chrome's built-in model, or the
// Qwen3 model when it is already in Cache Storage. It never downloads a model and never sends text anywhere.
import { checkOutput, createChatModel, getLanguageModel, languageModelAvailability } from './aiBrowser';
import { CHAT_MODEL, formatMb, pickDtype, type Dtype } from './llm';
import { cachedSize, generate, gpuInfo, isChatLoaded, loadChatModel } from './localAi';
import { cleanSuggestion, gapChars, SUGGEST_SYSTEM, suggestMessages, type HiddenItem } from './hiddenText';
import { ocrWorker } from './raster';
import type { Img } from './filters';

export type Engine = { kind: 'builtin' } | { kind: 'local'; dtype: Dtype };

/** What can answer now without a download, or why nothing can. */
export async function findEngine(): Promise<{ engine?: Engine; note: string }> {
  const api = getLanguageModel();
  if (await languageModelAvailability(api) === 'available') return { engine: { kind: 'builtin' }, note: 'Suggestions come from the model built into this browser. They are guesses from the sentence only: check them.' };
  const g = await gpuInfo(), dtype = pickDtype(CHAT_MODEL, g.f16);
  if (g.webgpu && (await cachedSize(CHAT_MODEL.repo, CHAT_MODEL.weights[dtype]!.file)) > 0) return { engine: { kind: 'local', dtype }, note: `Suggestions come from ${CHAT_MODEL.label}, already on this device. They are guesses from the sentence only: check them.` };
  return { note: `No on-device model is ready, so type the words yourself. You can download one (${formatMb(CHAT_MODEL.weights[dtype]?.mb ?? CHAT_MODEL.weights.q4.mb)}) in Chat with PDF; nothing is downloaded from here.` };
}

function crop(img: Img, x: number, y: number, w: number, h: number) {
  const src = document.createElement('canvas'), out = document.createElement('canvas');
  src.width = img.width; src.height = img.height;
  src.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const k = h < 40 ? 2 : 1; // Tesseract reads small print badly
  out.width = Math.max(1, Math.round(w * k)); out.height = Math.max(1, Math.round(h * k));
  out.getContext('2d')!.drawImage(src, x, y, w, h, 0, 0, out.width, out.height);
  src.width = src.height = 0;
  return out;
}

/** The words before and after the gap on its line, read from the cleaned page with the local Tesseract. */
async function around(img: Img, { box }: HiddenItem) {
  const pad = Math.round(box.h * 0.3), y = Math.max(0, box.y - pad), h = Math.min(img.height, box.y + box.h + pad) - y, worker = await ocrWorker();
  try {
    const read = async (x0: number, x1: number) => {
      if (x1 - x0 < 12) return '';
      const c = crop(img, x0, y, x1 - x0, h), { data } = await worker.recognize(c);
      c.width = c.height = 0;
      return data.text;
    };
    return { before: await read(0, box.x), after: await read(box.x + box.w, img.width) };
  } finally { await worker.terminate(); }
}

/** One suggestion for one gap, as editable text. Rejects with a short reason when nothing could be read or answered. */
export async function suggest(img: Img, item: HiddenItem, engine: Engine, onStep: (s: string) => void): Promise<string> {
  onStep('Reading the words beside the gap');
  const { before, after } = await around(img, item);
  if (!before.trim() && !after.trim()) throw new Error('Nothing readable beside the gap, so there is nothing to guess from.');
  const chars = gapChars(item.box), [sys, user] = suggestMessages(before, after, chars);
  onStep('Thinking of likely words');
  if (engine.kind === 'builtin') {
    const session = await createChatModel(getLanguageModel()!, SUGGEST_SYSTEM);
    try { return cleanSuggestion(checkOutput(await session.prompt(user.content)), chars); } finally { session.destroy(); }
  }
  if (!isChatLoaded(CHAT_MODEL.repo, engine.dtype)) await loadChatModel(CHAT_MODEL.repo, engine.dtype, undefined, true); // Cache Storage only: never downloads
  return cleanSuggestion(await generate([sys, user], 24), chars);
}
