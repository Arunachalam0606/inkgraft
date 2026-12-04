import { motion } from 'motion/react';
import { Square, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, Dropzone, ErrorNote, Field, FileChip, Group, Segmented, inputCls } from '../components/ui';
import { ScanLamp } from '../components/ScanLamp';
import { baseName, download } from '../lib/pdf';
import { render } from '../lib/compose';
import { language as langInfo } from '../lib/lang';
import { LangPicker } from '../components/LangPicker';
import { dominantLang, translateAnswer } from '../lib/translate';
import { replyLanguage } from '../lib/prefs';
import { useTranslateModel } from './AiCommon';
import { formatMb } from '../lib/llm';
import { cleanSegments, findPauses, formatTime, parseTranscript, planWindows, RATE, toMono16k, toParagraphs, toSegments, transcriptBlocks, transcriptText, type Segment } from '../lib/audio';
import { cachedSize, deleteCached, gpuInfo, loadAsrModel, transcribe, translateTexts } from '../lib/localAi';

const WHISPER = 'onnx-community/whisper-base';
/** Download per backend (weights + tokenizer/config): fp32 encoder + q4 decoder on WebGPU, the int8 pair on wasm. */
const WHISPER_MB = { webgpu: 209, wasm: 80 };
const WHISPER_FILE = { webgpu: 'onnx/encoder_model.onnx', wasm: 'onnx/encoder_model_quantized.onnx' };

/** Decode whatever the browser can play, straight to 16 kHz (decodeAudioData resamples to the context's rate). */
async function decode(file: File): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, RATE);
  const buf = await ctx.decodeAudioData(await file.arrayBuffer());
  return toMono16k(Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i)), buf.sampleRate);
}

