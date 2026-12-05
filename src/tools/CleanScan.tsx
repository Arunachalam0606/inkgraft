import { useEffect, useState } from 'react';
import { Button, Checkbox, Done, Dropzone, ErrorNote, FileChip, Group, Switch, inputCls } from '../components/ui';
import { BeforeAfter, useFilterPages } from '../components/Filters';
import { LangPicker } from '../components/LangPicker';
import { ScanLamp } from '../components/ScanLamp';
import { Workspace } from '../components/Workspace';
import { language } from '../lib/lang';
import { loadOcrManifest, ocrBytes, ocrLanguages, tesseractCodes, type OcrManifest } from '../lib/ocrLangs';
import { baseName, download, formatBytes, openPdf, renderPage, toCanvas } from '../lib/pdf';
import { handoff, navigate } from '../lib/router';
import { cachedSize, deleteCached, loadOcrModel, OCR_MODEL, readImage } from '../lib/localAi';
import { askSecondReader, readScan, writeScan, type CleanPlan, type Edits, type ReviewWord, type Scan } from '../lib/rebuildPdf';
import type { PDFDocumentProxy } from 'pdfjs-dist';

const PREVIEW_DPI = 100;
const ACCEPT = 'application/pdf,.pdf,image/jpeg,image/png,image/webp';

