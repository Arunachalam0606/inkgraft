import { motion } from 'motion/react';
import { Send, Square, X } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Dropzone, ErrorNote, FileChip, Thumb, inputCls } from '../components/ui';
import { ScanLamp } from '../components/ScanLamp';
import { useSinglePdf } from '../components/pages';
import { buildIndex, buildPrompt, chunkPages, CITATION, extractCitations, highlight, hybridSearch, isGeneralQuestion, isOffTopic, search, selectContext, SYSTEM_PROMPT, type Hit } from '../lib/aiRetrieve';
import { summarizeExtractive } from '../lib/aiSummarize';
import { checkOutput, createChatModel, getLanguageModel, languageModelAvailability, type Availability, type LanguageModelSession } from '../lib/aiBrowser';
import { BUDGET, chatMessages, chunkChars, mapReduceSummary } from '../lib/llm';
import { embed, EMBED_MODEL, generate, loadEmbedModel, stopGeneration, translateTexts } from '../lib/localAi';
import { replyLanguage, semanticSearch } from '../lib/prefs';
import { language, replyPath } from '../lib/lang';
import { translateAnswer } from '../lib/translate';
import { LangPicker } from '../components/LangPicker';
import { EngineBadge, EnginePicker, LocalModelPanel, useEngine, useLocalModel, OcrPrompt, usePageTexts, useTranslateModel, type Engine } from './AiCommon';

interface Turn {
  id: number;
  question: string;
  hits: Hit[];
  engine: Engine;
  /** Generated answer; absent when the answer is the matching passages themselves. */
  answer?: string;
  cited: number[];
  note?: string;
  /** How much of the document the answer was based on. */
  basis?: string;
  /** Key sentences shown when search-only mode has nothing specific to show. */
  keySentences?: string[];
}

/** Room for the document in one prompt, leaving space for the question, instructions and some history. */
const WHOLE_DOC_CHARS = chunkChars() - 1500;

const BADGE: Record<Engine, string> = { builtin: 'Answered by built-in AI (on-device)', local: 'Answered by the local model (on-device, WebGPU)', extractive: 'Search-based — text from the PDF, not a generated answer' };

/** Text with `[p.N]` / `(p.N)` citations turned into buttons that open that page. */
function Cited({ text, pages, onPage }: { text: string; pages: Set<number>; onPage: (p: number) => void }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(CITATION)) {
    parts.push(text.slice(last, m.index));
    parts.push(...[...m[0].matchAll(/\d+/g)].map((n, i) => pages.has(Number(n[0]))
      ? <button key={`${m.index}-${i}`} onClick={() => onPage(Number(n[0]))} className="mx-0.5 rounded-md border border-line-strong px-1.5 text-[12px] text-accent hover:bg-surface-2">p.{n[0]}</button>
      : <Fragment key={`${m.index}-${i}`}>{`p.${n[0]} `}</Fragment>));
    last = m.index + m[0].length;
  }
  parts.push(text.slice(last));
  return <>{parts}</>;
}