export default function AudioToPdf() {
  const [file, setFile] = useState<File>();
  const [pcm, setPcm] = useState<Float32Array>();
  const [error, setError] = useState<string>();
  const [webgpu, setWebgpu] = useState<boolean>();
  const [cached, setCached] = useState(0);
  const [language, setLanguage] = useState('auto');
  const [toEnglish, setToEnglish] = useState(false);
  const pref = replyLanguage.use();
  const target = pref !== 'doc' && langInfo(pref)?.m2m ? pref : 'en';
  const translator = useTranslateModel();
  const [stamps, setStamps] = useState(true);
  const [busy, setBusy] = useState<{ status: string; progress?: number }>();
  const [text, setText] = useState('');
  const [done, setDone] = useState(false);
  const stopped = useRef(false);

  const backend = webgpu ? 'webgpu' : 'wasm';
  const refresh = () => cachedSize(WHISPER, WHISPER_FILE[backend]).then(setCached);
  useEffect(() => { void gpuInfo().then((g) => setWebgpu(g.webgpu)); }, []);
  useEffect(() => { if (webgpu !== undefined) void cachedSize(WHISPER, WHISPER_FILE[webgpu ? 'webgpu' : 'wasm']).then(setCached); }, [webgpu]);

  const open = async (f: File) => {
    setFile(f); setPcm(undefined); setError(undefined); setText(''); setDone(false);
    setBusy({ status: 'Decoding the audio on this device' });
    try { setPcm(await decode(f)); } catch {
      setError('This browser can’t decode that file. MP3, M4A/AAC, WAV, OGG and WebM usually work; try converting it to one of those.');
    } finally { setBusy(undefined); }
  };
  const reset = () => { stopped.current = true; setFile(undefined); setPcm(undefined); setText(''); setDone(false); setError(undefined); };

  const run = async () => {
    if (!pcm) return;
    stopped.current = false;
    setError(undefined); setText(''); setDone(false);
    try {
      setBusy({ status: `${cached ? 'Loading' : 'Downloading'} Whisper base` });
      await loadAsrModel(WHISPER, !!webgpu, { onProgress: (l, t) => setBusy({ status: `Downloading Whisper base · ${formatMb(l / 1e6)} of ${formatMb(t / 1e6)}`, progress: l / t }) });
      void refresh();
      const windows = planWindows(pcm);
      const pauses = findPauses(pcm);
      const total = pcm.length / RATE;
      const segs: Segment[] = [];
      for (const [i, w] of windows.entries()) {
        if (stopped.current) break;
        setBusy({ status: `Transcribing ${formatTime(w.start / RATE)} of ${formatTime(total)} · part ${i + 1} of ${windows.length}`, progress: w.start / pcm.length });
        if (w.silent) continue;
        const out = await transcribe(pcm.slice(w.start, w.end), language === 'auto' ? undefined : langInfo(language)?.whisper, toEnglish);
        segs.push(...toSegments(out.chunks ?? [{ timestamp: [0, null], text: out.text }], w.start / RATE, (w.end - w.start) / RATE));
        setText(transcriptText(toParagraphs(cleanSegments(segs), { pauses })));
      }
      if (!segs.length) setError(stopped.current ? undefined : 'No speech was recognised in this file.');
      setDone(true);
    } catch (e) {
      setError(`Transcription failed: ${(e as Error).message}`);
    } finally { setBusy(undefined); }
  };

  const paras = parseTranscript(text);
  const translateTranscript = async () => {
    stopped.current = false; setError(undefined);
    try {
      setBusy({ status: 'Preparing the translation model' });
      await translator.ensure();
      const out = [];
      for (const [i, p] of paras.entries()) {
        if (stopped.current) break;
        setBusy({ status: `Translating paragraph ${i + 1} of ${paras.length}`, progress: i / paras.length });
        const from = dominantLang(p.text);
        out.push(from === 'und' || from === target || !langInfo(from)?.m2m ? p : { ...p, text: await translateAnswer(p.text, from, target, translateTexts) });
      }
      setText(transcriptText(out));
    } catch (e) { setError(`Translation failed: ${(e as Error).message}`); } finally { setBusy(undefined); }
  };
  const savePdf = async () => {
    const title = file ? baseName(file.name) : 'Transcript';
    download(await render(transcriptBlocks(paras, { title, timestamps: stamps }), { title }), `${title}-transcript.pdf`);
  };

  if (!file) return (
    <>
      <Dropzone onFiles={([f]) => void open(f)} accept="audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.webm,.flac" label="Drop an audio file here or click to choose" hint="MP3, M4A, WAV, OGG, WebM — anything this browser can play. Stays on this device." />
      <ErrorNote error={error} />
    </>
  );

  return (
    <div>
      <FileChip file={file} extra={pcm ? ` · ${formatTime(pcm.length / RATE)}` : ''} onRemove={reset} />
      <ErrorNote error={error} />
      {pcm && (
        <>
          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <Group label="Spoken language">
              <div className="flex flex-wrap items-center gap-3">
                <LangPicker label="Spoken language" value={language} onChange={setLanguage} extra={[{ value: 'auto', label: 'Detect' }]} filter={(l) => !!l.whisper} />
                <label className="flex items-center gap-2 text-[13px] text-muted"><input type="checkbox" className="accent-accent" checked={toEnglish} onChange={(e) => setToEnglish(e.target.checked)} />Write it in English (Whisper)</label>
              </div>
            </Group>
            <Group label="PDF"><Segmented id="stamps" value={stamps ? 'on' : 'off'} onChange={(v) => setStamps(v === 'on')} options={[{ value: 'on', label: 'With timestamps' }, { value: 'off', label: 'Text only' }]} /></Group>
          </div>
          <p className="mt-4 max-w-[70ch] text-[13px] text-muted">
            Whisper base transcribes on this device ({webgpu ? 'WebGPU' : 'WebAssembly, no WebGPU here, so it is slower'}). The audio never leaves your browser; only the speech model is downloaded once from Hugging Face{cached ? '' : ` (~${formatMb(WHISPER_MB[backend])})`}.
            {!!cached && <button className="ml-2 inline-flex items-center gap-1 text-faint hover:text-fg" onClick={async () => { await deleteCached(WHISPER); await refresh(); }}><Trash2 className="size-3.5" />Delete the downloaded model ({formatMb(cached / 1e6)})</button>}
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <Button onClick={run} disabled={!!busy}>{done ? 'Transcribe again' : 'Transcribe'}</Button>
            {busy && <Button variant="ghost" onClick={() => { stopped.current = true; }}><Square className="size-3.5" />Stop</Button>}
          </div>
        </>
      )}
      {busy && (
        <ScanLamp wide={!!text} className="mt-6" status={busy.status} progress={busy.progress}>
          {text ? <p className="max-h-80 overflow-hidden rounded-2xl border border-line bg-surface p-5 text-[14px] leading-relaxed whitespace-pre-wrap text-muted">{text}</p> : undefined}
        </ScanLamp>
      )}
      {!busy && text && (
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="mt-6">
          <Field label="Transcript" hint="Edit freely. Paragraphs are separated by a blank line; a leading [m:ss] is the paragraph's time.">
            <textarea className={`${inputCls} min-h-80 font-[inherit] leading-relaxed`} value={text} onChange={(e) => setText(e.target.value)} aria-label="Transcript" />
          </Field>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-muted">
            Translate the transcript to
            <LangPicker label="Translate to" value={target} onChange={(c) => replyLanguage.set(c)} filter={(l) => !!l.m2m} />
            <Button variant="ghost" onClick={() => void translateTranscript()}>Translate</Button>
            <span className="text-faint">{translator.cached ? 'translation model ready' : `~${translator.mb} MB model, once`}</span>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => void savePdf()} disabled={!paras.length}>Download PDF</Button>
            <Button variant="ghost" onClick={() => download(new Blob([`${text}\n`], { type: 'text/plain;charset=utf-8' }), `${baseName(file.name)}-transcript.txt`, 'text/plain')}>Download .txt</Button>
          </div>
        </motion.div>
      )}
    </div>
  );
}
