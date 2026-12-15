import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, Done, Dropzone, ErrorNote, FileChip, Group, Segmented, Select, Switch, inputCls } from '../components/ui';
import { FormatPicker } from '../components/ExportFormat';
import { ScanReview } from '../components/ScanReview';
import { exportPdf, type ExportFormat } from '../lib/exportFormats';
import { BeforeAfter, useFilterPages } from '../components/Filters';
import { LangPicker } from '../components/LangPicker';
import { ScanLamp } from '../components/ScanLamp';
import { Workspace } from '../components/Workspace';
import { language } from '../lib/lang';
import { loadOcrManifest, ocrBytes, ocrLanguages, tesseractCodes, type OcrManifest } from '../lib/ocrLangs';
import { baseName, download, formatBytes, openPdf, renderPage, toCanvas } from '../lib/pdf';
import { handoff, navigate } from '../lib/router';
import { cachedSize, deleteCached, loadOcrModel, OCR_MODEL, readImage } from '../lib/localAi';
import { applyEdits, changeMarks, confirmChoice, confirmSummary, itemChoice, type Choice, type ItemKind } from '../lib/rebuild';
import { askSecondReader, readScan, writeScan, type CleanPlan, type Edits, type ReviewWord, type Scan } from '../lib/rebuildPdf';
import type { PDFDocumentProxy } from 'pdfjs-dist';

const PREVIEW_DPI = 100;
const ACCEPT = 'application/pdf,.pdf,image/jpeg,image/png,image/webp';
const KIND: Record<ItemKind, string> = { word: 'Unsure word', dust: 'Looks like dust', dot: 'Small dot or mark', symbol: 'Mark the reader could not read', image: 'Picture, logo, stamp or signature', junk: 'Scanner-edge junk line', edge: 'Marks off the sheet or at its edge', group: 'Small marks', rule: 'Dashed line, can be drawn straight', drawing: 'Drawing' };
const CHOICE: Record<Choice, string> = { picture: 'Keep as picture', dust: 'It is dust, remove', text: 'Type it as text', rule: 'Use the straight line' };
const dustLabel = (k: ItemKind) => (k === 'junk' ? 'It is junk, remove' : k === 'group' ? 'They are dust, remove all' : k === 'edge' ? 'Remove the edge marks' : CHOICE.dust);

