// Web Worker that owns transformers.js: the chat/summary LLM on WebGPU and Whisper on WebGPU or wasm.
// Only model weights are fetched (from Hugging Face); the ONNX Runtime wasm is self-hosted under /vendor/ort/.
import { env, InterruptableStoppingCriteria, pipeline, TextStreamer, type AutomaticSpeechRecognitionPipeline, type FeatureExtractionPipeline, type TextGenerationPipeline } from '@huggingface/transformers';
import type { Dtype, Msg } from './llm.ts';

env.allowLocalModels = false;
// Off: the wasm cache turns the ORT factory into a blob: URL and import()s it, which a strict script-src blocks.
env.useWasmCache = false;
const ort = (f: string) => new URL(`/vendor/ort/${f}`, self.location.origin).href;
env.backends.onnx.wasm!.wasmPaths = { mjs: ort('ort-wasm-simd-threaded.asyncify.mjs'), wasm: ort('ort-wasm-simd-threaded.asyncify.wasm') };

export type Request =
  | { id: number; type: 'load-chat'; repo: string; dtype: Dtype }
  | { id: number; type: 'generate'; messages: Msg[]; maxTokens: number }
  | { id: number; type: 'load-asr'; repo: string; webgpu: boolean }
  | { id: number; type: 'transcribe'; audio: Float32Array; language?: string }
  | { id: number; type: 'load-embed'; repo: string }
  | { id: number; type: 'embed'; texts: string[] }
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
let asr: { key: string; pipe: Promise<AutomaticSpeechRecognitionPipeline> } | undefined;

const progress = (id: number) => (p: { status: string; loaded?: number; total?: number }) => {
  if (p.status === 'progress_total' && p.total) post({ id, type: 'progress', loaded: p.loaded ?? 0, total: p.total });
};

async function handle(m: Request): Promise<unknown> {
  switch (m.type) {
    case 'load-chat': {
      const key = `${m.repo}:${m.dtype}`;
      if (chat?.key !== key) {
        await chat?.pipe.then((p) => p.dispose()).catch(() => {});
        chat = { key, pipe: pipeline('text-generation', m.repo, { device: 'webgpu', dtype: m.dtype, progress_callback: progress(m.id) }) as Promise<TextGenerationPipeline> };
        chat.pipe.catch(() => { chat = undefined; });
      }
      await chat.pipe;
      return;
    }
    case 'generate': {
      if (!chat) throw new Error('model not loaded');
      const pipe = await chat.pipe;
      stopper.reset();
      const streamer = new TextStreamer(pipe.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: (text: string) => post({ id: m.id, type: 'token', text }) });
      const out = await pipe(m.messages, { max_new_tokens: m.maxTokens, do_sample: false, repetition_penalty: 1.1, streamer, stopping_criteria: stopper });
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
        asr = { key, pipe: pipeline('automatic-speech-recognition', m.repo, { ...opts, progress_callback: progress(m.id) }) as Promise<AutomaticSpeechRecognitionPipeline> };
        asr.pipe.catch(() => { asr = undefined; });
      }
      await asr.pipe;
      return;
    }
    case 'transcribe': {
      if (!asr) throw new Error('model not loaded');
      const pipe = await asr.pipe;
      return pipe(m.audio, { return_timestamps: true, ...(m.language ? { language: m.language, task: 'transcribe' } : {}) });
    }
    case 'load-embed': {
      if (embedder?.key !== m.repo) {
        // q8 = onnx/model_quantized.onnx (~118 MB). The wasm backend keeps WebGPU free for the chat model.
        embedder = { key: m.repo, pipe: pipeline('feature-extraction', m.repo, { device: 'wasm', dtype: 'q8', progress_callback: progress(m.id) }) as Promise<FeatureExtractionPipeline> };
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