export default function AiChat() {
  const { pdf, error, open, reset } = useSinglePdf();
  const { pages, ocr, scans, readScans, status, readingPage, error: readError } = usePageTexts(pdf?.doc);
  const [avail, setAvail] = useState<Availability>('unavailable');
  const [q, setQ] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState<{ question: string; answer: string }>();
  const [busy, setBusy] = useState<string>();
  const [preview, setPreview] = useState<number>();
  const endRef = useRef<HTMLDivElement>(null);
  const session = useRef<LanguageModelSession>(undefined);
  const docSummary = useRef<string>(undefined);
  const vectors = useRef<{ index: unknown; vecs: number[][] }>(undefined);
  const semantic = semanticSearch.use();
  const api = getLanguageModel();
  const local = useLocalModel();
  const reply = replyLanguage.use();
  const translator = useTranslateModel();

  useEffect(() => { void languageModelAvailability(api).then(setAvail); }, [api]);
  // A new PDF starts a new conversation; the built-in session holds the old one's memory, so it goes too.
  useEffect(() => { setTurns([]); setPreview(undefined); docSummary.current = undefined; return () => { session.current?.destroy(); session.current = undefined; }; }, [pdf]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [turns.length, pending?.answer.length]);

  const index = useMemo(() => pages && buildIndex(chunkPages(pages)), [pages]);
  const canModel = !!api && avail !== 'unavailable';
  const [engine, setEngine] = useEngine(canModel, local);
  const hasText = !!pages?.some((p) => p.text.trim());
  const docText = pages?.map((p) => p.text).join('\n\n') ?? '';

  const ask = async () => {
    const question = q.trim();
    if (!question || !index || busy) return;
    setQ('');
    // A follow-up like "and in Europe?" shares no words with the passages; search with the previous question too.
    const prev = turns.at(-1)?.question;
    // Meaning-based search: loads the embedding model on first use and embeds each passage once per PDF. Any failure falls back to BM25.
    let hits: Hit[] | undefined;
    let offTopic = false;
    if (semantic) {
      try {
        setBusy(`Loading the meaning-based search model (one time, ~${EMBED_MODEL.mb} MB)`);
        await loadEmbedModel({ onProgress: (l, t) => t && setBusy(`Downloading the meaning-based search model · ${Math.round((l / t) * 100)}%`) });
        if (vectors.current?.index !== index) {
          const vecs: number[][] = [];
          for (let i = 0; i < index.passages.length; i += 16) {
            setBusy(`Indexing the document by meaning · ${Math.min(i + 16, index.passages.length)} of ${index.passages.length} passages`);
            vecs.push(...await embed(index.passages.slice(i, i + 16).map((p) => p.text), 'passage'));
          }
          vectors.current = { index, vecs };
        }
        const [qv] = await embed([prev && question.length < 25 ? `${prev} ${question}` : question], 'query');
        offTopic = isOffTopic(index, question, qv, vectors.current.vecs);
        hits = offTopic ? [] : hybridSearch(index, question, qv, vectors.current.vecs, 4);
      } catch { /* BM25 below */ } finally { setBusy(undefined); }
    }
    hits ??= search(index, question, 4);
    if (!hits.length && prev && !offTopic) hits = search(index, `${prev} ${question}`, 4);
    const turn: Turn = { id: Date.now(), question, hits, engine: 'extractive', cited: [] };
    const finish = (t: Turn) => { setTurns((all) => [...all, t]); const pg = t.cited[0] ?? t.hits[0]?.passage.page; if (pg) setPreview(pg); };
    const withAnswer = (answer: string, e: Engine): Turn => {
      const cited = extractCitations(answer, pages!.map((p) => p.page));
      return { ...turn, engine: e, answer, cited: cited.length ? cited : [...new Set(hits.map((h) => h.passage.page))].slice(0, 1) };
    };
    const general = isGeneralQuestion(question);
    if (engine === 'extractive') {
      if (hits.length && !general) { finish(turn); return; }
      const key = summarizeExtractive(docText, 'short').sentences;
      finish({ ...turn, hits: [], keySentences: key, note: general ? undefined : offTopic ? 'Nothing in this PDF closely matches that question, so here is what the document is about instead.' : 'No passage uses those words, so here is what the document is about instead. Turn on meaning-based search or use a generative engine for questions phrased in other words.' });
      return;
    }
    const ctx = selectContext(index, question, hits, WHOLE_DOC_CHARS);
    let context = ctx.hits;
    const basis = ctx.mode === 'whole' ? `Read the whole document (${pages!.length} page${pages!.length > 1 ? 's' : ''})` : ctx.mode === 'search' ? `Read the ${hits.length} best-matching passage${hits.length > 1 ? 's' : ''}` : 'Read a summary of the whole document';
    try {
      if (ctx.mode === 'summary' && !docSummary.current) {
        if (engine === 'local') {
          await local.ensure();
          setPending({ question, answer: '' });
          docSummary.current = await mapReduceSummary(docText, (m, max) => generate(m, max), { length: 'long', bullets: true, onStep: (i, n) => setBusy(`Long document · summarizing part ${i + 1} of ${n} first`), onFinal: () => setBusy('Long document · combining the summary') });
        } else docSummary.current = summarizeExtractive(docText, 'long').sentences.join(' ');
      }
      if (ctx.mode === 'summary') context = [{ passage: { id: -1, page: 0, text: docSummary.current! }, score: 0 }];
      if (engine === 'builtin') {
        // Created straight from the click: the one-time model download needs user activation. One session per PDF = memory.
        setBusy(avail === 'available' ? 'Thinking on this device' : 'Downloading the on-device model (one time) · 0%');
        session.current ??= await createChatModel(api!, SYSTEM_PROMPT, { onProgress: (f) => setBusy(`Downloading the on-device model (one time) · ${Math.round(f * 100)}%`) });
        setBusy('Thinking on this device');
        finish({ ...withAnswer(checkOutput(await session.current.prompt(buildPrompt(question, context))).trim(), 'builtin'), basis });
      } else {
        await local.ensure();
        setBusy(`${basis} · writing the answer`);
        setPending({ question, answer: '' });
        const history = turns.filter((t) => t.answer !== undefined).map((t) => ({ question: t.question, answer: t.answer! }));
        // Languages the model writes poorly are answered in English, then translated with the citations left alone.
        const path = replyPath(reply, local.model.direct);
        let answer = (await generate(chatMessages(history, question, context, BUDGET.input, path === 'translate' ? 'en' : reply), BUDGET.chatOut, { onToken: (t) => setPending((p) => p && { ...p, answer: p.answer + t }) })).trim();
        const how = reply === 'doc' ? '' : path === 'direct' ? ` · Reply in ${language(reply)?.name}, written by the model` : ` · Reply in ${language(reply)?.name}, translated from English`;
        if (path === 'translate') {
          setBusy('Translating the answer');
          await translator.ensure();
          answer = await translateAnswer(answer, 'en', reply, translateTexts);
        }
        finish({ ...withAnswer(answer, 'local'), basis: basis + how });
      }
    } catch (e) {
      finish({ ...turn, note: `The ${engine === 'builtin' ? 'built-in AI' : 'local model'} couldn’t answer (${(e as Error).message}), so here are the best-matching passages instead.` });
    } finally { setBusy(undefined); setPending(undefined); }
  };

  if (!pdf) return <><Dropzone onFiles={([f]) => open(f)} /><ErrorNote error={error} /></>;
  const known = new Set(pages?.map((p) => p.page));
  const engineHint = engine === 'builtin'
    ? (avail === 'available' ? 'Built-in AI is ready: it writes an answer from the top passages, cites pages and remembers this conversation.' : 'Built-in AI is supported here; the browser downloads its model once (a few GB) the first time you ask.')
    : engine === 'local' ? 'A small language model on your GPU writes the answer from the best-matching passages, cites pages, and remembers earlier questions in this conversation.'
    : local.gpu && !local.gpu.webgpu && !canModel ? 'This browser has no built-in language model and no WebGPU, so answers are search-based: the best-matching passages of your PDF, ranked with BM25 and shown with page numbers. Nothing is generated.'
    : 'Search-based: the best-matching passages of your PDF, ranked with BM25 and shown with page numbers. Nothing is generated.';
  const needsDownload = engine === 'local' && !local.cached && !local.loaded;

  return (
    <div>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages${ocr ? ` · ${ocr} read with OCR` : ''}`} onRemove={reset} />
      {pdf && scans?.length ? <OcrPrompt doc={pdf.doc} scans={scans} busy={!!status} onRun={(l) => void readScans(l)} /> : null}
      {status && readingPage && <ScanLamp className="mt-5" status={status}><Thumb doc={pdf.doc} page={readingPage} width={160} /></ScanLamp>}
      <ErrorNote error={readError} />
      {pages && !hasText && !scans?.length && <p className="mt-4 text-[14px] text-amber-400">No text found in this PDF, even with OCR.</p>}
      {index && hasText && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div>
            <EnginePicker engine={engine} onChange={setEngine} builtin={canModel} local={local} fallbackLabel="Search only" />
            <p className="mt-3 max-w-[70ch] text-[13px] text-muted">{engineHint}</p>
            {engine === 'local' && <LocalModelPanel local={local} />}
            <label className="mt-3 flex items-center gap-2 text-[13px] text-muted">
              <input type="checkbox" checked={semantic} onChange={(e) => semanticSearch.set(e.target.checked)} className="accent-accent" />
              Meaning-based search (any language, ~{EMBED_MODEL.mb} MB once)
            </label>
            {engine === 'local' && (
              <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-muted">
                Reply language
                <LangPicker label="Reply language" value={reply} onChange={(c) => replyLanguage.set(c)} extra={[{ value: 'doc', label: 'Same as the document' }]} />
                {replyPath(reply, local.model.direct) === 'translate' && <span className="text-faint">answered in English, then translated (~{translator.mb} MB model, once)</span>}
              </div>
            )}
            <div className="mt-4 space-y-6">
              {turns.map((t) => (
                <motion.div key={t.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
                  <p className="rounded-2xl border border-line bg-surface-2 px-4 py-3 text-[14px] font-medium">{t.question}</p>
                  <div className="mt-3 pl-1">
                    {(t.answer !== undefined || t.hits.length > 0 || t.keySentences) && <EngineBadge engine={t.engine} label={BADGE[t.engine]} />}
                    {t.note && <p className="mt-3 text-[13px] text-amber-400">{t.note}</p>}
                    {t.answer !== undefined && <p className="mt-3 text-[14.5px] leading-relaxed whitespace-pre-wrap"><Cited text={t.answer} pages={known} onPage={setPreview} /></p>}
                    {t.basis && <p className="mt-2 text-[12px] text-faint">{t.basis}</p>}
                    {t.keySentences && <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[14px] leading-relaxed">{t.keySentences.map((k, i) => <li key={i}>{k}</li>)}</ul>}
                    {t.hits.length > 0 && (
                      <ol className="mt-3 space-y-2">
                        {t.hits.map((h) => (
                          <li key={h.passage.id} className="rounded-xl border border-line bg-surface p-3.5">
                            <button onClick={() => setPreview(h.passage.page)} className={`mb-1.5 rounded-md border px-1.5 text-[12px] hover:bg-surface-2 ${t.cited.includes(h.passage.page) ? 'border-accent text-accent' : 'border-line-strong text-muted'}`}>Page {h.passage.page}</button>
                            <p className="text-[13.5px] leading-relaxed text-muted">{highlight(h.passage.text, t.question).map((s, i) => s.hit ? <mark key={i} className="rounded bg-accent/25 px-0.5 text-fg">{s.text}</mark> : <Fragment key={i}>{s.text}</Fragment>)}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                </motion.div>
              ))}
              {pending && (
                <div>
                  <p className="rounded-2xl border border-line bg-surface-2 px-4 py-3 text-[14px] font-medium">{pending.question}</p>
                  <ScanLamp wide className="mt-3" status={busy}>
                    <p className="min-h-16 rounded-xl border border-line bg-surface p-4 text-[14.5px] leading-relaxed whitespace-pre-wrap text-muted">{pending.answer || ' '}</p>
                  </ScanLamp>
                </div>
              )}
              <div ref={endRef} />
            </div>
            <form className="mt-5 flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
              <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder={turns.length ? 'Ask a follow-up…' : 'Ask something about this PDF…'} aria-label="Question" />
              {pending
                ? <Button variant="ghost" onClick={stopGeneration}><Square className="size-3.5" />Stop</Button>
                : <Button type="submit" busy={!!busy} disabled={!q.trim() || needsDownload || !!local.progress}><Send className="size-4" />Ask</Button>}
            </form>
            {busy && !pending && <p className="mt-2 font-mono text-[12px] text-muted">{busy}</p>}
          </div>
          <aside className="lg:sticky lg:top-6 lg:self-start">
            {preview !== undefined ? (
              <div>
                <div className="mb-2 flex items-center justify-between text-[13px] text-muted">
                  <span>Page {preview} of {pdf.count}</span>
                  <button onClick={() => setPreview(undefined)} aria-label="Close preview" className="rounded p-1 hover:bg-surface-2"><X className="size-4" /></button>
                </div>
                <Thumb key={preview} doc={pdf.doc} page={preview} width={300} />
              </div>
            ) : <p className="text-[13px] text-faint">Click a page citation to see that page here.</p>}
          </aside>
        </div>
      )}
    </div>
  );
}