export function CleanScan() {
  // a hand-off left over from an abandoned click must not open later
  useEffect(() => { handoff.file = undefined; }, []);
  const { files, pages, cur, setCur, before, error, setError, loading, open, reset } = useFilterPages(PREVIEW_DPI);
  const [manifest, setManifest] = useState<OcrManifest>();
  const [langs, setLangs] = useState<string[]>(['en']);
  const [out, setOut] = useState<{ doc: PDFDocumentProxy; plans: CleanPlan[]; file: File }>();
  const [rendered, setRendered] = useState<HTMLCanvasElement>();
  const [after, setAfter] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [done, setDone] = useState<string>();
  const [format, setFormat] = useState<ExportFormat>('pdf');
  const [keepUnsure, setKeepUnsure] = useState(false);
  const [retype, setRetype] = useState(false);
  const [scan, setScan] = useState<Scan>();
  const [edits, setEdits] = useState<Edits>(new Map());
  const [focus, setFocus] = useState<string>();
  const [ask, setAsk] = useState(false);
  const [view, setView] = useState<'review' | 'compare'>('review');
  useEffect(() => () => void out?.doc.loadingTask.destroy(), [out]); // free the document when it is replaced or the tool closes
  const [second, setSecond] = useState(false);
  const [cached, setCached] = useState(0);
  const refreshCached = () => cachedSize(OCR_MODEL.repo, OCR_MODEL.file).then(setCached);
  useEffect(() => { void refreshCached(); }, []);
  useEffect(() => { void loadOcrManifest().then(setManifest).catch(() => setManifest({})); }, []);

  useEffect(() => {
    let alive = true;
    setRendered(undefined);
    if (out) void renderPage(out.doc, cur + 1, { scale: PREVIEW_DPI / 72 }).then((c) => { if (alive) setRendered(c); });
    return () => { alive = false; };
  }, [out, cur]);

  useEffect(() => {
    if (!rendered) { setAfter(undefined); return; }
    setAfter(rendered.toDataURL('image/jpeg', 0.9));
  }, [rendered]);

  const clear = () => { void out?.doc.loadingTask.destroy(); setAsk(false); setScan(undefined); setOut(undefined); setDone(undefined); setEdits(new Map()); setFocus(undefined); };
  const again = () => { reset(); clear(); };

  /** Write the PDF with the current corrections, show it, and optionally download it. */
  const write = async (from: Scan, save: boolean, use: Edits = edits) => {
    const { bytes, plans, stats } = await writeScan(from, use, setStatus);
    const name = `${baseName(files[0].name)}-clean.pdf`, file = new File([bytes as BlobPart], name, { type: 'application/pdf' });
    const old = out?.doc;
    setOut({ doc: await openPdf(bytes.slice()), plans, file });
    void old?.loadingTask.destroy(); // each preview opens a new document: free the last one
    if (!save) return file;
    const saved = await exportPdf(bytes, format, `${baseName(files[0].name)}-clean`);
    download(saved.data, saved.name, saved.type);
    // a CSV holds the words of kept pictures (their invisible text) but not the pictures themselves
    const lost = plans.reduce((n, p) => n + (p.drawing ? 1 : p.figures.length + p.patches.filter((x) => !x.read).length), 0);
    setDone(`${stats.words} words typed · kept as pixels: ${stats.kept} · pictures: ${stats.figures} · ${formatBytes(bytes.length)} · ${saved.name}${format === 'csv' && lost ? ` · ${lost} picture${lost > 1 ? 's are' : ' is'} not in the CSV` : ''}`);
    return file;
  };
  const busy = async (what: () => Promise<unknown>) => {
    setError(undefined); setDone(undefined); setStatus('Starting');
    try { await what(); }
    catch (e) { setError(`Couldn’t rebuild the scan: ${(e as Error).message}`); }
    finally { setStatus(undefined); }
  };
  const run = () => busy(async () => {
    clear();
    // photos are always flattened; a page inside a PDF only when its sheet clearly sits inside a background (detectSheet)
    const read = await readScan(pages, tesseractCodes(langs), { photo: files.every((f) => f.type.startsWith('image/')), keepUnsure, retype, onStatus: setStatus });
    let checked = read, failed: string | undefined;
    if (second && read.review.length) {
      try {
        const verb = cached ? 'Loading' : 'Downloading';
        setStatus(`${verb} the reading model`);
        await loadOcrModel({ onProgress: (loaded, total) => setStatus(`${verb} the reading model · ${formatBytes(loaded)} of ${formatBytes(total)}`) });
        checked = await askSecondReader(read, readImage, setStatus);
      } catch (e) { failed = (e as Error).message; } // the reading itself is still good
      finally { void refreshCached(); }
    }
    setScan(checked);
    await write(checked, !checked.review.length);
    if (failed) setError(`The on-device model didn’t run, so its second reading is missing: ${failed}`);
  });
  const editOf = (w: ReviewWord) => edits.get(w.id) ?? { text: w.text, confirmed: false };
  // a changed choice or reading needs its own confirmation
  const setEdit = (w: ReviewWord, change: { text?: string; confirmed?: boolean; choice?: Choice }) => {
    setDone(undefined);
    setEdits((m) => new Map(m).set(w.id, { text: w.text, choice: itemChoice(w, m), ...m.get(w.id), confirmed: false, ...change, ...((change.choice || change.confirmed) && { explicit: true }) }));
  };
  const focusCard = (id: string) => { setFocus(id); document.getElementById(`item-${id}`)?.scrollIntoView({ block: 'nearest' }); };
  const review = scan?.review ?? [];
  const left = review.filter((w) => !edits.get(w.id)?.confirmed).length;
  const confirmAll = (m: Edits) => new Map(review.map((w) => [w.id, { text: m.get(w.id)?.text ?? w.text, choice: confirmChoice(w, m), explicit: m.get(w.id)?.explicit, confirmed: true }]));
  const src = scan?.pages[cur];
  const marks = useMemo(() => (src ? changeMarks(src.plan, applyEdits(src.plan, edits, cur, () => true)) : []), [src, edits, cur]);

  if (!pages.length) return (
    <>
      <Dropzone onFiles={open} accept={ACCEPT} multiple label="Drop a scanned PDF or photos of pages" hint={loading ? 'Opening…' : 'PDF · JPG · PNG · WebP, stays on this device'} />
      <ErrorNote error={error} />
    </>
  );
  const offered = manifest ? ocrLanguages(manifest) : [];
  return (
    <div>
      <FileChip file={files[0]} extra={`${files.length > 1 ? ` · +${files.length - 1} more` : ''} · ${pages.length} page${pages.length > 1 ? 's' : ''}`} onRemove={status ? undefined : again} />
      <div className="mt-6">
        <Workspace
          main={status
            ? <ScanLamp src={before && toCanvas(before).toDataURL('image/jpeg', 0.85)} look="ink" status={status} />
            : src && view === 'review'
              ? <div className="space-y-3"><Segmented size="sm" label="View" value={view} onChange={setView} options={[{ value: 'review', label: 'Check on the page' }, { value: 'compare', label: 'Before and after' }]} /><ScanReview png={src.png} size={{ w: src.plan.w, h: src.plan.h }} items={review} edits={edits} page={cur} count={pages.length} onPage={setCur} focus={focus} onFocus={focusCard} marks={marks} fixed={src.fixed} /></div>
              : <div className="space-y-3">{src && <Segmented size="sm" label="View" value={view} onChange={setView} options={[{ value: 'review', label: 'Check on the page' }, { value: 'compare', label: 'Before and after' }]} />}<BeforeAfter before={before} after={after} cur={cur} count={pages.length} onPage={setCur} /></div>}
          options={
            <div className="space-y-5">
              <Group label="Languages on the page">
                <div className="flex flex-wrap items-center gap-2">
                  {langs.map((c) => (
                    <Button key={c} size="sm" variant="ghost" disabled={!!status || langs.length === 1} onClick={() => { setLangs(langs.filter((x) => x !== c)); clear(); }} ariaLabel={`Remove ${language(c)?.name}`}>{language(c)?.name} ×</Button>
                  ))}
                  <LangPicker label="Add an OCR language" value="" extra={[{ value: '', label: 'Add a language…' }]} filter={(l) => offered.includes(l) && !langs.includes(l.code)} onChange={(c) => { if (c) { setLangs([...langs, c]); clear(); } }} />
                </div>
                {manifest && <p className="font-mono text-[11.5px] text-faint">Language data: {formatBytes(ocrBytes(manifest, langs))}, from this site</p>}
              </Group>
              <Switch checked={keepUnsure} disabled={!!status} onChange={(v) => { setKeepUnsure(v); clear(); }}>Keep unsure words as pictures</Switch>
              <Switch checked={retype} disabled={!!status} onChange={(v) => { setRetype(v); clear(); }}>Retype drawings too</Switch>
              {out?.plans[cur]?.drawing && <p className="text-[12.5px] leading-snug text-muted">This page looks like a drawing, so it was kept as a cleaned picture. Its words are searchable but not editable. Turn on “Retype drawings too” to type it anyway.</p>}
              <div className="space-y-1">
                <Switch checked={second && !keepUnsure} disabled={!!status || keepUnsure} onChange={(v) => { setSecond(v); clear(); }}>Ask the on-device model about unsure words</Switch>
                <p className="font-mono text-[11.5px] text-faint">{cached ? `${OCR_MODEL.label}, on this device` : `${OCR_MODEL.label}, about ${OCR_MODEL.mb} MB, downloaded once from Hugging Face`} · slow: can take 20 seconds a word</p>
                {cached > 0 && <Button size="sm" variant="ghost" disabled={!!status} onClick={() => { void deleteCached(OCR_MODEL.repo).then(refreshCached); }}>Delete model</Button>}
              </div>
              {review.length > 0 && (
                <Group label={`Needs your approval (${review.filter((w) => !editOf(w).confirmed).length} of ${review.length} left)`}>
                  <p className="text-[12.5px] leading-snug text-muted">Nothing here is removed unless you say so. Each item stays as a picture of the original until you choose. “Confirm all suggestions” applies every suggestion: it removes edge strips, likely specks, small marks and junk lines, and draws dashed lines straight. Unsure words, symbols, pictures, logos, stamps and signatures stay as pictures. Switch an item to “Keep as picture” first to keep it, then use “Show changes” on the page to check before you download.</p>
                  <ul className="space-y-3 md:max-h-[34vh] md:overflow-y-auto md:overscroll-contain md:pr-1">
                    {review.map((w, n) => {
                      const choice = itemChoice(w, edits);
                      return (
                        <li key={w.id} id={`item-${w.id}`} className={`space-y-2 rounded-[20px] bg-raised p-3 ${focus === w.id ? 'shadow-[inset_0_0_0_2px_var(--warning)]' : ''}`}>
                          <p className="flex items-baseline justify-between gap-2 text-[13px] text-muted"><span>{n + 1} · {w.kind === 'group' || w.kind === 'edge' || (w.kind === 'rule' && w.text) ? w.text : KIND[w.kind]}</span>{w.suggest && <span className="text-warning">{w.suggest === 'rule' ? 'a straight line fits' : w.kind === 'junk' ? 'looks like junk' : 'looks like dust'}</span>}</p>
                          <img src={w.crop} alt={`Original of item ${n + 1}`} className="max-h-14 max-w-full rounded-[10px] bg-white" />
                          {choice === 'text' && <input className={inputCls} dir="auto" aria-label={`Reading of item ${n + 1}`} value={editOf(w).text} onChange={(e) => setEdit(w, { text: e.target.value, choice: 'text' })} />}
                          {choice === 'text' && w.alts.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {[w.text, ...w.alts].filter((t) => t !== editOf(w).text).map((t) => <Button key={t} size="sm" variant="ghost" ariaLabel={`Use reading ${t}`} onClick={() => setEdit(w, { text: t })}><span dir="auto">{t}</span></Button>)}
                            </div>
                          )}
                          <Select size="sm" label={`What to do with item ${n + 1}`} value={choice} options={w.options.map((c) => ({ value: c, label: c === 'dust' ? dustLabel(w.kind) : CHOICE[c] }))} onChange={(c) => setEdit(w, { choice: c })} />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Checkbox checked={editOf(w).confirmed} onChange={(v) => setEdit(w, { confirmed: v })}>Approved</Checkbox>
                            <Button size="sm" variant="ghost" ariaLabel={`Jump to item ${n + 1}`} onClick={() => { setCur(w.page); setView('review'); setFocus(w.id); }}>Jump to word</Button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  {(['dust', 'rule'] as const).filter((s) => review.some((w) => w.suggest === s)).map((s) => (
                    <Button key={s} variant="secondary" className="mt-3 w-full" onClick={() => { setDone(undefined); setEdits((m) => { const n = new Map(m); for (const w of review.filter((x) => x.suggest === s)) n.set(w.id, { text: w.text, ...n.get(w.id), choice: s, explicit: true, confirmed: false }); return n; }); }}>{s === 'dust' ? 'Ignore all dust' : 'Use all straight lines'}</Button>
                  ))}
                  <Button variant="secondary" className="mt-3 w-full" onClick={() => { setDone(undefined); setEdits(confirmAll); }}>{review.some((w) => w.suggest) ? 'Confirm all suggestions' : 'Confirm all'}</Button>
                  {review.some((w) => w.suggest) && <p className="mt-1.5 text-[12.5px] leading-snug text-muted">{`Confirming ${confirmSummary(review, edits)}.`}</p>}
                  <Button variant="secondary" className="mt-3 w-full" disabled={!!status} onClick={() => busy(() => write(scan!, false))}>Update the preview</Button>
                </Group>
              )}
              {out && (
                <div className="space-y-2">
                  <Button variant="secondary" className="w-full" disabled={!!status} onClick={() => busy(async () => { handoff.file = scan ? await write(scan, false) : out.file; navigate('/tools/edit-pdf'); })}>Edit text</Button>
                  <p className="text-[12.5px] leading-snug text-muted">Opens the result in Edit PDF, with your corrections. Typed words can be changed there. Anything still a picture, such as a signature or stamp, needs a Cover and new Text.</p>
                </div>
              )}
              <p className="text-[12.5px] leading-snug text-muted">Latin text is retyped in a face like Arial or Times, other scripts in Noto Sans; italics are not detected. Words the reader is unsure of stay as pictures of the original and are listed for you to check; they are typed only once you approve them. The PDF itself carries no marks. Handwriting, signatures, logos, stamps, symbols, small dots, junk lines, dashed lines and marks at the sheet edge stay as original pixels unless you remove them (Confirm all suggestions applies the suggested removals and straight lines) or choose the straight line in the approval list. Paper tone, shadows and tilt are removed; curved pages are not flattened. A word read with confidence can still be wrong, so check names, amounts and numbers against the original. Text inside pictures is not searchable. Emptying a word in the check list keeps its original picture; it does not remove it.</p>
              {scan?.pages.some((p) => p.fixed.includes('cropped to the scanned image')) && <p className="text-[12.5px] leading-snug text-muted">A page was cropped to the scanned image placed on it; the rest of that page was blank.</p>}
              <ErrorNote error={error} />
            </div>
          }
          action={review.length
            ? <><FormatPicker value={format} onChange={setFormat} />
              {ask && left > 0
                ? <div className="mt-3 space-y-2"><p className="text-[12.5px] leading-snug text-muted">{left} item{left > 1 ? 's' : ''} unapproved. Unapproved items stay as pictures of the original; nothing unsure is typed.</p>
                  <Button busy={!!status} onClick={() => { const all = confirmAll(edits); setEdits(all); setAsk(false); void busy(() => write(scan!, true, all)); }} className="w-full">Confirm all and download</Button>
                  <Button variant="secondary" busy={!!status} onClick={() => { setAsk(false); void busy(() => write(scan!, true)); }} className="w-full">Download anyway</Button></div>
                : <Button busy={!!status} onClick={() => (left > 0 ? setAsk(true) : busy(() => write(scan!, true)))} className="mt-3 w-full">{left > 0 ? `Download (${left} item${left > 1 ? 's' : ''} unapproved)` : 'Download'}</Button>}</>
            : <><FormatPicker value={format} onChange={setFormat} /><Button busy={!!status} onClick={run} disabled={!manifest} className="mt-3 w-full">Rebuild</Button></>}
        />
      </div>
      <Done show={!!done} title="Clean PDF ready" detail={done} onAgain={again} />
    </div>
  );
}
