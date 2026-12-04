import { Download, Square, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dropzone, ErrorNote, FileChip, Thumb } from '../components/ui';
import { LangPicker } from '../components/LangPicker';
import { ScanLamp } from '../components/ScanLamp';
import { useSinglePdf } from '../components/pages';
import { baseName, download } from '../lib/pdf';
import { render, type Block } from '../lib/compose';
import { formatMb } from '../lib/llm';
import { fromLocale, language } from '../lib/lang';
import { isRtlText } from '../lib/composeFonts';
import { planUnits, translatePages, type Translated } from '../lib/translate';
import { stopGeneration, translateTexts } from '../lib/localAi';
import { replyLanguage } from '../lib/prefs';
import { OcrPrompt, usePageTexts, useTranslateModel } from './AiCommon';

const name = (code: string) => language(code)?.name ?? code;

export default function TranslatePdf() {
  const { pdf, error, open, reset } = useSinglePdf();
  const { pages, ocr, scans, readScans, status, readingPage, error: readError } = usePageTexts(pdf?.doc);
  const model = useTranslateModel();
  const pref = replyLanguage.use();
  const target = pref !== 'doc' && language(pref)?.m2m ? pref : fromLocale(navigator.language)?.m2m ? fromLocale(navigator.language)!.code : 'en';
  const [busy, setBusy] = useState<{ status: string; page?: number }>();
  const [result, setResult] = useState<Translated>();
  const [failure, setFailure] = useState<string>();
  const stopped = useRef(false);

  useEffect(() => { setResult(undefined); setFailure(undefined); }, [pdf, target]);

  // What the document contains, sentence by sentence, before anything is downloaded.
  const plan = useMemo(() => {
    if (!pages) return undefined;
    const langs = new Map<string, { n: number; translate: boolean }>();
    for (const u of pages.flatMap((p) => planUnits(p.text, target))) if (u.lang !== 'und') langs.set(u.lang, { n: (langs.get(u.lang)?.n ?? 0) + 1, translate: u.translate });
    return [...langs].sort((a, b) => b[1].n - a[1].n);
  }, [pages, target]);
  const toTranslate = plan?.filter(([, v]) => v.translate).reduce((n, [, v]) => n + v.n, 0) ?? 0;

  const run = async () => {
    if (!pages) return;
    stopped.current = false; setFailure(undefined); setResult(undefined);
    try {
      setBusy({ status: 'Preparing the translation model' });
      await model.ensure();
      const r = await translatePages(pages, target, translateTexts, {
        aborted: () => stopped.current,
        onProgress: (done, total, page) => setBusy({ status: `Translating sentence ${done} of ${total}`, page }),
      });
      setResult(r);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setFailure(`Couldn’t translate (${(e as Error).message}).`);
    } finally { setBusy(undefined); }
  };

  const base = pdf ? baseName(pdf.file.name) : 'document';
  const text = result?.pages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join('\n\n') ?? '';
  const savePdf = async () => {
    const blocks: Block[] = [{ kind: 'h1', runs: [{ text: base, style: 'bold' }] }, ...result!.pages.flatMap((p): Block[] => [{ kind: 'h3', runs: [{ text: `Page ${p.page}`, style: 'bold' }] }, { kind: 'p', runs: [{ text: p.text, style: 'reg' }] }])];
    download(await render(blocks, { title: base }), `${base}-${target}.pdf`);
  };
  const saveDocx = async () => {
    const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import('docx');
    const children = result!.pages.flatMap((p) => [
      new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(`Page ${p.page}`)] }),
      new Paragraph({ bidirectional: isRtlText(p.text), children: [new TextRun({ text: p.text, rightToLeft: isRtlText(p.text) })] }),
    ]);
    download(await Packer.toBlob(new Document({ sections: [{ children }] })), `${base}-${target}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  };

  if (!pdf) return <><Dropzone onFiles={([f]) => open(f)} /><ErrorNote error={error} /></>;
  return (
    <div>
      <FileChip file={pdf.file} extra={` · ${pdf.count} pages${ocr ? ` · ${ocr} read with OCR` : ''}`} onRemove={reset} />
      {pdf && scans?.length ? <OcrPrompt doc={pdf.doc} scans={scans} busy={!!status} onRun={(l) => void readScans(l)} /> : null}
      {status && readingPage && <ScanLamp className="mt-5" status={status}><Thumb doc={pdf.doc} page={readingPage} width={160} /></ScanLamp>}
      <ErrorNote error={readError} />
      {pages && !scans?.length && !pages.some((p) => p.text.trim()) && <p className="mt-4 text-[14px] text-amber-400">No text found in this PDF, even with OCR.</p>}
      {plan && plan.length > 0 && (
        <div className="mt-6 max-w-[70ch]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[14px] text-muted">Translate to</span>
            <LangPicker label="Target language" value={target} onChange={(c) => replyLanguage.set(c)} filter={(l) => !!l.m2m} />
          </div>
          <p className="mt-3 text-[13px] text-muted">
            Detected: {plan.map(([l, v]) => `${name(l)} ${v.n}${v.translate ? '' : l === target ? ' (already there)' : ' (no model)'}`).join(' · ')} sentences. Only the ones that need it are translated; numbers, links and codes are kept.
          </p>
          <p className="mt-2 text-[13px] text-muted">
            The M2M-100 translation model (MIT) runs on this device. Only its weights are downloaded, once, from Hugging Face{model.cached ? '' : ` (~${formatMb(model.mb)})`}.
            {!!model.cached && <button className="ml-2 inline-flex items-center gap-1 text-faint hover:text-fg" onClick={() => void model.remove()}><Trash2 className="size-3.5" />Delete the downloaded model ({formatMb(model.cached / 1e6)})</button>}
          </p>
          <div className="mt-4 flex gap-2">
            {busy ? <Button variant="ghost" onClick={() => { stopped.current = true; stopGeneration(); }}><Square className="size-3.5" />Stop</Button>
              : <Button onClick={() => void run()} disabled={!toTranslate}>{toTranslate ? `Translate ${toTranslate} sentence${toTranslate > 1 ? 's' : ''}` : 'Nothing to translate'}</Button>}
          </div>
        </div>
      )}
      {busy && <ScanLamp className="mt-5" status={model.progress?.status ?? busy.status} progress={model.progress?.total ? model.progress.loaded / model.progress.total : undefined}>{busy.page && !model.progress ? <Thumb doc={pdf.doc} page={busy.page} width={160} /> : undefined}</ScanLamp>}
      <ErrorNote error={failure} />
      {result && (
        <div className="mt-6 max-w-[70ch]">
          <p className="text-[14px]">Translated {result.translated} sentence{result.translated === 1 ? '' : 's'} into {name(target)}; kept {result.kept} as they were.</p>
          {Object.entries(result.unsupported).length > 0 && <p className="mt-2 text-[13px] text-amber-400">No translation model for {Object.entries(result.unsupported).map(([l, n]) => `${name(l)} (${n})`).join(', ')}; those sentences are unchanged.</p>}
          <p className="mt-3 max-h-60 overflow-auto rounded-xl border border-line bg-surface p-4 text-[13.5px] leading-relaxed whitespace-pre-wrap" dir="auto">{text}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => void savePdf()}><Download className="size-4" />Download PDF</Button>
            <Button variant="ghost" onClick={() => void saveDocx()}>Download .docx</Button>
            <Button variant="ghost" onClick={() => download(new Blob([`${text}\n`], { type: 'text/plain;charset=utf-8' }), `${base}-${target}.txt`, 'text/plain')}>Download .txt</Button>
          </div>
        </div>
      )}
    </div>
  );
}
