import { useCallback, useEffect, useState } from 'react';
import { Cpu, Search, Sparkles, Trash2 } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { pageText } from './Extract';
import { ocrWords, ocrWorker } from '../lib/raster';
import { Button, Group, Segmented } from '../components/ui';
import { ScanLamp } from '../components/ScanLamp';
import { CHAT_MODELS, formatMb, pickDtype } from '../lib/llm';
import { cachedSize, deleteCached, gpuInfo, isChatLoaded, loadChatModel, loadTranslateModel, TRANSLATE_MODEL, type GpuInfo } from '../lib/localAi';
import { localModelSize } from '../lib/prefs';

export interface PageText { page: number; text: string }

/** Text of every page; pages with no selectable text (scans) are read with on-device OCR. */
export async function readPages(doc: PDFDocumentProxy, onStatus: (s: string, page: number) => void, alive: () => boolean): Promise<{ pages: PageText[]; ocr: number }> {
  const pages: PageText[] = [];
  let ocr = 0;
  let worker: Awaited<ReturnType<typeof ocrWorker>> | undefined;
  try {
    for (let n = 1; n <= doc.numPages && alive(); n++) {
      onStatus(`Reading page ${n} of ${doc.numPages}`, n);
      let text = await pageText(doc, n);
      if (!text.trim()) {
        onStatus(`Page ${n} of ${doc.numPages} is a scan · reading it with on-device OCR`, n);
        worker ??= await ocrWorker();
        text = (await ocrWords(doc, n, worker)).map((w) => w.text).join(' ');
        ocr++;
      }
      pages.push({ page: n, text });
    }
  } finally { await worker?.terminate(); }
  return { pages, ocr };
}

/** Loads the page texts of an open PDF once; `status`/`readingPage` are set while reading. */
export function usePageTexts(doc?: PDFDocumentProxy) {
  const [state, setState] = useState<{ pages: PageText[]; ocr: number }>();
  const [status, setStatus] = useState<{ text: string; page: number }>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    setState(undefined); setError(undefined);
    if (!doc) return;
    let alive = true;
    readPages(doc, (text, page) => alive && setStatus({ text, page }), () => alive)
      .then((r) => alive && setState(r))
      .catch((e: Error) => alive && setError(`Couldn’t read the text: ${e.message}`))
      .finally(() => alive && setStatus(undefined));
    return () => { alive = false; };
  }, [doc]);
  return { ...state, status: status?.text, readingPage: status?.page, error };
}

/** The on-device translation model (M2M-100): download progress, cached size, and delete. Loads on first use. */
export function useTranslateModel() {
  const [cached, setCached] = useState(0);
  const [progress, setProgress] = useState<{ loaded: number; total: number; status: string }>();
  const refresh = useCallback(() => cachedSize(TRANSLATE_MODEL.repo, TRANSLATE_MODEL.file).then(setCached), []);
  useEffect(() => { void refresh(); }, [refresh]);
  const ensure = async () => {
    const verb = cached ? 'Loading' : 'Downloading';
    setProgress({ loaded: 0, total: 0, status: `${verb} the translation model (${TRANSLATE_MODEL.label})` });
    try {
      await loadTranslateModel({ onProgress: (loaded, total) => setProgress({ loaded, total, status: `${verb} the translation model · ${formatMb(loaded / 1e6)} of ${formatMb(total / 1e6)}` }) });
    } finally { setProgress(undefined); void refresh(); }
  };
  const remove = async () => { await deleteCached(TRANSLATE_MODEL.repo); await refresh(); };
  return { cached, progress, ensure, remove, mb: TRANSLATE_MODEL.mb };
}
export type TranslateModel = ReturnType<typeof useTranslateModel>;

/** Engines in priority order: the browser's own model, a WebGPU model we download, then the non-generative fallback. */
export type Engine = 'builtin' | 'local' | 'extractive';

const BADGE: Record<Engine, typeof Cpu> = { builtin: Cpu, local: Sparkles, extractive: Search };