export function CleanScan() {
  // a hand-off left over from an abandoned click must not open later
  useEffect(() => { handoff.file = undefined; }, []);
  const { files, pages, cur, setCur, before, error, setError, loading, open, reset } = useFilterPages(PREVIEW_DPI);
  const [manifest, setManifest] = useState<OcrManifest>();
  const [langs, setLangs] = useState<string[]>(['en']);
  const [out, setOut] = useState<{ doc: PDFDocumentProxy; plans: CleanPlan[]; file: File }>();
  const [rendered, setRendered] = useState<HTMLCanvasElement>();
  const [after, setAfter] = useState<string>();
  const [show, setShow] = useState(false);
  const [status, setStatus] = useState<string>();
  const [done, setDone] = useState<string>();
  const [keepUnsure, setKeepUnsure] = useState(false);
  const [scan, setScan] = useState<Scan>();
  const [edits, setEdits] = useState<Edits>(new Map());
  const [jump, setJump] = useState<ReviewWord>();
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

  // the markers are painted on a copy of the preview only; the PDF never carries them
  useEffect(() => {
    if (!rendered) { setAfter(undefined); return; }
    const c = document.createElement('canvas'), x = c.getContext('2d')!, plan = out?.plans[cur];
    c.width = rendered.width; c.height = rendered.height;
    x.drawImage(rendered, 0, 0);
    if (show && plan) {
      x.strokeStyle = x.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--warning').trim();
      x.lineWidth = 1.5;
      const k = c.width / plan.w;
      for (const b of [...plan.patches, ...plan.figures]) {
        x.globalAlpha = 0.16; x.fillRect(b.x * k, b.y * k, b.w * k, b.h * k);
        x.globalAlpha = 1; x.strokeRect(b.x * k, b.y * k, b.w * k, b.h * k);
      }
    }
    if (jump && jump.page === cur && plan) {
      const k = c.width / plan.w, b = jump.box;
      x.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--warning').trim();
      x.lineWidth = 3;
      x.strokeRect(b.x * k - 4, b.y * k - 4, b.w * k + 8, b.h * k + 8);
    }
    setAfter(c.toDataURL('image/jpeg', 0.9));
  }, [rendered, show, out, cur, jump]);

  const clear = () => { setScan(undefined); setOut(undefined); setDone(undefined); setEdits(new Map()); setJump(undefined); };
  const again = () => { reset(); clear(); };

  /** Write the PDF with the current corrections, show it, and optionally download it. */
  const write = async (from: Scan, save: boolean) => {
    const { bytes, plans, stats } = await writeScan(from, edits, setStatus);
    const name = `${baseName(files[0].name)}-clean.pdf`, file = new File([bytes as BlobPart], name, { type: 'application/pdf' });
    setOut({ doc: await openPdf(bytes.slice()), plans, file });
    if (!save) return file;
    download(bytes, name);
    setDone(`${stats.words} words typed · kept as pixels: ${stats.kept} · pictures: ${stats.figures} · ${formatBytes(bytes.length)} · ${name}${stats.unchecked ? ` · ${stats.unchecked} words typed but not checked, marked in the PDF` : ''}`);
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
    // shortcut: edge detection runs only when every file is an image; mixed PDF + photo input is not flattened
    const read = await readScan(pages, tesseractCodes(langs), { photo: files.every((f) => f.type.startsWith('image/')), keepUnsure, onStatus: setStatus });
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
  // a changed reading needs its own confirmation
  const setEdit = (w: ReviewWord, change: { text?: string; confirmed?: boolean }) => {
    setDone(undefined);
    setEdits((m) => new Map(m).set(w.id, { ...(m.get(w.id) ?? { text: w.text }), confirmed: false, ...change }));
  };
  const review = scan?.review ?? [];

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
            : <BeforeAfter before={before} after={after} cur={cur} count={pages.length} onPage={setCur} />}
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
              <div className="space-y-1">
                <Switch checked={second && !keepUnsure} disabled={!!status || keepUnsure} onChange={(v) => { setSecond(v); clear(); }}>Ask the on-device model about unsure words</Switch>
                <p className="font-mono text-[11.5px] text-faint">{cached ? `${OCR_MODEL.label}, on this device` : `${OCR_MODEL.label}, about ${OCR_MODEL.mb} MB, downloaded once from Hugging Face`} · slow: can take 20 seconds a word</p>
                {cached > 0 && <Button size="sm" variant="ghost" disabled={!!status} onClick={() => { void deleteCached(OCR_MODEL.repo).then(refreshCached); }}>Delete model</Button>}
              </div>
              {review.length > 0 && (
                <Group label={`Words to check (${review.filter((w) => !editOf(w).confirmed).length} of ${review.length} left)`}>
                  <ul className="space-y-3 md:max-h-[34vh] md:overflow-y-auto md:overscroll-contain md:pr-1">
                    {review.map((w, n) => (
                      <li key={w.id} className="space-y-2 rounded-[20px] bg-raised p-3">
                        <img src={w.crop} alt={`Original of word ${n + 1}`} className="max-h-14 max-w-full rounded-[10px] bg-white" />
                        <input className={inputCls} dir="auto" aria-label={`Reading of word ${n + 1}`} value={editOf(w).text} onChange={(e) => setEdit(w, { text: e.target.value })} />
                        {w.alts.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {[w.text, ...w.alts].filter((t) => t !== editOf(w).text).map((t) => <Button key={t} size="sm" variant="ghost" ariaLabel={`Use reading ${t}`} onClick={() => setEdit(w, { text: t })}><span dir="auto">{t}</span></Button>)}
                          </div>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Checkbox checked={editOf(w).confirmed} onChange={(v) => setEdit(w, { text: editOf(w).text, confirmed: v })}>Checked</Checkbox>
                          <Button size="sm" variant="ghost" ariaLabel={`Jump to word ${n + 1}`} onClick={() => { setCur(w.page); setJump({ ...w }); }}>Jump to word</Button>
                        </div>
                      </li>
                    ))}
                  </ul>
                  <Button variant="secondary" className="mt-3 w-full" onClick={() => { setDone(undefined); setEdits(new Map(review.map((w) => [w.id, { text: editOf(w).text, confirmed: true }]))); }}>Confirm all</Button>
                </Group>
              )}
              {out && <Checkbox checked={show} onChange={setShow}>Show areas kept from the original</Checkbox>}
              {out && (
                <div className="space-y-2">
                  <Button variant="secondary" className="w-full" disabled={!!status} onClick={() => busy(async () => { handoff.file = scan ? await write(scan, false) : out.file; navigate('/tools/edit-pdf'); })}>Edit text</Button>
                  <p className="text-[12.5px] leading-snug text-muted">Opens the result in Edit PDF, with your corrections. Typed words can be changed there. Anything still a picture, such as a signature or stamp, needs a Cover and new Text.</p>
                </div>
              )}
              <p className="text-[12.5px] leading-snug text-muted">Latin text is retyped in a face like Arial or Times, other scripts in Noto Sans; italics are not detected. Words the reader is unsure of are typed and listed for you to check; until you tick one it is highlighted in the PDF. Handwriting, signatures, logos and stamps stay as original pixels. Paper tone, shadows and tilt are removed; curved pages are not flattened. A word read with confidence can still be wrong, so check names, amounts and numbers against the original. Text inside pictures is not searchable.</p>
              <ErrorNote error={error} />
            </div>
          }
          action={review.length
            ? <Button busy={!!status} onClick={() => busy(() => write(scan!, true))} className="w-full">Download</Button>
            : <Button busy={!!status} onClick={run} disabled={!manifest} className="w-full">Rebuild</Button>}
        />
      </div>
      <Done show={!!done} title="Clean PDF ready" detail={done} onAgain={again} />
    </div>
  );
}
