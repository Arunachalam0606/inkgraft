// Main-thread client for the local-AI worker. Never imports transformers.js, so the app shell stays small;
// the worker chunk (and the model weights) load only when a tool asks for them.
import type { Request, Response as Reply } from './localAi.worker.ts';
import type { Dtype, Msg } from './llm.ts';
import { revisionOf } from './modelRevisions.ts';

type Body = Request extends infer R ? (R extends Request ? Omit<R, 'id'> : never) : never;
export interface Handlers { onProgress?: (loaded: number, total: number) => void; onToken?: (text: string) => void }

let worker: Worker | undefined;
let seq = 0;
const pending = new Map<number, (r: Reply) => void>();

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL('./localAi.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Reply>) => pending.get(e.data.id)?.(e.data);
    worker.onerror = (e) => {
      for (const [id, cb] of pending) cb({ id, type: 'error', message: e.message || 'the AI worker failed to start' });
      worker?.terminate(); worker = undefined; chatKey = undefined;
    };
  }
  return worker;
}

function call<T>(body: Body, h: Handlers = {}, transfer: Transferable[] = []): Promise<T> {
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, (r) => {
      if (r.type === 'progress') h.onProgress?.(r.loaded, r.total);
      else if (r.type === 'token') h.onToken?.(r.text);
      else {
        pending.delete(id);
        if (r.type === 'done') resolve(r.result as T); else reject(new Error(r.message));
      }
    });
    getWorker().postMessage({ ...body, id }, transfer);
  });
}

let chatKey: string | undefined;
/** True once this page's worker holds `repo`/`dtype` in memory (survives navigating between tools). */
export const isChatLoaded = (repo: string, dtype: Dtype) => chatKey === `${repo}:${dtype}`;
/** `localOnly`: use only what is already in Cache Storage; rejects instead of downloading. */
export const loadChatModel = async (repo: string, dtype: Dtype, h?: Handlers, localOnly = false) => {
  await call<void>({ type: 'load-chat', repo, dtype, localOnly }, h);
  chatKey = `${repo}:${dtype}`;
};
export const generate = (messages: Msg[], maxTokens: number, h?: Handlers) => call<string>({ type: 'generate', messages, maxTokens }, h);
/** Ends the running generation early; its promise resolves with the text produced so far. */
export const stopGeneration = () => { if (worker) void call({ type: 'stop' }); };

export const loadAsrModel = (repo: string, webgpu: boolean, h?: Handlers) => call<void>({ type: 'load-asr', repo, webgpu }, h);
export interface AsrChunk { timestamp: [number, number | null]; text: string }
/** Transcribes ≤30 s of 16 kHz mono audio. The buffer is transferred (unusable afterwards). */
/** `language`: Whisper code of the spoken language (omit to detect). `translate`: write the speech in English instead. */
export const transcribe = (audio: Float32Array, language?: string, translate = false) =>
  call<{ text: string; chunks?: AsrChunk[] }>({ type: 'transcribe', audio, language, translate }, {}, [audio.buffer]);

/** Multilingual sentence embeddings (E5): the same space for questions and passages in ~100 languages. */
export const EMBED_MODEL = { repo: 'Xenova/multilingual-e5-small', label: 'multilingual-e5-small', mb: 118, file: 'onnx/model_quantized.onnx' };
export const loadEmbedModel = (h?: Handlers) => call<void>({ type: 'load-embed', repo: EMBED_MODEL.repo }, h);
/** E5 was trained with these prefixes; without them the vectors of questions and passages don't line up. */
export const embed = (texts: string[], kind: 'query' | 'passage') =>
  call<number[][]>({ type: 'embed', texts: texts.map((t) => `${kind}: ${t}`) });

/** M2M-100 418M (MIT): 100 languages in one model. Codes are the `m2m` field of lang.ts. */
export const TRANSLATE_MODEL = { repo: 'Xenova/m2m100_418M', label: 'M2M-100 418M', mb: 632, file: 'onnx/decoder_model_merged_quantized.onnx' };
export const loadTranslateModel = (h?: Handlers) => call<void>({ type: 'load-translate', repo: TRANSLATE_MODEL.repo }, h);
export const translateTexts = (texts: string[], from: string, to: string) => call<string[]>({ type: 'translate', texts, from, to });

export const OCR_MODEL = { repo: 'onnx-community/Florence-2-base-ft', label: 'Florence-2 base', mb: 275, file: 'onnx/decoder_model_merged_quantized.onnx' };
export const loadOcrModel = (h?: Handlers) => call<void>({ type: 'load-ocr', repo: OCR_MODEL.repo }, h);
export const readImage = ({ data, width, height }: ImageData) => call<string>({ type: 'ocr', rgba: data, width, height }, {}, [data.buffer]);

export interface GpuInfo { webgpu: boolean; f16: boolean }
/** WebGPU adapter check without touching the worker. `f16` = supports the shader-f16 feature (q4f16 weights). */
export async function gpuInfo(): Promise<GpuInfo> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  if (!gpu) return { webgpu: false, f16: false };
  try {
    const a = await gpu.requestAdapter();
    return { webgpu: !!a, f16: !!a?.features.has('shader-f16') };
  } catch { return { webgpu: false, f16: false }; }
}

// transformers.js stores every downloaded file in Cache Storage under its Hub URL.
const CACHE = 'transformers-cache';
const prefix = (repo: string) => `https://huggingface.co/${repo}/resolve/${revisionOf(repo)}/`;

/** Bytes of `repo` already in Cache Storage (0 = not downloaded). "Cached" means its (largest) weight file is there. */
export async function cachedSize(repo: string, weightFile?: string): Promise<number> {
  if (typeof caches === 'undefined' || !(await caches.has(CACHE))) return 0;
  const cache = await caches.open(CACHE);
  const keys = (await cache.keys()).filter((r) => r.url.startsWith(prefix(repo)));
  if (!keys.some((r) => (weightFile ? r.url.endsWith(`/${weightFile}`) : /\.onnx(_data)?$/.test(r.url)))) return 0;
  let total = 0;
  for (const k of keys) total += Number((await cache.match(k))?.headers.get('content-length') ?? 0);
  return total || 1;
}

/** Removes every cached file of `repo`. The worker keeps a loaded model in memory until the page closes. */
export async function deleteCached(repo: string): Promise<void> {
  if (typeof caches === 'undefined' || !(await caches.has(CACHE))) return;
  const cache = await caches.open(CACHE);
  for (const k of await cache.keys()) if (k.url.startsWith(prefix(repo))) await cache.delete(k);
}
