import { motion } from 'motion/react';
import { Send, X } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Dropzone, ErrorNote, FileChip, Thumb, inputCls } from '../components/ui';
import { useSinglePdf } from '../components/pages';
import { buildIndex, buildPrompt, chunkPages, extractCitations, highlight, search, SYSTEM_PROMPT, type Hit } from '../lib/aiRetrieve';
import { checkOutput, createChatModel, getLanguageModel, languageModelAvailability, type Availability } from '../lib/aiBrowser';
import { EngineBadge, usePageTexts } from './AiCommon';

interface Turn {
  id: number;
  question: string;
  hits: Hit[];
  /** Generated answer; absent when the answer is the matching passages themselves. */
  answer?: string;
  cited: number[];
  note?: string;
}

/** Text with `[p.N]` citations turned into buttons that open that page. */
function Cited({ text, pages, onPage }: { text: string; pages: Set<number>; onPage: (p: number) => void }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(/\[[^\]]*\bp(?:p|age|ages)?\.?\s*\d[^\]]*\]/gi)) {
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
  const { pages, ocr, status, error: readError } = usePageTexts(pdf?.doc);
  const [avail, setAvail] = useState<Availability>('unavailable');
  const [useModel, setUseModel] = useState(true);
  const [q, setQ] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState<string>();
  const [preview, setPreview] = useState<number>();
  const endRef = useRef<HTMLDivElement>(null);
  const api = getLanguageModel();

  useEffect(() => { void languageModelAvailability(api).then(setAvail); }, [api]);
  useEffect(() => { setTurns([]); setPreview(undefined); }, [pdf]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, [turns.length]);

  const index = useMemo(() => pages && buildIndex(chunkPages(pages)), [pages]);
  const canModel = !!api && avail !== 'unavailable';
  const generative = canModel && useModel;
  const hasText = !!pages?.some((p) => p.text.trim());

  const ask = async () => {
    const question = q.trim();
    if (!question || !index || busy) return;
    setQ('');
    const hits = search(index, question, 4);
    const turn: Turn = { id: Date.now(), question, hits, cited: [] };
    const finish = (t: Turn) => { setTurns((all) => [...all, t]); if (t.hits[0]) setPreview(t.cited[0] ?? t.hits[0].passage.page); };
    if (!hits.length) { finish({ ...turn, note: 'No passage in this PDF shares a meaningful word with that question. Try different or more specific words.' }); return; }
    if (!generative || !api) { finish(turn); return; }
    try {
      // Created straight from the click: the one-time model download needs user activation.
      setBusy(avail === 'available' ? 'Thinking on this device' : 'Downloading the on-device model (one time) — 0%');
      const session = await createChatModel(api, SYSTEM_PROMPT, { onProgress: (f) => setBusy(`Downloading the on-device model (one time) — ${Math.round(f * 100)}%`) });
      try {
        setBusy('Thinking on this device');
        const answer = checkOutput(await session.prompt(buildPrompt(question, hits))).trim();
        const cited = extractCitations(answer, hits.map((h) => h.passage.page));
        finish({ ...turn, answer, cited: cited.length ? cited : [...new Set(hits.map((h) => h.passage.page))].slice(0, 1) });
      } finally { session.destroy(); }
    } catch (e) {
      finish({ ...turn, note: `The built-in AI couldn’t answer (${(e as Error).message}), so here are the best-matching passages instead.` });
    } finally { setBusy(undefined); }
  };

  if (!pdf) return <><Dropzone onFiles={([f]) => open(f)} /><ErrorNote error={error} /></>;
  const known = new Set(pages?.map((p) => p.page));
  const engineHint = !api ? 'This browser has no built-in language model, so answers are search-based: the best-matching passages of your PDF, ranked with BM25 and shown with page numbers. Nothing is generated.'
    : avail === 'unavailable' ? 'Your browser has the Prompt API but this device can’t run the model, so answers are search-based (best-matching passages, nothing generated).'
    : avail === 'available' ? 'Built-in AI is ready: it will write an answer from the top passages and cite pages.'
    : 'Built-in AI is supported here; the model downloads once (a few GB, kept by the browser) the first time you ask.';

  return (
    <div>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages${ocr ? ` · ${ocr} read with OCR` : ''}`} onRemove={reset} />
      {(status || readError) && <p className="mt-4 text-[13px] text-muted">{status}<ErrorNote error={readError} /></p>}
      {pages && !hasText && <p className="mt-4 text-[14px] text-amber-400">No text found in this PDF, even with OCR.</p>}
      {index && hasText && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div>
            <p className="max-w-[70ch] text-[13px] text-muted">{engineHint}{canModel && (
              <label className="ml-2 inline-flex cursor-pointer items-center gap-1.5 text-faint"><input type="checkbox" checked={useModel} onChange={(e) => setUseModel(e.target.checked)} />use built-in AI</label>
            )}</p>
            <div className="mt-4 space-y-6">
              {turns.map((t) => (
                <motion.div key={t.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
                  <p className="rounded-2xl border border-line bg-surface-2 px-4 py-3 text-[14px] font-medium">{t.question}</p>
                  <div className="mt-3 pl-1">
                    {(t.answer !== undefined || t.hits.length > 0) && <EngineBadge engine={t.answer !== undefined ? 'builtin' : 'extractive'} label={t.answer !== undefined ? 'Answered by built-in AI (on-device)' : 'Search-based — matching passages, not a generated answer'} />}
                    {t.note && <p className="mt-3 text-[13px] text-amber-400">{t.note}</p>}
                    {t.answer !== undefined && <p className="mt-3 text-[14.5px] leading-relaxed whitespace-pre-wrap"><Cited text={t.answer} pages={known} onPage={setPreview} /></p>}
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
              <div ref={endRef} />
            </div>
            <form className="mt-5 flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
              <input className={inputCls} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask something about this PDF…" aria-label="Question" />
              <Button type="submit" busy={!!busy} disabled={!q.trim()}><Send className="size-4" />Ask</Button>
            </form>
            {busy && <p className="mt-2 text-[13px] text-muted">{busy}</p>}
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
