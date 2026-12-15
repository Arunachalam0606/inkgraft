// Web Worker that owns transformers.js: the chat/summary LLM on WebGPU and Whisper on WebGPU or wasm.
// Only model weights are fetched (from Hugging Face); the ONNX Runtime wasm is self-hosted under /vendor/ort/.
import { revisionOf } from './modelRevisions.ts';
import { AutoProcessor, env, Florence2ForConditionalGeneration, InterruptableStoppingCriteria, pipeline, RawImage, TextStreamer, type AutomaticSpeechRecognitionPipeline, type FeatureExtractionPipeline, type TextGenerationPipeline, type TranslationPipeline } from '@huggingface/transformers';
import type { Dtype, Msg } from './llm.ts';

env.allowLocalModels = false;
// Off: the wasm cache turns the ORT factory into a blob: URL and import()s it, which a strict script-src blocks.
env.useWasmCache = false;
const ort = (f: string) => new URL(`/vendor/ort/${f}`, self.location.origin).href;
env.backends.onnx.wasm!.wasmPaths = { mjs: ort('ort-wasm-simd-threaded.asyncify.mjs'), wasm: ort('ort-wasm-simd-threaded.asyncify.wasm') };

export type Request =
  | { id: number; type: 'load-chat'; repo: string; dtype: Dtype; /** Cache Storage only: fail instead of downloading. */ localOnly?: boolean }
  | { id: number; type: 'generate'; messages: Msg[]; maxTokens: number }
  | { id: number; type: 'load-asr'; repo: string; webgpu: boolean }
  | { id: number; type: 'transcribe'; audio: Float32Array; language?: string; translate?: boolean }
  | { id: number; type: 'load-embed'; repo: string }
  | { id: number; type: 'embed'; texts: string[] }
  | { id: number; type: 'load-translate'; repo: string }
  | { id: number; type: 'translate'; texts: string[]; from: string; to: string }
  | { id: number; type: 'load-ocr'; repo: string }
  | { id: number; type: 'ocr'; rgba: Uint8ClampedArray; width: number; height: number }
  | { id: number; type: 'stop' };

export type Response =
  | { id: number; type: 'progress'; loaded: number; total: number }
  | { id: number; type: 'token'; text: string }
  | { id: number; type: 'done'; result?: unknown }
  | { id: number; type: 'error'; message: string };

const post = (r: Response) => self.postMessage(r);
const stopper = new InterruptableStoppingCriteria();
let chat: { key: string; pipe: Promise<TextGenerationPipeline> } | undefined;
let embedder: { key: string; pipe: Promise<FeatureExtractionPipeline> } | undefined;
let translator: { key: string; pipe: Promise<TranslationPipeline> } | undefined;
let asr: { key: string; pipe: Promise<AutomaticSpeechRecognitionPipeline> } | undefined;

type Florence = { model: Awaited<ReturnType<typeof Florence2ForConditionalGeneration.from_pretrained>>; processor: Awaited<ReturnType<typeof AutoProcessor.from_pretrained>> };
let reader: Promise<Florence> | undefined;

const progress = (id: number) => (p: { status: string; loaded?: number; total?: number }) => {
  if (p.status === 'progress_total' && p.total) post({ id, type: 'progress', loaded: p.loaded ?? 0, total: p.total });
};