/** Says which engine produced a result, so nobody mistakes a search or a ranking for a generative model. */
export function EngineBadge({ engine, label }: { engine: Engine; label: string }) {
  const Icon = BADGE[engine];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] ${engine !== 'extractive' ? 'border-accent/50 text-fg' : 'border-line-strong text-muted'}`}>
      <Icon className="size-3.5" />{label}
    </span>
  );
}

/**
 * State of the downloadable WebGPU chat model: adapter support, which model (standard / Lite), whether its weights are
 * already in Cache Storage, download progress. `ensure()` loads it into the worker (from the cache when possible).
 */
export function useLocalModel() {
  const [gpu, setGpu] = useState<GpuInfo>();
  const size = localModelSize.use();
  const model = CHAT_MODELS[size];
  const dtype = pickDtype(model, !!gpu?.f16);
  const [cached, setCached] = useState(0);
  const [progress, setProgress] = useState<{ loaded: number; total: number; status: string }>();
  const [error, setError] = useState<string>();
  const [, rerender] = useState(0);

  useEffect(() => { void gpuInfo().then(setGpu); }, []);
  const refresh = useCallback(() => cachedSize(model.repo, model.weights[dtype]!.file).then(setCached), [model, dtype]);
  useEffect(() => { if (gpu?.webgpu) void refresh(); }, [gpu, refresh]);

  const loaded = isChatLoaded(model.repo, dtype);
  const ensure = async () => {
    if (isChatLoaded(model.repo, dtype)) return;
    setError(undefined);
    const verb = cached ? 'Loading' : 'Downloading';
    setProgress({ loaded: 0, total: 0, status: `${verb} ${model.label}${cached ? ' from this device' : ''}` });
    try {
      await loadChatModel(model.repo, dtype, {
        onProgress: (loaded, total) => setProgress({ loaded, total, status: `${verb} ${model.label} · ${formatMb(loaded / 1e6)} of ${formatMb(total / 1e6)}` }),
      });
      rerender((n) => n + 1);
    } catch (e) {
      setError(`The local model couldn’t load (${(e as Error).message}). Try Lite, or use another engine.`);
      throw e;
    } finally {
      setProgress(undefined);
      void refresh();
    }
  };
  const remove = async () => { await deleteCached(model.repo); await refresh(); };
  return { gpu, size, model, dtype, mb: model.weights[dtype]!.mb, cached, loaded, progress, error, ensure, remove };
}
export type LocalModel = ReturnType<typeof useLocalModel>;

/** Engine choice, defaulting to the best available one; the non-generative fallback is always offered. */
export function useEngine(builtinAvailable: boolean, local: LocalModel) {
  const best: Engine = builtinAvailable ? 'builtin' : local.gpu?.webgpu ? 'local' : 'extractive';
  const [picked, setPicked] = useState<Engine>();
  const engine = picked && (picked !== 'builtin' || builtinAvailable) && (picked !== 'local' || local.gpu?.webgpu) ? picked : best;
  return [engine, setPicked] as const;
}

export function EnginePicker({ engine, onChange, builtin, local, fallbackLabel }: { engine: Engine; onChange: (e: Engine) => void; builtin: boolean; local: LocalModel; fallbackLabel: string }) {
  const options: { value: Engine; label: string }[] = [
    ...(builtin ? [{ value: 'builtin' as const, label: 'Built-in AI' }] : []),
    ...(local.gpu?.webgpu ? [{ value: 'local' as const, label: 'Local model' }] : []),
    { value: 'extractive', label: fallbackLabel },
  ];
  return options.length > 1 ? <Group label="Engine"><Segmented id="engine" value={engine} onChange={onChange} options={options} /></Group> : null;
}

/** Download / cached / delete controls for the WebGPU model, with the scan lamp while it downloads. */
export function LocalModelPanel({ local }: { local: LocalModel }) {
  const { model, mb, cached, loaded, progress, error } = local;
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="mt-4 rounded-2xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-end gap-4">
        <Group label="Model">
          <Segmented id="model" value={local.size} onChange={(v) => localModelSize.set(v)} options={[
            { value: 'standard', label: `Standard · ${formatMb(CHAT_MODELS.standard.weights[pickDtype(CHAT_MODELS.standard, !!local.gpu?.f16)]!.mb)}` },
            { value: 'lite', label: `Lite · ${formatMb(CHAT_MODELS.lite.weights[pickDtype(CHAT_MODELS.lite, !!local.gpu?.f16)]!.mb)}` },
          ]} />
        </Group>
        {!progress && (cached || loaded ? (
          <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted">
            <span>{cached
              ? `${loaded ? 'Loaded and ready' : 'Downloaded'} · ${formatMb((cached > 1 ? cached : mb * 1e6) / 1e6)} kept on this device`
              : 'Loaded for this session · the browser didn’t keep a copy (private window or storage full), so it downloads again next time'}</span>
            {!!cached && (confirm
              ? <><Button variant="ghost" onClick={async () => { await local.remove(); setConfirm(false); }}>Delete it</Button><button className="text-faint hover:text-fg" onClick={() => setConfirm(false)}>Keep</button></>
              : <Button variant="ghost" onClick={() => setConfirm(true)}><Trash2 className="size-4" />Delete model</Button>)}
          </div>
        ) : <Button onClick={() => void local.ensure().catch(() => {})}>Download model (~{formatMb(mb)}, once)</Button>)}
      </div>
      <p className="mt-3 max-w-[70ch] text-[12.5px] text-faint">
        {model.label} runs on your GPU (WebGPU, {local.dtype}). Your PDF never leaves this device: only the model weights are downloaded, from Hugging Face, and the browser keeps them for next time.
        {local.size === 'standard' && ' Choose Lite on older or integrated graphics.'}
      </p>
      {progress && <ScanLamp className="mt-4" status={progress.status} progress={progress.total ? progress.loaded / progress.total : undefined} />}
      {error && <p className="mt-3 text-[13px] text-amber-400">{error}</p>}
    </div>
  );
}