async function handle(m: Request): Promise<unknown> {
  switch (m.type) {
    case 'load-chat': {
      const key = `${m.repo}:${m.dtype}`;
      if (chat?.key !== key) {
        await chat?.pipe.then((p) => p.dispose()).catch(() => {});
        chat = { key, pipe: pipeline('text-generation', m.repo, { device: 'webgpu', dtype: m.dtype, revision: revisionOf(m.repo), progress_callback: progress(m.id), ...(m.localOnly ? { local_files_only: true } : {}) }) as Promise<TextGenerationPipeline> };
        chat.pipe.catch(() => { chat = undefined; });
      }
      try { await chat.pipe; } catch (e) { if (m.localOnly) throw new Error('the model is no longer on this device'); throw e; }
      return;
    }
    case 'generate': {
      if (!chat) throw new Error('model not loaded');
      const pipe = await chat.pipe;
      stopper.reset();
      const streamer = new TextStreamer(pipe.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: (text: string) => post({ id: m.id, type: 'token', text }) });
      // Rendered here so templates with a thinking mode (Qwen3) can be told not to think; other templates ignore the flag.
      const prompt = pipe.tokenizer.apply_chat_template(m.messages, { add_generation_prompt: true, tokenize: false, enable_thinking: false } as never) as unknown as string;
      const out = await pipe(prompt, { return_full_text: false, max_new_tokens: m.maxTokens, do_sample: false, repetition_penalty: 1.1, streamer, stopping_criteria: stopper });
      const first = (Array.isArray(out) ? out[0] : out) as { generated_text: string | Msg[] };
      const g = first.generated_text;
      return typeof g === 'string' ? g : g.at(-1)?.content ?? '';
    }
    case 'load-asr': {
      const key = `${m.repo}:${m.webgpu}`;
      if (asr?.key !== key) {
        await asr?.pipe.then((p) => p.dispose()).catch(() => {});
        // The fp32 encoder is the one that is accurate on WebGPU; on wasm the int8 pair is ~4x smaller and fast enough.
        const opts = m.webgpu
          ? { device: 'webgpu' as const, dtype: { encoder_model: 'fp32' as const, decoder_model_merged: 'q4' as const } }
          : { device: 'wasm' as const, dtype: 'q8' as const };
        asr = { key, pipe: pipeline('automatic-speech-recognition', m.repo, { ...opts, revision: revisionOf(m.repo), progress_callback: progress(m.id) }) as Promise<AutomaticSpeechRecognitionPipeline> };
        asr.pipe.catch(() => { asr = undefined; });
      }
      await asr.pipe;
      return;
    }
    case 'transcribe': {
      if (!asr) throw new Error('model not loaded');
      const pipe = await asr.pipe;
      // translate = Whisper's own speech-to-English task; the spoken language may be given or detected
      return pipe(m.audio, { return_timestamps: true, ...(m.language ? { language: m.language } : {}), ...(m.language || m.translate ? { task: m.translate ? 'translate' : 'transcribe' } : {}) });
    }
    case 'load-embed': {
      if (embedder?.key !== m.repo) {
        // q8 = onnx/model_quantized.onnx (~118 MB). The wasm backend keeps WebGPU free for the chat model.
        embedder = { key: m.repo, pipe: pipeline('feature-extraction', m.repo, { device: 'wasm', dtype: 'q8', revision: revisionOf(m.repo), progress_callback: progress(m.id) }) as Promise<FeatureExtractionPipeline> };
        embedder.pipe.catch(() => { embedder = undefined; });
      }
      await embedder.pipe;
      return;
    }
    case 'embed': {
      if (!embedder) throw new Error('model not loaded');
      const out = await (await embedder.pipe)(m.texts, { pooling: 'mean', normalize: true });
      return out.tolist() as number[][];
    }
    case 'load-translate': {
      if (translator?.key !== m.repo) {
        // q8 on wasm: encoder 288 MB + merged decoder 344 MB. WebGPU stays free for the chat model.
        translator = { key: m.repo, pipe: pipeline('translation', m.repo, { device: 'wasm', dtype: 'q8', revision: revisionOf(m.repo), progress_callback: progress(m.id) }) as Promise<TranslationPipeline> };
        translator.pipe.catch(() => { translator = undefined; });
      }
      await translator.pipe;
      return;
    }
    case 'translate': {
      if (!translator) throw new Error('model not loaded');
      const pipe = await translator.pipe;
      // One text at a time: padding a batch of very different lengths wastes the decoder's time.
      const out: string[] = [];
      for (const t of m.texts) {
        const r = await pipe(t, { src_lang: m.from, tgt_lang: m.to, max_new_tokens: 400 } as never) as { translation_text: string }[];
        out.push(r[0].translation_text);
      }
      return out;
    }
    case 'load-ocr': {
      if (!reader) {
        const opts = { revision: revisionOf(m.repo), progress_callback: progress(m.id) };
        // q8 on wasm (the four _quantized files, ~275 MB): works without WebGPU
        reader = Promise.all([Florence2ForConditionalGeneration.from_pretrained(m.repo, { ...opts, device: 'wasm', dtype: 'q8' }), AutoProcessor.from_pretrained(m.repo, opts)])
          .then(([model, processor]) => ({ model, processor }));
        reader.catch(() => { reader = undefined; });
      }
      await reader;
      return;
    }
    case 'ocr': {
      if (!reader) throw new Error('model not loaded');
      const { model, processor } = await reader;
      const inputs = await processor(new RawImage(m.rgba, m.width, m.height, 4).rgb(), '<OCR>');
      const ids = await model.generate({ ...inputs, max_new_tokens: 32, do_sample: false } as never);
      return processor.batch_decode(ids as never, { skip_special_tokens: true })[0];
    }
    case 'stop':
      stopper.interrupt();
      return;
  }
}

self.onmessage = (e: MessageEvent<Request>) => {
  const m = e.data;
  handle(m).then(
    (result) => post({ id: m.id, type: 'done', result }),
    (err: unknown) => post({ id: m.id, type: 'error', message: err instanceof Error ? err.message : String(err) }),
  );
};
